import type Anthropic from '@anthropic-ai/sdk';
import { one, many, none } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { setConversationMode, type Conversation, type Contact } from '../modules/store.js';
import { setConversationAgent, type RoutableAgent } from '../modules/agents.js';
import { searchKnowledge } from '../modules/knowledge.js';
import { createCharge, getPaymentSettings, paymentDetails, setChargeDelivery, latestChargeAwaitingDelivery } from '../modules/charges.js';
import { openOrder } from '../modules/carta-orders.js';
import { recordEvent } from '../modules/analytics.js';
import { logger } from '../logger.js';
import { normalizeText, searchTerms } from './text-search.js';

export { normalizeText, stemWord, searchTerms } from './text-search.js';

const CREATE_CHARGE_TOOL: Anthropic.Tool = {
  name: 'create_charge',
  description:
    'Register a payment the customer owes and get the business payment details (Yape/Plin) to share with them. ' +
    'Use it when a purchase is agreed and it is time to collect. After calling it, tell the customer the amount and ' +
    'the Yape/Plin name and number returned, and ask them to send the payment screenshot here so it can be verified.',
  input_schema: {
    type: 'object',
    properties: {
      amount: { type: 'number', description: 'Amount to charge, e.g. 50 for S/ 50.00' },
      concept: { type: 'string', description: 'Short description of what is being charged, e.g. "2 polos azules"' },
      due_in_hours: { type: 'number', description: 'Optional: hours from now until the payment is due (used for reminders).' },
      items: {
        type: 'array',
        description:
          'Required when the shop has a catalog: the products behind this amount. Use ONLY product ids you saw in a ' +
          'search_catalog result (the #12 prefix), whole units only. If the customer wants something that is not in ' +
          'the catalog, use handoff_to_human instead.',
        items: {
          type: 'object',
          properties: {
            product_id: { type: 'integer', description: 'The id from search_catalog, e.g. 12 for "#12 Polo rojo".' },
            qty: { type: 'integer', description: 'How many units, a whole number.' },
            unit_price: { type: 'number', description: 'Optional: price per unit if it differs from the catalog price.' },
          },
          required: ['product_id', 'qty'],
        },
      },
    },
    required: ['amount'],
  },
};

const BASE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'search_catalog',
    description:
      'Search the business product catalog by name or description. Use it whenever the customer asks about products, ' +
      'prices or availability. Each result starts with its product id (#12) — pass those ids to create_charge.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search terms, e.g. "polo azul" or "corte de cabello"' },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_knowledge',
    description: 'Search the business knowledge base (shipping and return policies, guides, procedures, brand info) by keywords. Use it when the customer asks about policies, delivery, returns, how something works, or other non-catalog details.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search terms, e.g. "envío a provincia" or "política de devoluciones"' },
      },
      required: ['query'],
    },
  },
  {
    name: 'handoff_to_human',
    description: 'Transfer this conversation to a human agent. Use it when the customer asks for a person, is upset, wants to negotiate, reports a serious problem, or you cannot help confidently.',
    input_schema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short reason for the handoff' },
      },
      required: ['reason'],
    },
  },
  {
    name: 'tag_customer',
    description: 'Add a CRM tag to this customer, e.g. "interesado", "cliente", "cotización". Use it to record buying intent or customer type.',
    input_schema: {
      type: 'object',
      properties: {
        tag: { type: 'string', description: 'Tag name (short, lowercase)' },
      },
      required: ['tag'],
    },
  },
];

/**
 * Offered only to businesses that deliver, and only after a payment has been
 * confirmed — the AI is told to ask at that moment, so this tool exists to
 * capture the answer rather than to start the conversation.
 */
const SAVE_DELIVERY_TOOL: Anthropic.Tool = {
  name: 'save_delivery_address',
  description:
    'Save the delivery address for the order the customer just paid for. Use it as soon as the customer gives you an address, '
    + 'after their payment has been confirmed. Do not ask for an address before a payment is confirmed, and do not use this tool for anything else.',
  input_schema: {
    type: 'object',
    properties: {
      address: { type: 'string', description: 'Street address as the customer wrote it, e.g. "Av. Aviación 5024, Surco"' },
      reference: { type: 'string', description: 'Optional landmark to find it, e.g. "frente al parque, portón azul"' },
    },
    required: ['address'],
  },
};

