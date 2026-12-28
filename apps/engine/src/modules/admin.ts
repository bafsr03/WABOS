import { one, many } from '../db/index.js';
import { config } from '../config.js';
import { cartaUrl } from './carta.js';
import { currentPeriod } from './usage.js';

// Owner-only ops console. These are the ONLY cross-tenant reads in the app: they
// deliberately ignore the per-business scoping to aggregate the whole platform.
// Access is gated by isAdminUser() (email ∈ config.adminEmails) on the route.

export async function isAdminUser(uid: number | undefined | null): Promise<boolean> {
  if (!uid || config.adminEmails.length === 0) return false;
  const row = await one<{ email: string; verified: number | null }>('SELECT email, email_verified_at AS verified FROM users WHERE id = $1', [uid]);
  return !!row && row.verified != null && config.adminEmails.includes(row.email.trim().toLowerCase());
}

const nowEpoch = () => Math.floor(Date.now() / 1000);

export interface AdminBusinessRow {
  id: number; name: string; plan_tier: string; created_at: number;
  wa_phone: string | null; owner_email: string | null;
  /** First-touch acquisition source (migration 0017); null = direct/unknown. */
  utm_source: string | null; utm_content: string | null;
  contacts: number; products: number; sales: number; revenue: number;
  ai_messages_month: number; ai_cost_month_usd: number; last_activity: number | null;
  /** The public page, if it was ever published. `carta_blocked` = we took it down. */
  carta_slug: string | null; carta_url: string | null; carta_blocked: boolean | null; orders: number;
}

/** Takes a store's page off our domain, or puts it back. false = it has none. */
export async function setCartaBlocked(businessId: number, blocked: boolean): Promise<boolean> {
  return !!(await one('UPDATE cartas SET blocked = $2 WHERE business_id = $1 RETURNING 1', [businessId, blocked]));
}

export interface AdminOverview {
  generatedAt: number;
  users: { total: number; new7d: number; new30d: number };
  businesses: { total: number; waConnected: number; byTier: Record<string, number> };
  activity: { messagesTotal: number; messages24h: number; messages7d: number; aiMessages30d: number };
  /**
   * The acquisition funnel, in businesses (not users, not signups).
   *
   * `activeWeek` is the North Star: a business that sold something, or whose AI
   * answered a REAL customer, in the last 7 days. Everything before it is a step
   * that leaks — signup → carta published is the one to watch before spending
   * anything on traffic. Linking WhatsApp is optional.
   */
  funnel: {
    signups: number; signups7d: number; signups30d: number;
    cartas: number;         // published their page
    ordered: number;        // got at least one order from it
    connected: number;      // linked a WhatsApp number at all
    everReplied: number;    // the AI has answered a real customer at least once
    activeWeek: number;     // sold or replied in the last 7 days  ← North Star
    paying: number;
  };
  /** Signups grouped by first-touch source; 'directo' collects the un-tagged. */
  bySource: Record<string, number>;
  commerce: { contacts: number; products: number; sales: number; revenue: number; revenue30d: number };
  // Claude API spend. Rows since migration 0024 carry cost_usd priced per call
  // with the real model and cache split (ai/pricing.ts); older rows fall back to
  // tokens × the configured price, so the all-time figure is partly an estimate.
  ai: {
    model: string; priceInputPerM: number; priceOutputPerM: number;
    messagesMonth: number; tokensInMonth: number; tokensOutMonth: number;
    tokensInAll: number; tokensOutAll: number;
    cacheReadMonth: number; cacheWriteMonth: number;
    estCostMonthUsd: number; estCostAllUsd: number; costPerReplyMonthUsd: number | null;
    businessesAtCap: number;
  };
  subscriptions: { paying: number; byStatus: Record<string, number> };
  list: AdminBusinessRow[];
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const now = nowEpoch();
  const d7 = now - 7 * 86400;
  const d30 = now - 30 * 86400;
  const d1 = now - 86400;

  const period = currentPeriod();                 // 'YYYY-MM' for the AI-usage rows
  const priceIn = config.aiPriceInputPerM;
  const priceOut = config.aiPriceOutputPerM;
  // Per row: the metered cost when we have it, else the legacy token estimate.
  const COST_SQL = `CASE WHEN cost_usd > 0 THEN cost_usd
    ELSE input_tokens / 1e6 * $PIN + output_tokens / 1e6 * $POUT END`;
  const costSql = (pin: number, pout: number) => COST_SQL.replace('$PIN', `$${pin}`).replace('$POUT', `$${pout}`);

  const count = async (q: string, p: any[] = []) => (await one<{ n: number }>(q, p))?.n ?? 0;
  const sum = async (q: string, p: any[] = []) => (await one<{ s: number }>(q, p))?.s ?? 0;

