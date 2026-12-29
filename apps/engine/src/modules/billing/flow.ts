import crypto from 'node:crypto';
import { config } from '../../config.js';
import { one, many, none } from '../../db/index.js';
import { currentBusinessId } from '../../context.js';
import { logger } from '../../logger.js';
import { assertCanPrepay, activatePrepaidPlan, pricesFor, yearPrice } from '../manual-plans.js';
import { notifyOwner } from '../owner-notices.js';
import { type BillingProvider, billingDisabled, badPlan } from './provider.js';

// Flow (flow.cl, Peru): each month or year is one payment on Flow's page. The
// monthly charge to a linked Yape or card is in flow-renewals.ts.
// Flow only tells us "something happened to this token"; what was paid is always
// asked back to Flow with our signature.

export const LABEL = { basico: 'Básico', avanzado: 'Avanzado', pro: 'Pro' } as const;
const PAID = 2;
const ORDER_SECONDS = 24 * 3600;

export const configured = () => Boolean(config.flowApiKey && config.flowSecretKey);

/** Flow's signature: every parameter, sorted by name, as name+value. */
export function signFlow(params: Record<string, string>, secret: string): string {
  return crypto.createHmac('sha256', secret).update(Object.keys(params).sort().map((k) => k + params[k]).join('')).digest('hex');
}

export class FlowError extends Error {
  constructor(path: string, readonly status: number, readonly reason: string) { super(`Flow ${path} failed (${status}): ${reason}`); }
}

export async function call(method: 'GET' | 'POST', path: string, input: Record<string, string>, timeout = 12_000): Promise<any> {
  const params: Record<string, string> = { ...input, apiKey: config.flowApiKey };
  const query = new URLSearchParams({ ...params, s: signFlow(params, config.flowSecretKey) });
  const res = await fetch(`${config.flowApiUrl}${path}${method === 'GET' ? `?${query}` : ''}`, {
    method, ...(method === 'POST' ? { body: query } : {}), signal: AbortSignal.timeout(timeout),
  });
  const body = await res.json().catch(() => null) as any;
  if (!res.ok || !body) throw new FlowError(path, res.status, String(body?.message ?? '').slice(0, 200));
  return body;
}

export interface Order {
  id: string; business_id: number | null; tier: keyof typeof LABEL; amount: number; months: number; token: string; paid_at: number | null;
  created_at: number; renews_end: number | null; attempt: number | null;
}
export const periodLabel = (months: number) => (months === 12 ? '1 año' : months === 1 ? '1 mes' : `${months} meses`);

/** Asks Flow about one order and starts the plan if it is paid. Safe to repeat. */
async function settle(order: Order): Promise<boolean> {
  if (order.paid_at) return true;
  const st = await call('GET', '/payment/getStatus', { token: order.token });
  await none('UPDATE flow_orders SET checked_at = extract(epoch from now())::bigint WHERE id = $1', [order.id]);
  return applyIfPaid(order, st);
}

/** `st` is Flow's own answer about this order. */
export async function applyIfPaid(order: Order, st: any): Promise<boolean> {
  if (Number(st.status) !== PAID) return false;
  const who = await one<{ name: string }>('SELECT name FROM businesses WHERE id = $1', [order.business_id]);
  const what = `S/${order.amount} de "${who?.name ?? 'negocio eliminado'}" por ${periodLabel(order.months)} del plan ${LABEL[order.tier]}${order.renews_end ? ', renovación automática' : ''} (orden Flow ${st.flowOrder})`;
  try {
    if (st.commerceOrder !== order.id || st.currency !== 'PEN' || Number(st.amount) !== order.amount || !order.business_id) {
      throw new Error('the payment does not match the order');
    }
    await activatePrepaidPlan({
      businessId: order.business_id, tier: order.tier, months: order.months, amount: order.amount,
      operationNumber: `flow:${st.flowOrder}`, provider: 'flow', userId: null, flowOrderId: order.id,
    });
  } catch (err) {
    // The money arrived: a person has to sort this out, today.
    logger.error({ err, order: order.id }, 'flow payment received but the plan did not start');
    await notifyOwner(`⚠️ Llegó un pago de ${what}, pero el plan NO se activó. Actívalo en /admin o devuelve el dinero en Flow.`, `flow-stuck:${order.id}`);
    throw err;
  }
  await notifyOwner(`💰 Pago recibido: ${what}. El plan ya está activo.`, `flow-paid:${order.id}`);
  return true;
}

