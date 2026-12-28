import { many, tx } from '../db/index.js';
import { logger } from '../logger.js';
import { notifyOwner } from './owner-notices.js';

// Plans paid by Yape or transfer. The owner checks the money and activates the
// plan in /admin; it ends by itself. Complimentary shops (a paid plan with no
// subscription status) are never touched: they have no end date on purpose.

export const MANUAL_TIERS = ['basico', 'avanzado', 'pro'] as const;
const GRACE_DAYS = 5;
const DAY = 86_400;
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

export async function activateManualPlan(input: {
  businessId: number; tier: (typeof MANUAL_TIERS)[number]; months: number; amount: number; operationNumber: string; userId: number;
}): Promise<{ periodEnd: number }> {
  const now = Math.floor(Date.now() / 1000);
  return tx(async (c) => {
    const { rows: [biz] } = await c.query(
      'SELECT plan_tier, subscription_status AS status, current_period_end AS ends FROM businesses WHERE id = $1 FOR UPDATE', [input.businessId]);
    if (!biz) throw bad('Ese negocio no existe');
    if (biz.plan_tier !== 'free' && !biz.status) throw bad('Este negocio tiene un plan de cortesía sin vencimiento. No necesita activación.');
    if (['active', 'on_trial', 'past_due', 'paused', 'unpaid'].includes(biz.status) || (biz.status === 'cancelled' && biz.ends > now)) {
      throw bad('Este negocio ya paga con tarjeta. Cancela primero esa suscripción para no cobrarle dos veces.');
    }
    const { rowCount: used } = await c.query('SELECT 1 FROM manual_payments WHERE operation_number = $1', [input.operationNumber]);
    if (used) throw bad('Ese número de operación ya se usó para activar un plan.');
    // Paying early adds to the time left; another plan starts today.
    const from = biz.status === 'manual' && biz.plan_tier === input.tier && biz.ends > now ? biz.ends : now;
    const { rows: [{ ends }] } = await c.query(
      `SELECT extract(epoch from ((to_timestamp($1) AT TIME ZONE 'America/Lima' + make_interval(months => $2)) AT TIME ZONE 'America/Lima'))::bigint AS ends`,
      [from, input.months]);
    await c.query(
      `UPDATE businesses SET plan_tier = $2, subscription_status = 'manual', billing_provider = 'manual', current_period_end = $3 WHERE id = $1`,
      [input.businessId, input.tier, ends]);
    await c.query(
      `INSERT INTO manual_payments (business_id, tier, months, amount, operation_number, period_end, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [input.businessId, input.tier, input.months, input.amount, input.operationNumber, ends, input.userId]);
    return { periodEnd: ends };
  });
}

/** Hourly: tells the owner who is about to run out, and ends plans 5 days after their date. */
export async function sweepManualPlans(now = Math.floor(Date.now() / 1000)): Promise<void> {
  const date = (s: number) => new Date(s * 1000).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'long' });
  const ending = await many<{ id: number; name: string; plan_tier: string; ends: number; email: string | null; wa_phone: string | null }>(
    `SELECT b.id, b.name, b.plan_tier, b.current_period_end AS ends, b.wa_phone,
            (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.business_id = b.id ORDER BY m.created_at LIMIT 1) AS email
       FROM businesses b WHERE b.subscription_status = 'manual' AND b.current_period_end <= $1`, [now + 3 * DAY]);
  for (const b of ending) {
    const phase = b.ends > now ? 'soon' : 'due';
    await notifyOwner(
      `${phase === 'soon' ? 'Vence pronto' : 'Venció'}: el plan ${b.plan_tier} de "${b.name}" (${date(b.ends)}).\n` +
      `Contacto: ${[b.wa_phone, b.email].filter(Boolean).join(' · ') || 'sin datos'}\n` +
      `Si no paga, vuelve al plan gratis el ${date(b.ends + GRACE_DAYS * DAY)}.`,
      `plan:${b.id}:${b.ends}:${phase}`);
  }
  const ended = await many<{ id: number }>(
    `UPDATE businesses SET plan_tier = 'free', subscription_status = 'expired'
      WHERE subscription_status = 'manual' AND current_period_end < $1 RETURNING id`, [now - GRACE_DAYS * DAY]);
  for (const b of ended) logger.info({ businessId: b.id }, 'manual plan ended');
}
