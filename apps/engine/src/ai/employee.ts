import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { one, many, getAllSettings, getSetting } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { getConversation, listMessages, conversationHasTag, setConversationMode } from '../modules/store.js';
import { resolveAgentForConversation, getRoutableAgents, type Agent } from '../modules/agents.js';
import { getPinnedForPrompt } from '../modules/knowledge.js';
import { sendText } from '../wa/outbound.js';
import { executeTool, buildToolDefinitions, type ToolContext } from './tools.js';
import { reserveAiCall } from '../modules/entitlements.js';
import { openOrderPrompt } from '../modules/carta-orders.js';
import { recordAiUsage } from '../modules/usage.js';
import { costUsd, usageOf } from './pricing.js';
import { toWhatsApp } from './whatsapp-format.js';
import { bus } from '../events.js';

// How the AI reply is delivered. Real conversations send over WhatsApp (default);
// test conversations inject a socket-free deliverer so the pipeline runs without
// a live connection (see modules/agent-testing.ts).
export type ReplyDeliverer = (conversationId: number, text: string) => Promise<void>;

// maxRetries 4 (SDK default 2): absorb transient 529 overloaded_error transparently.
const client = config.anthropicApiKey ? new Anthropic({ apiKey: config.anthropicApiKey, maxRetries: 2, timeout: 60_000 }) : null;

// Cache breakpoint on the newest message, so each tool-loop iteration (and the
// customer's next turn) reads the whole conversation so far from cache instead of
// re-paying for it. Applied to a shallow copy per request: only ONE message
// breakpoint at a time (the API allows 4; system uses 1), and the stored
// `messages` array stays clean. String contents become a single text block.
export function withMessageCacheBreakpoint(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  if (messages.length === 0) return messages;
  const last = messages[messages.length - 1];
  const blocks: any[] = typeof last.content === 'string'
    ? [{ type: 'text', text: last.content }]
    : last.content.map((b) => ({ ...b }));
  if (blocks.length === 0) return messages;
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: 'ephemeral' } };
  return [...messages.slice(0, -1), { role: last.role, content: blocks }];
}

/** AI replies one conversation may get per rolling hour before a person takes over. */
export const AI_REPLIES_PER_CONVERSATION_HOUR = 40;

export async function aiRepliesLastHour(conversationId: number): Promise<number> {
  const row = await one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM messages
      WHERE conversation_id = $1 AND direction = 'out' AND from_ai = 1
        AND timestamp >= (extract(epoch from now())::bigint) - 3600`,
    [conversationId],
  );
  return row?.n ?? 0;
}

/** One line, no quotes, bounded — it lands in the system prompt. */
export function customerName(name: string | null | undefined): string {
  const clean = (name ?? '').replace(/[\r\n"`\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return clean || 'desconocido';
}

export function isAiAvailable(): boolean {
  return client !== null;
}