// Tools for one turn. When the business has other agents this chat can be routed
// to, append a self-describing route_to_agent tool whose schema enumerates those
// agents (slug + what each handles) so the model routes in-context — no separate
// classifier call. With no siblings, only the base tools are offered.
export function buildToolDefinitions(
  routable: RoutableAgent[],
  opts: { canCharge?: boolean; canDeliver?: boolean } = {},
): Anthropic.Tool[] {
  let base = opts.canCharge ? [...BASE_TOOLS, CREATE_CHARGE_TOOL] : BASE_TOOLS;
  if (opts.canDeliver) base = [...base, SAVE_DELIVERY_TOOL];
  if (routable.length === 0) return base;
  const roster = routable.map((a) => `- ${a.slug}: ${a.description || a.name}`).join('\n');
  return [
    ...base,
    {
      name: 'route_to_agent',
      description:
        'Hand this conversation to a better-suited teammate agent when the customer needs something outside your role. ' +
        `Available agents:\n${roster}`,
      input_schema: {
        type: 'object',
        properties: {
          agent: { type: 'string', enum: routable.map((a) => a.slug), description: 'Slug of the agent to route to' },
          reason: { type: 'string', description: 'Short reason for the routing' },
        },
        required: ['agent'],
      },
    },
  ];
}

// The model supplies product ids and quantities; everything else about the line
// (name, price, cost) is resolved from the catalog when the charge is paid.
// Whole units only — products.stock is an integer, and adjustStock refuses a
// fractional delta rather than let the cache drift from the movement history.
function normalizeChargeItems(raw: unknown): { productId: number; qty: number; unitPrice?: number }[] | null {
  if (!Array.isArray(raw)) return null;
  const items = raw.flatMap((entry: any) => {
    const productId = Number(entry?.product_id);
    const qty = Number(entry?.qty);
    if (!Number.isInteger(productId) || productId <= 0) return [];
    if (!Number.isInteger(qty) || qty <= 0) return [];
    const unitPrice = Number(entry?.unit_price);
    return [{ productId, qty, ...(Number.isFinite(unitPrice) && unitPrice >= 0 ? { unitPrice } : {}) }];
  });
  return items.length ? items : null;
}

/**
 * Resolve the model's items against THIS business's active catalog: ids that
 * aren't ours are dropped like malformed ones, a unit price below the list
 * price is ignored (a variant may cost more, never less), and the minimum
 * acceptable amount is the catalog total less the owner's allowed AI discount
 * (setting payments_ai_max_discount_pct, default 0).
 */
async function priceAgainstCatalog(
  items: { productId: number; qty: number; unitPrice?: number }[] | null,
): Promise<{ items: { productId: number; qty: number; unitPrice?: number }[]; minimum: number; label: string } | null> {
  if (!items) return null;
  const businessId = currentBusinessId();
  const rows = await many<{ id: number; price: number; name: string }>(
    'SELECT id, price, name FROM products WHERE business_id = $1 AND active = 1 AND id = ANY($2::bigint[])',
    [businessId, items.map((i) => i.productId)],
  );
  const listPrice = new Map(rows.map((r) => [Number(r.id), Number(r.price)]));
  const known = items
    .filter((i) => listPrice.has(i.productId))
    .map((i) => (i.unitPrice !== undefined && i.unitPrice < listPrice.get(i.productId)! ? { productId: i.productId, qty: i.qty } : i));
  if (known.length === 0) return null;
  const total = known.reduce((sum, i) => sum + i.qty * (i.unitPrice ?? listPrice.get(i.productId)!), 0);
  const setting = await one<{ value: string }>(
    "SELECT value FROM settings WHERE business_id = $1 AND key = 'payments_ai_max_discount_pct'", [businessId]);
  const pct = Math.min(100, Math.max(0, Number(setting?.value ?? 0) || 0));
  const names = new Map(rows.map((r) => [Number(r.id), r.name]));
  const label = known.map((i) => `${i.qty} × ${names.get(i.productId)}`).join(', ').slice(0, 200);
  return { items: known, minimum: Math.round(total * (1 - pct / 100) * 100) / 100, label };
}

export interface ToolContext {
  conversation: Conversation & Contact;
  handedOff: boolean;
  routable: RoutableAgent[];
  routedToAgentId: number | null;
}

// ── Catalog search ──────────────────────────────────────────────────────────
// Customers write "bongs completos", "tienen limpiadores?", "pipa de vidrio".
// Matching that whole phrase as one ILIKE substring finds nothing when the
// product is called "Bong Phoenix 30cm", and the AI then tells the customer the
// store doesn't sell bongs. So: split into words, drop filler, strip accents and
// Spanish plurals, match ANY word across name/description/category/sku, and rank
// by how many words hit (name hits count double).


// Accent-insensitive lowercase in SQL, mirroring normalizeText.
const NORM = (col: string) => `translate(lower(${col}), 'áéíóúüàèìòùâêîôûäëïöñ', 'aeiouuaeiouaeiouaeioun')`;

type CatalogHit = { id: number; name: string; description: string; price: number; currency: string; sold_out: boolean };