/** Flow's notice. Unknown tokens never reach Flow, so nobody can make us call it. */
export async function confirmFlowPayment(token: string): Promise<boolean> {
  if (!configured()) throw billingDisabled();
  const order = await one<Order>('SELECT * FROM flow_orders WHERE token = $1', [token]);
  return order ? settle(order) : false;
}

/** Every few minutes: payments whose notice never arrived. */
export async function sweepFlowOrders(): Promise<void> {
  if (!configured()) return;
  const open = await many<Order>(
    `SELECT * FROM flow_orders WHERE paid_at IS NULL AND token IS NOT NULL
        AND created_at BETWEEN extract(epoch from now()) - $1 AND extract(epoch from now()) - 120
      ORDER BY checked_at NULLS FIRST LIMIT 30`, [ORDER_SECONDS + 3600]);
  for (const order of open) await settle(order).catch((err) => logger.warn({ err, order: order.id }, 'flow order check failed'));
}

const noSubscription = () => Object.assign(new Error('Tu plan se paga por adelantado: no hay una suscripción que cancelar.'), { code: 'NO_SUBSCRIPTION' });

export const flowProvider: BillingProvider = {
  isAvailable: configured,

  async createCheckoutUrl(tier, interval) {
    if (!configured()) throw billingDisabled();
    const businessId = currentBusinessId();
    await assertCanPrepay(businessId);
    const owner = await one<{ email: string }>(
      'SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.business_id = $1 ORDER BY m.created_at LIMIT 1', [businessId]);
    if (!owner) throw new Error('the business has no owner email');
    const id = `wabos-${crypto.randomUUID()}`;
    const monthly = (await pricesFor(businessId))[tier];
    if (!monthly) throw badPlan();
    const [months, amount] = interval === 'year' ? [12, yearPrice(monthly)] : [1, monthly];
    await none('INSERT INTO flow_orders (id, business_id, tier, amount, months) VALUES ($1, $2, $3, $4, $5)', [id, businessId, tier, amount, months]);
    const made = await call('POST', '/payment/create', {
      commerceOrder: id, subject: `WABOS ${LABEL[tier]} - ${interval === 'year' ? '12 meses' : '1 mes'}`, currency: 'PEN', amount: String(amount), email: owner.email,
      paymentMethod: '9', timeout: String(ORDER_SECONDS),
      urlConfirmation: `${config.dashboardUrl}/api/webhooks/flow`, urlReturn: `${config.dashboardUrl}/api/billing/flow/return`,
    });
    if (!made.url || !made.token) throw new Error('Flow did not return a payment page');
    await none('UPDATE flow_orders SET token = $2 WHERE id = $1', [id, String(made.token)]);
    return `${made.url}?token=${encodeURIComponent(made.token)}`;
  },

  async syncFromProvider() {
    if (!configured()) throw billingDisabled();
    const orders = await many<Order>(
      `SELECT * FROM flow_orders WHERE business_id = $1 AND token IS NOT NULL AND paid_at IS NULL
        AND created_at > extract(epoch from now()) - $2 ORDER BY created_at DESC LIMIT 5`, [currentBusinessId(), ORDER_SECONDS + 3600]);
    let found = false;
    for (const order of orders) found = (await settle(order)) || found;
    return found;
  },

  async changePlan() { throw noSubscription(); },
  async cancelSubscription() { throw noSubscription(); },
  async resumeSubscription() { throw noSubscription(); },
  async createPortalUrl() { throw noSubscription(); },
  async handleWebhook() { throw billingDisabled(); }, // Flow's notices have their own route
};