  const [
    usersTotal, usersNew7d, usersNew30d,
    bizTotal, waConnected,
    messagesTotal, messages24h, messages7d, aiMessages30d,
    contacts, products, sales, revenue, revenue30d,
    tokensInMonth, tokensOutMonth, messagesMonth, tokensInAll, tokensOutAll,
    cacheReadMonth, cacheWriteMonth, estCostMonthUsd, estCostAllUsd,
    businessesAtCap, paying,
    bizNew7d, bizNew30d, everReplied, activeWeek, cartas, ordered,
  ] = await Promise.all([
    count('SELECT COUNT(*)::int AS n FROM users'),
    count('SELECT COUNT(*)::int AS n FROM users WHERE created_at >= $1', [d7]),
    count('SELECT COUNT(*)::int AS n FROM users WHERE created_at >= $1', [d30]),
    count('SELECT COUNT(*)::int AS n FROM businesses'),
    count("SELECT COUNT(*)::int AS n FROM businesses WHERE wa_phone IS NOT NULL AND wa_phone <> ''"),
    count('SELECT COUNT(*)::int AS n FROM messages'),
    count('SELECT COUNT(*)::int AS n FROM messages WHERE timestamp >= $1', [d1]),
    count('SELECT COUNT(*)::int AS n FROM messages WHERE timestamp >= $1', [d7]),
    count('SELECT COUNT(*)::int AS n FROM messages WHERE from_ai = 1 AND timestamp >= $1', [d30]),
    count('SELECT COUNT(*)::int AS n FROM contacts WHERE is_test = 0'),
    count('SELECT COUNT(*)::int AS n FROM products'),
    count("SELECT COUNT(*)::int AS n FROM sales WHERE status = 'completed'"),
    sum("SELECT COALESCE(SUM(total),0)::float AS s FROM sales WHERE status = 'completed'"),
    sum("SELECT COALESCE(SUM(total),0)::float AS s FROM sales WHERE status = 'completed' AND sold_at >= $1", [d30]),
    // AI usage: this month (by period) and all-time
    sum('SELECT COALESCE(SUM(input_tokens),0)::float8 AS s FROM ai_usage WHERE period = $1', [period]),
    sum('SELECT COALESCE(SUM(output_tokens),0)::float8 AS s FROM ai_usage WHERE period = $1', [period]),
    sum('SELECT COALESCE(SUM(messages),0)::float8 AS s FROM ai_usage WHERE period = $1', [period]),
    sum('SELECT COALESCE(SUM(input_tokens),0)::float8 AS s FROM ai_usage'),
    sum('SELECT COALESCE(SUM(output_tokens),0)::float8 AS s FROM ai_usage'),
    sum('SELECT COALESCE(SUM(cache_read_tokens),0)::float8 AS s FROM ai_usage WHERE period = $1', [period]),
    sum('SELECT COALESCE(SUM(cache_write_tokens),0)::float8 AS s FROM ai_usage WHERE period = $1', [period]),
    sum(`SELECT COALESCE(SUM(${costSql(2, 3)}),0)::float8 AS s FROM ai_usage WHERE period = $1`, [period, priceIn, priceOut]),
    sum(`SELECT COALESCE(SUM(${costSql(1, 2)}),0)::float8 AS s FROM ai_usage`, [priceIn, priceOut]),
    // Businesses that hit their tier's monthly AI-message cap this period (caps
    // mirror entitlements.LIMITS.aiMessagesPerMonth; enterprise = ∞ so excluded).
    count(`SELECT COUNT(*)::int AS n FROM businesses b
             JOIN ai_usage au ON au.business_id = b.id AND au.period = $1
            WHERE b.plan_tier IN ('free','basico','avanzado','pro')
              AND au.messages >= CASE b.plan_tier
                WHEN 'free' THEN 200 WHEN 'basico' THEN 1000
                WHEN 'avanzado' THEN 3000 WHEN 'pro' THEN 6000 END`, [period]),
    count("SELECT COUNT(*)::int AS n FROM businesses WHERE plan_tier IN ('basico','avanzado','pro')"),
    // Funnel steps. messages has no business_id of its own, so activation has to
    // be reached through conversations; contacts.is_test = 0 keeps the agent
    // testing sandbox from counting as a real customer being served.
    count('SELECT COUNT(*)::int AS n FROM businesses WHERE created_at >= $1', [d7]),
    count('SELECT COUNT(*)::int AS n FROM businesses WHERE created_at >= $1', [d30]),
    count(`SELECT COUNT(DISTINCT c.business_id)::int AS n
             FROM messages m
             JOIN conversations c ON c.id = m.conversation_id
             JOIN contacts ct ON ct.id = c.contact_id
            WHERE m.from_ai = 1 AND ct.is_test = 0`),
    count(`SELECT COUNT(*)::int AS n FROM (
           SELECT c.business_id
             FROM messages m
             JOIN conversations c ON c.id = m.conversation_id
             JOIN contacts ct ON ct.id = c.contact_id
            WHERE m.from_ai = 1 AND ct.is_test = 0 AND m.timestamp >= $1
           UNION
           SELECT business_id FROM sales WHERE status = 'completed' AND sold_at >= $1) a`, [d7]),
    count('SELECT COUNT(*)::int AS n FROM cartas WHERE published AND NOT blocked'),
    count('SELECT COUNT(DISTINCT business_id)::int AS n FROM orders'),
  ]);

