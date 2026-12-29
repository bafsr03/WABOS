import { many, one, tx } from '../db/index.js';
import { logger } from '../logger.js';
import { config } from '../config.js';
import { isEmailEnabled, sendMail } from './mailer.js';
import { notifyOwner } from './owner-notices.js';

// Plans paid month by month: through Flow (billing/flow.ts), or by Yape or
// transfer, which the owner checks and activates in /admin. They end by themselves. Complimentary shops (a paid plan with no
// subscription status) are never touched: they have no end date on purpose.

export const MANUAL_TIERS = ['basico', 'avanzado', 'pro'] as const;
export const GRACE_DAYS = 5;
const DAY = 86_400;
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

/** Soles per month. The website shows the same prices (apps/web/lib/plans.ts). */
export const PLAN_PRICE = { basico: 39, avanzado: 79, pro: 139 } as const;
type Tier = (typeof MANUAL_TIERS)[number];
/** Until December 2026. Whoever was paying it keeps it while their plan doesn't lapse. */
const OLD_PRICE: Partial<Record<Tier, number>> = { basico: 29, avanzado: 69 };

/** A year in one payment: 5% less, rounded down to whole soles. Same rule in apps/web/lib/plans.ts and apps/dashboard/lib/plans.ts. */
export const yearPrice = (monthly: number) => Math.floor(monthly * 12 * 95 / 100);

/** What each plan costs THIS business per month. */
export async function pricesFor(businessId: number): Promise<Record<Tier, number>> {
  const last = await one<{ tier: Tier; per_month: number }>(
    `SELECT p.tier, (p.amount / p.months)::float8 AS per_month FROM manual_payments p JOIN businesses b ON b.id = p.business_id
      WHERE p.business_id = $1 AND b.subscription_status = 'manual' AND b.plan_tier = p.tier ORDER BY p.id DESC LIMIT 1`, [businessId]);
  const old = last && OLD_PRICE[last.tier];
  return { ...PLAN_PRICE, ...(old && last.per_month <= old ? { [last.tier]: old } : {}) };
}

/** The next automatic charge: never more than what they agreed to for this plan. */
export async function renewalPrice(businessId: number, tier: Tier): Promise<number> {
  const price = (await pricesFor(businessId))[tier];
  const agreed = await one<{ tier: string | null; amount: number | null }>('SELECT tier, amount FROM flow_customers WHERE business_id = $1', [businessId]);
  return agreed?.tier === tier && agreed.amount ? Math.min(agreed.amount, price) : price;
}

function refusal(biz: { plan_tier: string; status: string | null; ends: number | null } | undefined, now: number): string | null {
  if (!biz) return 'Ese negocio no existe';
  if (biz.plan_tier !== 'free' && !biz.status) return 'Este negocio tiene un plan de cortesía sin vencimiento. No necesita activación.';
  if (['active', 'on_trial', 'past_due', 'paused', 'unpaid'].includes(biz.status ?? '') || (biz.status === 'cancelled' && (biz.ends ?? 0) > now)) {
    return 'Este negocio ya paga con tarjeta. Cancela primero esa suscripción para no cobrarle dos veces.';
  }
  return null;
}
const BIZ = 'SELECT plan_tier, subscription_status AS status, current_period_end AS ends FROM businesses WHERE id = $1';

/** Asked before taking anyone's money. */
export async function assertCanPrepay(businessId: number): Promise<void> {
  const why = refusal(await one<any>(BIZ, [businessId]), Math.floor(Date.now() / 1000));
  if (why) throw bad(why);
}

export const activateManualPlan = (input: { businessId: number; tier: Tier; months: number; amount: number; operationNumber: string; userId: number }) =>
  activatePrepaidPlan({ ...input, provider: 'manual' });