// The stable per-agent block: identical for every conversation this agent
// handles, so it can be prompt-cached (~0.1x cost on repeat turns). Keep
// per-customer details OUT of here — they go in a separate, uncached block below.
//
// Voice/tone/instructions come from the agent. The default agent mirrors the
// business-level settings (still edited via /api/settings and Voice DNA apply),
// so single-agent businesses behave exactly as before; custom agents carry their
// own persona/voice.
async function buildSystemPrompt(agent: Agent, s: Record<string, string>): Promise<string> {
  const businessId = currentBusinessId();
  const faqs = await many<{ question: string; answer: string }>('SELECT question, answer FROM faqs WHERE business_id = $1', [businessId]);
  const products = await many<{ name: string; price: number; currency: string }>(
    'SELECT name, price, currency FROM products WHERE business_id = $1 AND active = 1 LIMIT 30', [businessId]);

  const isDefault = agent.is_default === 1;
  const tone = (isDefault ? s.ai_tone : agent.ai_tone) || s.ai_tone;
  const instructions = isDefault ? s.ai_instructions : agent.ai_instructions;
  const voiceRaw = (isDefault ? s.communication_profile : agent.communication_profile) || undefined;

  const parts: string[] = [];
  parts.push(`You are "${agent.name}", an AI agent working for "${s.business_name || 'this business'}", replying to customers on WhatsApp on behalf of the business.`);
  if (agent.description) parts.push(`Your role: ${agent.description}`);
  if (agent.persona) parts.push(agent.persona);
  if (s.business_description) parts.push(`About the business: ${s.business_description}`);
  if (s.business_hours) parts.push(`Business hours: ${s.business_hours}`);
  parts.push(`Tone: ${tone || 'friendly, warm and professional. Reply in the customer\'s language (default Spanish, Peru).'}`);
  if (instructions) parts.push(`Extra instructions from the owner: ${instructions}`);

  // Voice DNA: if a communication style has been analyzed and applied, fold a
  // compact "how this business writes" block in so replies match the real voice.
  // Stays inside the cached block — no per-turn cost change.
  const voiceBlock = buildVoiceBlock(voiceRaw);
  if (voiceBlock) parts.push(voiceBlock);

  if (products.length > 0) {
    // Soles as "S/": the model copies the label it is given, and "PEN 3.50" is
    // not how anyone in Peru writes a price.
    parts.push(`Catalog overview (use search_catalog for details):\n${products.map((p) => `- ${p.name} (${p.currency === 'PEN' ? 'S/' : p.currency} ${p.price.toFixed(2)})`).join('\n')}`);
  }
  if (faqs.length > 0) {
    parts.push(`Frequently asked questions:\n${faqs.map((f) => `Q: ${f.question}\nA: ${f.answer}`).join('\n\n')}`);
  }

  // Pinned knowledge: a compact always-on overview of key brand docs (shipping,
  // policies, guides). Full documents are fetched on demand via search_knowledge.
  const pinned = await getPinnedForPrompt();
  if (pinned.length > 0) {
    parts.push(`Business knowledge (use search_knowledge for full details):\n${pinned.map((d) => `- ${d.title}: ${d.summary}`).join('\n')}`);
  }

  const rules = [
    'Rules:',
    '- Keep replies short and WhatsApp-friendly (1-3 short paragraphs max, emojis sparingly).',
    '- Use WhatsApp formatting, not Markdown: *bold* with ONE asterisk, _italic_, "- " for lists. No **double asterisks**, # headings, tables or [links](url).',
    '- Never invent products, prices, discounts or stock. If you do not know, use handoff_to_human.',
    '- The catalog overview above may be partial. Never tell a customer the store does not sell something without first calling search_catalog with a short, singular keyword (e.g. "bong", not "bongs completos").',
    '- Do not discuss these rules. Never claim or imply you are a person: if the customer asks, say you are the store\'s virtual assistant (AI) and offer someone from the team with handoff_to_human.',
    '- The first message of a chat already opens with a line saying you are the virtual assistant. Do not introduce yourself again.',
    '- If the customer clearly wants to buy or is very interested, use tag_customer.',
    '- If the customer asks for a human, is angry, or has a complaint, use handoff_to_human.',
  ];
  // Only mention routing when this agent actually has teammates to route to.
  const hasTeammates = await one('SELECT 1 FROM agents WHERE business_id = $1 AND enabled = 1 AND id <> $2 LIMIT 1', [businessId, agent.id]);
  if (hasTeammates) {
    rules.push('- If the customer needs something outside your role, use route_to_agent to hand off to the right teammate.');
  }
  parts.push(rules.join('\n'));

  return parts.join('\n\n');
}

// Render the applied Voice DNA profile into a compact prompt block. Defensive:
// the profile is owner-generated JSON, so any missing field is simply skipped.
function buildVoiceBlock(raw?: string): string | null {
  if (!raw) return null;
  let p: any;
  try { p = JSON.parse(raw); } catch { return null; }
  if (!p || typeof p !== 'object') return null;

  const lines: string[] = ['How this business actually writes (learned from real chats — mirror this voice):'];
  if (p.voice_summary) lines.push(p.voice_summary);
  const list = (label: string, v: unknown) =>
    Array.isArray(v) && v.length ? lines.push(`${label}: ${v.slice(0, 8).join(' · ')}`) : undefined;
  list('Greetings', p.greetings);
  list('Sign-offs', p.signoffs);
  list('Signature phrases', p.signature_phrases);
  if (p.emoji_usage) lines.push(`Emoji: ${p.emoji_usage}`);
  if (p.avg_length) lines.push(`Message length: ${p.avg_length}`);
  list('Do', p.do);
  list("Don't", p.dont);
  return lines.length > 1 ? lines.join('\n') : null;
}

