import { one } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { getUsageRow } from './usage.js';

// Thin premium-tier seam. The tier is the businesses.plan_tier column, kept in
// sync with the billing provider by its webhook. New signups start on 'free'
// (a limited trial); the paid ladder is basico → avanzado → pro; 'enterprise'
// is a manual contact-us tier (no self-serve checkout). Voice DNA (style
// analysis) unlocks at avanzado; everything else, the carta digital included,
// is in every plan and grows by its limits. Feature call sites use
// isFeatureEnabled()/assertWithinLimit() and need no per-tier changes.
const FEATURE_MATRIX: Record<string, string[]> = {
  free: [],
  basico: [],
  avanzado: ['style_analysis'],
  pro: ['*'],
  enterprise: ['*'],
};

export type PlanTier = keyof typeof FEATURE_MATRIX;

// Structural per-tier caps. `contacts`/`agents` are enforced on the create
// endpoints; `aiMessagesPerMonth` is the hard cap on auto-replies; `numbers` is
// informational (a WhatsApp number == a workspace/subscription, not enforced here).
//
// `aiCostUsdPerMonth` is a second, invisible ceiling on Claude spend: ~40% of the
// plan's net revenue (price ÷ 1.18 IGV ÷ ~3.5 PEN/USD). At normal cost per reply
// (~$0.002) the message cap is reached first; this only trips when something
// goes wrong (a runaway chat, a bloated prompt, an expensive model override), so
// one business can never cost more than it pays.
export interface PlanLimits { numbers: number; contacts: number; agents: number; products: number; aiMessagesPerMonth: number; aiCostUsdPerMonth: number }
const INF = Number.POSITIVE_INFINITY;
const LIMITS: Record<string, PlanLimits> = {
  free: { numbers: 1, contacts: 100, agents: 1, products: 20, aiMessagesPerMonth: 200, aiCostUsdPerMonth: 1 },
  basico: { numbers: 1, contacts: 1000, agents: 1, products: 200, aiMessagesPerMonth: 1000, aiCostUsdPerMonth: 3.7 },
  avanzado: { numbers: 1, contacts: 5000, agents: 3, products: 1000, aiMessagesPerMonth: 3000, aiCostUsdPerMonth: 7.6 },
  pro: { numbers: 2, contacts: 20000, agents: 5, products: 5000, aiMessagesPerMonth: 6000, aiCostUsdPerMonth: 13.5 },
  enterprise: { numbers: INF, contacts: INF, agents: INF, products: INF, aiMessagesPerMonth: INF, aiCostUsdPerMonth: INF },
};

export async function getLimits(): Promise<PlanLimits> {
  // Unknown tier → the most restrictive caps (safest for cost).
  return LIMITS[await getPlanTier()] ?? LIMITS.free;
}

// The cap message is shown to the owner as-is, so the table name can't leak in.
const LIMIT_NOUN: Record<'contacts' | 'agents' | 'products', string> = {
  contacts: 'contactos', agents: 'agentes', products: 'productos',
};

// Throws a 402-flavored error when creating another row of `kind` would exceed
// the tier cap. Call before an INSERT on a capped resource.
export async function assertWithinLimit(kind: 'contacts' | 'agents' | 'products'): Promise<void> {
  const limit = (await getLimits())[kind];
  if (limit === INF) return;
  // Test contacts don't count against the plan (they're not real CRM contacts).
  const testFilter = kind === 'contacts' ? ' AND is_test = 0' : '';
  const row = await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${kind} WHERE business_id = $1${testFilter}`, [currentBusinessId()]);
  if ((row?.n ?? 0) >= limit) {
    throw Object.assign(new Error(`Alcanzaste el límite de tu plan (${limit} ${LIMIT_NOUN[kind]}). Actualiza para agregar más.`), { code: 'PLAN_LIMIT' });
  }
}

export async function getPlanTier(): Promise<string> {
  const row = await one<{ plan_tier: string }>('SELECT plan_tier FROM businesses WHERE id = $1', [currentBusinessId()]);
  return row?.plan_tier ?? 'free';
}

export interface AiUsage { messages: number; limit: number; period: string; inputTokens: number; outputTokens: number; costUsd: number; costLimitUsd: number }

// Current business's AI-message usage this period alongside its tier cap. Feeds
// the hard-cap check and the dashboard usage meter (/api/status).
export async function getAiUsage(): Promise<AiUsage> {
  const [row, limits] = await Promise.all([getUsageRow(), getLimits()]);
  return {
    messages: row.messages,
    limit: limits.aiMessagesPerMonth,
    period: row.period,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    costUsd: Number(row.cost_usd) || 0,
    costLimitUsd: limits.aiCostUsdPerMonth,
  };
}

// True while the business is under its monthly AI-message allotment. Consulted
// before the AI auto-replies; at the cap the AI pauses (hard cap) until the
// period rolls over or the plan is upgraded. ∞ tiers are always within limit.
// The spend ceiling pauses it the same way (see aiCostUsdPerMonth above).
export async function isAiWithinLimit(): Promise<boolean> {
  const { messages, limit, costUsd, costLimitUsd } = await getAiUsage();
  const underMessages = limit === INF || messages < limit;
  const underSpend = costLimitUsd === INF || costUsd < costLimitUsd;
  return underMessages && underSpend;
}

/**
 * Spend ceiling only (not the reply count): for AI work that isn't a customer
 * reply — the POS camera, receipt reading, the agent test bench. Those used to
 * run unmetered, so a script could spend without limit on any plan.
 */
export async function isAiSpendWithinLimit(): Promise<boolean> {
  const { costUsd, costLimitUsd } = await getAiUsage();
  return costLimitUsd === INF || costUsd < costLimitUsd;
}

// Cost is only known after the model answers, so parallel calls would all pass
// the check above. Each running call holds a reservation until it is metered.
const RESERVE_USD = 0.25;
const inFlight = new Map<number, number>();

/** Returns a release function, or null when the ceiling (or the reply cap) is reached. */
export async function reserveAiCall(isTest: boolean): Promise<(() => void) | null> {
  const biz = currentBusinessId();
  const ahead = inFlight.get(biz) ?? 0;
  inFlight.set(biz, ahead + 1); // before any await, so parallel callers see each other
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (inFlight.get(biz) ?? 1) - 1;
    if (n > 0) inFlight.set(biz, n); else inFlight.delete(biz);
  };
  try {
    const { costUsd, costLimitUsd, messages, limit } = await getAiUsage();
    const spendOk = costLimitUsd === INF || costUsd + ahead * RESERVE_USD < costLimitUsd;
    const repliesOk = isTest || limit === INF || messages + ahead < limit;
    if (spendOk && repliesOk) return release;
  } catch (err) { release(); throw err; }
  release();
  return null;
}

export async function isFeatureEnabled(feature: string): Promise<boolean> {
  const allowed = FEATURE_MATRIX[await getPlanTier()] ?? FEATURE_MATRIX.free ?? [];
  return allowed.includes('*') || allowed.includes(feature);
}

// Features the dashboard cares about, resolved for the current tier. Sent on
// /api/status so the UI can gray out gated actions.
export const GATED_FEATURES = ['style_analysis'] as const;

export async function featureFlags(): Promise<Record<string, boolean>> {
  const entries = await Promise.all(GATED_FEATURES.map(async (f) => [f, await isFeatureEnabled(f)] as const));
  return Object.fromEntries(entries);
}