export async function activatePrepaidPlan(input: {
  businessId: number; tier: Tier; months: number; amount: number; operationNumber: string;
  provider: 'manual' | 'flow'; userId: number | null; flowOrderId?: string;
}): Promise<{ periodEnd: number }> {
  const now = Math.floor(Date.now() / 1000);
  return tx(async (c) => {
    const { rows: [biz] } = await c.query(`${BIZ} FOR UPDATE`, [input.businessId]);
    const { rows: [used] } = await c.query('SELECT period_end FROM manual_payments WHERE operation_number = $1', [input.operationNumber]);
    // Flow repeats its notices; a person typing the same number twice made a mistake.
    if (used && input.provider === 'flow') return { periodEnd: used.period_end };
    if (used) throw bad('Ese número de operación ya se usó para activar un plan.');
    const why = refusal(biz, now);
    if (why) throw bad(why);
    // Paying early adds to the time left. On another plan, what was left is worth
    // the same money there: 10 days of Avanzado are 23 of Básico.
    const left = biz.status === 'manual' && biz.ends > now ? biz.ends - now : 0;
    const from = now + Math.round(left * (PLAN_PRICE[biz.plan_tier as Tier] ?? 0) / PLAN_PRICE[input.tier]);
    const { rows: [{ ends }] } = await c.query(
      `SELECT extract(epoch from ((to_timestamp($1) AT TIME ZONE 'America/Lima' + make_interval(months => $2)) AT TIME ZONE 'America/Lima'))::bigint AS ends`,
      [from, input.months]);
    await c.query(
      `UPDATE businesses SET plan_tier = $2, subscription_status = 'manual', billing_provider = $4, current_period_end = $3 WHERE id = $1`,
      [input.businessId, input.tier, ends, input.provider]);
    await c.query(
      `INSERT INTO manual_payments (business_id, tier, months, amount, operation_number, period_end, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [input.businessId, input.tier, input.months, input.amount, input.operationNumber, ends, input.userId]);
    // A year is a single payment, so the monthly charge stops. On another plan, the
    // monthly charge follows the plan they just chose.
    if (input.months === 12) await c.query('UPDATE flow_customers SET auto_renew = false, register_token = NULL WHERE business_id = $1', [input.businessId]);
    else await c.query('UPDATE flow_customers SET tier = $2, amount = $3 WHERE business_id = $1 AND tier <> $2', [input.businessId, input.tier, PLAN_PRICE[input.tier]]);
    if (input.flowOrderId) await c.query('UPDATE flow_orders SET paid_at = $2 WHERE id = $1', [input.flowOrderId, now]);
    return { periodEnd: ends };
  });
}

/** Hourly: tells the owner who is about to run out, and ends plans 5 days after their date. */
export async function sweepManualPlans(now = Math.floor(Date.now() / 1000)): Promise<void> {
  const date = (s: number) => new Date(s * 1000).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'long' });
  const ending = await many<{ id: number; name: string; plan_tier: Tier; ends: number; email: string | null; wa_phone: string | null; auto: boolean }>(
    `SELECT b.id, b.name, b.plan_tier, b.current_period_end AS ends, b.wa_phone, COALESCE(f.auto_renew, false) AND $2 AS auto,
            (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.business_id = b.id ORDER BY m.created_at LIMIT 1) AS email
       FROM businesses b LEFT JOIN flow_customers f ON f.business_id = b.id
      WHERE b.subscription_status = 'manual' AND b.current_period_end <= $1`, [now + 3 * DAY, config.flowAutoRenew]);
  for (const b of ending) {
    const phase = b.ends > now ? 'soon' : 'due';
    if (b.auto) { // the charge itself brings its own news (billing/flow-renewals.ts)
      if (phase === 'due') continue;
      const amount = await renewalPrice(b.id, b.plan_tier);
      const fresh = await notifyOwner(`Se renueva solo: el plan ${b.plan_tier} de "${b.name}", S/${amount} el ${date(b.ends)}.`, `plan:${b.id}:${b.ends}:auto`);
      if (fresh && b.email && isEmailEnabled()) {
        await sendMail({
          to: b.email, subject: `Tu plan de WABOS se renueva el ${date(b.ends)}`,
          text: `Hola:\n\nEl ${date(b.ends)} se cobrarán S/${amount} a tu Yape o tarjeta por un mes más del plan de "${b.name}". No tienes que hacer nada.\n\n` +
            `Si no quieres que se renueve, desactívalo antes de esa fecha:\n${config.dashboardUrl}/settings?tab=plan\n\nWABOS`,
        }).catch((err) => logger.warn({ err, businessId: b.id }, 'renewal notice email failed'));
      }
      continue;
    }
    const fresh = await notifyOwner(
      `${phase === 'soon' ? 'Vence pronto' : 'Venció'}: el plan ${b.plan_tier} de "${b.name}" (${date(b.ends)}).\n` +
      `Contacto: ${[b.wa_phone, b.email].filter(Boolean).join(' · ') || 'sin datos'}\n` +
      `Si no paga, vuelve al plan gratis el ${date(b.ends + GRACE_DAYS * DAY)}.`,
      `plan:${b.id}:${b.ends}:${phase}`);
    if (fresh && b.email && isEmailEnabled()) {
      await sendMail({
        to: b.email,
        subject: phase === 'soon' ? `Tu plan de WABOS vence el ${date(b.ends)}` : 'Tu plan de WABOS venció',
        text: `Hola:\n\nEl plan de "${b.name}" ${phase === 'soon' ? 'vence' : 'venció'} el ${date(b.ends)}. No se cobra solo: para seguir, paga aquí un mes o un año:\n${config.dashboardUrl}/settings?tab=plan\n\n` +
          `Si no, el ${date(b.ends + GRACE_DAYS * DAY)} tu cuenta pasa al plan gratis. No se borra nada.\n\nWABOS`,
      }).catch((err) => logger.warn({ err, businessId: b.id }, 'plan reminder email failed'));
    }
  }
  const ended = await many<{ id: number }>(
    `UPDATE businesses SET plan_tier = 'free', subscription_status = 'expired'
      WHERE subscription_status = 'manual' AND current_period_end < $1 RETURNING id`, [now - GRACE_DAYS * DAY]);
  for (const b of ended) logger.info({ businessId: b.id }, 'manual plan ended');
}