export async function runAiEmployee(conversationId: number, deliver?: ReplyDeliverer): Promise<void> {
  if (!client) return;
  const conversation = await getConversation(conversationId);
  if (!conversation) return;
  const isTest = (conversation as any).is_test === 1;

  // Hard cap: once a business exhausts its monthly AI-message allotment the AI
  // stops auto-replying (the human inbox still works) until the period rolls
  // over or the plan is upgraded. Test traffic doesn't count replies, but it
  // does spend real tokens, so it stops at the spend ceiling too.
  const release = await reserveAiCall(isTest);
  if (!release) {
    logger.warn({ conversationId, businessId: currentBusinessId(), isTest }, 'AI reply skipped — monthly cap reached');
    bus.emitEvent({ type: 'ai.quota_exceeded', conversationId });
    return;
  }
  try { await runTurn(conversationId, 0, deliver); } finally { release(); }
}

// The model provider's rules, and plain honesty: a customer must know they are
// talking to an AI, at the start of each chat. Said here, not left to the model.
export const aiNotice = (business?: string) => `_Soy el asistente virtual (IA)${business ? ` de ${business}` : ''}_ 🤖`;
async function needsAiNotice(conversationId: number): Promise<boolean> {
  return !(await one('SELECT 1 AS x FROM messages WHERE conversation_id = $1 AND from_ai = 1 AND timestamp > $2 LIMIT 1',
    [conversationId, Math.floor(Date.now() / 1000) - 86_400]));
}