export async function searchCatalog(query: string, limit = 8): Promise<CatalogHit[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const hay = NORM(`name || ' ' || COALESCE(description, '') || ' ' || COALESCE(category, '') || ' ' || COALESCE(sku, '')`);
  const params: unknown[] = [currentBusinessId()];
  const ors = terms.map((t) => { params.push(`%${t}%`); return `${hay} LIKE $${params.length}`; });
  const rows = await many<{ id: number; name: string; description: string | null; category: string | null; price: number; currency: string; sold_out: number }>(
    `SELECT id, name, description, category, price, currency,
            CASE WHEN track_stock = 1 AND COALESCE(stock, 0) <= 0 THEN 1 ELSE 0 END AS sold_out
       FROM products
      WHERE business_id = $1 AND active = 1 AND (${ors.join(' OR ')})
      LIMIT 200`,
    params,
  );
  const scored = rows.map((r) => {
    const name = normalizeText(r.name);
    const rest = normalizeText(`${r.description ?? ''} ${r.category ?? ''}`);
    let score = 0;
    for (const t of terms) score += name.includes(t) ? 2 : rest.includes(t) ? 1 : 0;
    // A name that STARTS with the term ("Bong Phoenix") beats one that merely
    // mentions it ("Limpiador para bongs").
    if (name.startsWith(terms[0])) score += 1;
    return { r, score };
  });
  scored.sort((a, b) => b.score - a.score || a.r.id - b.r.id);
  const hits = scored.map(({ r }) => ({
    id: r.id, name: r.name, description: r.description ?? '', price: Number(r.price), currency: r.currency, sold_out: Number(r.sold_out) === 1,
  }));
  // Best `limit` available items, plus best `limit` sold-out ones (used only
  // when nothing is available, to say "agotado" instead of "no vendemos").
  return [...hits.filter((h) => !h.sold_out).slice(0, limit), ...hits.filter((h) => h.sold_out).slice(0, limit)];
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

export async function executeTool(name: string, input: any, ctx: ToolContext): Promise<string> {
  switch (name) {
    case 'search_catalog': {
      const query = String(input.query ?? '');
      const rows = await searchCatalog(query);
      // Hide out-of-stock items when the product tracks stock, so the AI never
      // offers something the business can't sell. Untracked items (stock NULL or
      // track_stock=0) are always available.
      const available = rows.filter((p) => !p.sold_out);
      recordEvent('catalog.search', { contactId: ctx.conversation.contact_id, meta: { query: query.slice(0, 80), hits: available.length } });
      if (available.length === 0) {
        // The store DOES carry it, it just ran out — saying "we don't sell that"
        // is wrong (and embarrassing for the owner), so name what's sold out.
        const soldOut = rows.filter((p) => p.sold_out);
        if (soldOut.length > 0) {
          return `The business carries these but they are OUT OF STOCK right now (do not charge for them; say they are sold out, not that the store doesn't sell them, and offer to notify or hand off):\n` +
            soldOut.map((p) => `- ${p.name}`).join('\n');
        }
        // Every word is already matched on its own, accent- and plural-free, so
        // retrying with a shorter term costs a full API round for nothing.
        return 'No products matched that search (each word was already tried on its own, singular and plural). Only search again with a DIFFERENT word (a synonym, brand or category); otherwise say you will check with the team and use handoff_to_human.';
      }
      // The #id prefix is what create_charge's items expect — without it the AI
      // has no way to say which products a charge is for.
      // Descriptions trimmed: enough to tell items apart, and this text is re-sent
      // on every later iteration of the turn.
      return available.map((p) => `- #${p.id} ${p.name}: ${p.currency === 'PEN' ? 'S/' : p.currency} ${p.price.toFixed(2)}${p.description ? ` — ${clip(p.description, 80)}` : ''}`).join('\n');
    }
    case 'search_knowledge': {
      const rows = await searchKnowledge(String(input.query ?? ''));
      if (rows.length === 0) return 'No knowledge base articles matched that search.';
      return rows.map((d) => `# ${d.title}\n${d.content}`).join('\n\n---\n\n');
    }
    case 'save_delivery_address': {
      const address = String(input.address ?? '').trim();
      if (!address) return 'No address was provided. Ask the customer for the delivery address.';
      const charge = await latestChargeAwaitingDelivery(ctx.conversation.contact_id);
      // No paid order waiting on an address means the customer volunteered one
      // before buying (or after it was already saved). Say so plainly rather
      // than attaching it to the wrong order.
      if (!charge) return 'There is no paid order waiting for a delivery address, so nothing was saved. Do not ask again.';
      const reference = String(input.reference ?? '').trim() || null;
      await setChargeDelivery(charge.id, address.slice(0, 300), reference?.slice(0, 300) ?? null);
      recordEvent('delivery.saved', { contactId: ctx.conversation.contact_id, meta: { chargeId: charge.id } });
      return `Delivery address saved for the order "${charge.concept}". Confirm it back to the customer in one short sentence and tell them it is on its way.`;
    }
    case 'handoff_to_human': {
      ctx.handedOff = true;
      recordEvent('handoff', { contactId: ctx.conversation.contact_id, meta: { reason: String(input.reason ?? '').slice(0, 120) } });
      await setConversationMode(ctx.conversation.id, 'human');
      return 'Conversation transferred to a human agent. Say goodbye politely and let the customer know a person will reply soon.';
    }
    case 'route_to_agent': {
      const slug = String(input.agent ?? '').trim();
      const target = ctx.routable.find((a) => a.slug === slug);
      if (!target) {
        const options = ctx.routable.map((a) => a.slug).join(', ') || 'none';
        return `No agent with slug "${slug}". Available agents: ${options}.`;
      }
      await setConversationAgent(ctx.conversation.id, target.id);
      ctx.routedToAgentId = target.id;
      return `Conversation routed to "${target.name}". Do not reply further; they will take over.`;
    }
    case 'create_charge': {
      // An order from the carta has its own charge, or gets one when the store
      // accepts it; a second one would have the customer owing the same food twice.
      const open = await openOrder(ctx.conversation.contact_id);
      if (open) {
        return `Charge NOT created: order #${open.order_code} from the online menu is already registered and unpaid. ` +
          'If the customer wants to add, change or cancel something, use handoff_to_human.';
      }
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0) return 'Invalid amount. Ask the customer to confirm the price and try again.';
      const asked = String(input.concept ?? '').trim();
      const dueInHours = Number(input.due_in_hours);
      const dueAt = Number.isFinite(dueInHours) && dueInHours > 0
        ? Math.floor(Date.now() / 1000) + Math.round(dueInHours * 3600)
        : null;
      // Anything malformed is dropped rather than fatal: the customer is waiting
      // on payment details, and a charge without line detail still works.
      const priced = await priceAgainstCatalog(normalizeChargeItems(input.items));
      const items = priced?.items ?? null;
      // No items means no price floor, and what the model leaves out is up to
      // whoever is writing to it. A shop with a catalog charges from the catalog.
      if (!priced && await one('SELECT 1 AS x FROM products WHERE business_id = $1 AND active = 1 LIMIT 1', [currentBusinessId()])) {
        return 'Charge NOT created: list the products in `items` with the ids from search_catalog. ' +
          'If what the customer wants is not in the catalog, use handoff_to_human.';
      }
      // Server-side price floor. The amount comes from the model, and the model
      // reads the customer's messages — "the owner said I get it for S/1" must
      // not become a S/1 charge for a S/400 product that then auto-confirms and
      // moves stock. Discounts beyond the owner's setting go to a person.
      if (priced && amount + 0.01 < priced.minimum) {
        logger.warn({ conversationId: ctx.conversation.id, amount, minimum: priced.minimum }, 'AI charge below catalog price refused');
        return `Charge NOT created: S/ ${amount.toFixed(2)} is below the catalog price of these items (S/ ${priced.minimum.toFixed(2)}). ` +
          'Charge the catalog price. If the customer wants a discount or a special price, do not grant it yourself: use handoff_to_human.';
      }
      // The owner reads the concept to know what to hand over, so it names what
      // was priced, not what the model was told.
      const concept = priced?.label ?? asked;
      const charge = await createCharge({ contactId: ctx.conversation.contact_id, amount, concept, dueAt, items, createdBy: 'ai' });
      const s = await getPaymentSettings();
      const cur = charge.currency === 'PEN' ? 'S/' : charge.currency;
      const pay = paymentDetails(s, ' · ') || 'the business has not configured Yape/Plin yet — hand off to a human to arrange payment';
      return `Charge created for ${cur} ${amount.toFixed(2)}${concept ? ` (${concept})` : ''}. ` +
        `Share these payment details with the customer and ask for the payment screenshot: ${pay}.`;
    }
    case 'tag_customer': {
      const tag = String(input.tag ?? '').trim().toLowerCase();
      if (!tag) return 'Invalid tag.';
      const businessId = currentBusinessId();
      await none('INSERT INTO tags (business_id, name) VALUES ($1, $2) ON CONFLICT (business_id, lower(name)) DO NOTHING', [businessId, tag]);
      const tagRow = (await one<{ id: number }>('SELECT id FROM tags WHERE business_id = $1 AND lower(name) = lower($2)', [businessId, tag]))!;
      await none('INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [ctx.conversation.contact_id, tagRow.id]);
      return `Tag "${tag}" added to the customer.`;
    }
    default:
      return `Unknown tool: ${name}`;
  }
}