  const tierRows = await many<{ plan_tier: string; n: number }>(
    'SELECT plan_tier, COUNT(*)::int AS n FROM businesses GROUP BY plan_tier');
  const byTier: Record<string, number> = {};
  for (const t of tierRows) byTier[t.plan_tier] = t.n;

  const statusRows = await many<{ subscription_status: string | null; n: number }>(
    'SELECT subscription_status, COUNT(*)::int AS n FROM businesses GROUP BY subscription_status');
  const byStatus: Record<string, number> = {};
  for (const r of statusRows) byStatus[r.subscription_status ?? 'ninguno'] = r.n;

  const sourceRows = await many<{ utm_source: string | null; n: number }>(
    'SELECT utm_source, COUNT(*)::int AS n FROM businesses GROUP BY utm_source ORDER BY n DESC');
  const bySource: Record<string, number> = {};
  for (const r of sourceRows) bySource[r.utm_source ?? 'directo'] = r.n;

  const list = await many<AdminBusinessRow>(
    `SELECT b.id, b.name, b.plan_tier, b.created_at, b.wa_phone, b.utm_source, b.utm_content,
       (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.business_id = b.id ORDER BY m.created_at LIMIT 1) AS owner_email,
       (SELECT COUNT(*)::int FROM contacts c WHERE c.business_id = b.id AND c.is_test = 0) AS contacts,
       (SELECT COUNT(*)::int FROM products p WHERE p.business_id = b.id) AS products,
       (SELECT COUNT(*)::int FROM orders o WHERE o.business_id = b.id) AS orders,
       ca.slug AS carta_slug, ca.blocked AS carta_blocked,
       (SELECT COUNT(*)::int FROM sales s WHERE s.business_id = b.id AND s.status = 'completed') AS sales,
       (SELECT COALESCE(SUM(total),0)::float FROM sales s WHERE s.business_id = b.id AND s.status = 'completed') AS revenue,
       COALESCE(au.messages, 0)::int AS ai_messages_month,
       COALESCE(CASE WHEN au.cost_usd > 0 THEN au.cost_usd
         ELSE au.input_tokens / 1e6 * $2 + au.output_tokens / 1e6 * $3 END, 0)::float AS ai_cost_month_usd,
       GREATEST(
         (SELECT MAX(s.sold_at) FROM sales s WHERE s.business_id = b.id),
         (SELECT MAX(c.last_message_at) FROM conversations c WHERE c.business_id = b.id)
       ) AS last_activity
     FROM businesses b
     LEFT JOIN ai_usage au ON au.business_id = b.id AND au.period = $1
     LEFT JOIN cartas ca ON ca.business_id = b.id AND (ca.published OR ca.blocked)
     ORDER BY b.created_at DESC`, [period, priceIn, priceOut]);

  return {
    generatedAt: now,
    users: { total: usersTotal, new7d: usersNew7d, new30d: usersNew30d },
    businesses: { total: bizTotal, waConnected, byTier },
    activity: { messagesTotal, messages24h, messages7d, aiMessages30d },
    funnel: {
      signups: bizTotal, signups7d: bizNew7d, signups30d: bizNew30d,
      cartas, ordered, connected: waConnected, everReplied, activeWeek, paying,
    },
    bySource,
    commerce: { contacts, products, sales, revenue, revenue30d },
    ai: {
      model: `${config.aiModelDefault} → ${config.aiModelSales}`, priceInputPerM: priceIn, priceOutputPerM: priceOut,
      messagesMonth, tokensInMonth, tokensOutMonth, tokensInAll, tokensOutAll,
      cacheReadMonth, cacheWriteMonth,
      estCostMonthUsd, estCostAllUsd,
      costPerReplyMonthUsd: messagesMonth > 0 ? estCostMonthUsd / messagesMonth : null,
      businessesAtCap,
    },
    subscriptions: { paying, byStatus },
    list: list.map((b) => ({ ...b, carta_url: b.carta_slug && cartaUrl(b.carta_slug) })),
  };
}