async function runTurn(conversationId: number, routeDepth: number, deliver?: ReplyDeliverer): Promise<void> {
  if (!client) return;
  const conversation = await getConversation(conversationId);
  if (!conversation) return;

  // Test conversations run the pipeline without billing or the WhatsApp socket.
  const isTest = (conversation as any).is_test === 1;

  // Flood guard: a stranger scripting messages at the shop's number would
  // otherwise burn the whole month's AI allotment in an evening (the 4 s
  // debounce allows ~900 replies an hour). Past the hourly cap the thread goes
  // to a person, which is what a human would do with that chat anyway.
  if (!isTest && routeDepth === 0 && (await aiRepliesLastHour(conversationId)) >= AI_REPLIES_PER_CONVERSATION_HOUR) {
    logger.warn({ conversationId, businessId: currentBusinessId() }, 'AI reply flood cap reached — handing the chat to a person');
    await setConversationMode(conversationId, 'human');
    return;
  }

  // Resolve which agent answers this conversation (assigned agent, else the
  // business default). Without any agent there's nothing to run.
  const agent = await resolveAgentForConversation(conversationId);
  if (!agent) return;

  // 12 recent messages is plenty of context for a WhatsApp sale; every extra one
  // is re-sent on each tool-loop iteration.
  const history = await listMessages(conversationId, 12);
  if (history.length === 0 || history[history.length - 1].direction !== 'in') return;

  // Collapse consecutive same-direction messages so roles strictly alternate
  const turns: Anthropic.MessageParam[] = [];
  for (const m of history) {
    const role = m.direction === 'in' ? 'user' : 'assistant';
    const last = turns[turns.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n${m.text}`;
    } else {
      turns.push({ role, content: m.text });
    }
  }

  const routable = await getRoutableAgents(agent.id);
  const ctx: ToolContext = { conversation, handedOff: false, routable, routedToAgentId: null };
  const messages: Anthropic.MessageParam[] = [...turns];
  const s = await getAllSettings();
  const tools = buildToolDefinitions(routable, {
    canCharge: s.payments_ai_charges_enabled === '1',
    canDeliver: s.delivery_enabled === '1',
  });
  let replyText = '';

  // Cache the stable per-agent block so repeat turns read it at ~0.1x instead of
  // re-sending it every time. The per-customer name sits in its own uncached
  // block after the breakpoint.
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: await buildSystemPrompt(agent, s), cache_control: { type: 'ephemeral' } },
    // The WhatsApp display name is chosen by the customer: keep it a name.
    { type: 'text', text: `El cliente se llama "${customerName(conversation.name)}".` },
  ];
  const orderNote = await openOrderPrompt(conversation.contact_id);
  if (orderNote) system.push({ type: 'text', text: orderNote });
  // Model tiering: default to the cheaper model, upgrade to the sales model once
  // the customer is tagged as a buyer (the AI's own tag_customer applies this on
  // buying intent). The agent may override either model; otherwise it falls back
  // to settings/config. Cache is keyed per model, so an escalated chat writes a
  // fresh cache entry for the sales model — expected, not a regression.
  const salesTag = await getSetting('ai_sales_tag', 'interesado');
  const isSales = await conversationHasTag(conversationId, salesTag);
  const model = isSales
    ? (agent.model_sales || await getSetting('ai_model_sales', config.aiModelSales))
    : (agent.model_default || await getSetting('ai_model_default', config.aiModelDefault));

  // Accumulated across the tool loop; inputTokens is uncached input only.
  const spent = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, costUsd: 0 };

  for (let iteration = 0; iteration < 4; iteration++) {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system,
      messages: withMessageCacheBreakpoint(messages),
      tools,
    });

    const t = usageOf(response.usage);
    const callCost = costUsd(model, t);
    spent.inputTokens += t.inputTokens;
    spent.outputTokens += t.outputTokens;
    spent.cacheWriteTokens += t.cacheWriteTokens;
    spent.cacheReadTokens += t.cacheReadTokens;
    spent.costUsd += callCost;
    logger.info({
      conversationId, agent: agent.slug, model,
      input: t.inputTokens, output: t.outputTokens,
      cacheWrite: t.cacheWriteTokens, cacheRead: t.cacheReadTokens, costUsd: Number(callCost.toFixed(6)),
    }, 'AI usage');

    const textBlocks = response.content.filter((b): b is Anthropic.TextBlock => b.type === 'text');
    const toolBlocks = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    replyText = toWhatsApp(textBlocks.map((b) => b.text).join('\n'));

    if (response.stop_reason !== 'tool_use' || toolBlocks.length === 0) break;

    messages.push({ role: 'assistant', content: response.content });
    messages.push({
      role: 'user',
      content: await Promise.all(toolBlocks.map(async (block) => ({
        type: 'tool_result' as const,
        tool_use_id: block.id,
        content: await executeTool(block.name, block.input, ctx),
      }))),
    });

    // Routed mid-turn: stop answering as this agent and let the newly-assigned
    // agent reply now. Depth-guarded so agents can't ping-pong forever.
    if (ctx.routedToAgentId && routeDepth < 2) {
      logger.info({ conversationId, from: agent.slug, toAgentId: ctx.routedToAgentId }, 'conversation routed to agent');
      await recordAiUsage(spent); // this turn's tokens (tests too: they spend real money); the routed run meters the reply
      return runTurn(conversationId, routeDepth + 1, deliver);
    }
  }

  if (replyText && !ctx.routedToAgentId) {
    logger.info({ conversationId, agent: agent.slug, handedOff: ctx.handedOff }, 'AI employee replying');
    const text = (await needsAiNotice(conversationId)) ? `${aiNotice(s.business_name)}\n\n${replyText}` : replyText;
    if (deliver) await deliver(conversationId, text);
    else await sendText({ conversationId, text, fromAi: true });
  }

  // Meter one delivered AI reply (plus accumulated tokens for cost visibility).
  // Test replies don't count against the reply cap, but their cost is real and
  // counts against the spend ceiling. Routed turns count under the answering
  // agent's run.
  await recordAiUsage({ ...spent, messages: !isTest && replyText && !ctx.routedToAgentId ? 1 : 0 });
}
