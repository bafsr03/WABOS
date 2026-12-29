import crypto from 'node:crypto';
import { config } from '../../config.js';
import { one, many, none } from '../../db/index.js';
import { runWithBusiness } from '../../context.js';
import { logger } from '../../logger.js';
import { isEmailEnabled, sendMail } from '../mailer.js';
import { GRACE_DAYS, renewalPrice, MANUAL_TIERS } from '../manual-plans.js';
import { notifyOwner } from '../owner-notices.js';
import { LABEL, FlowError, applyIfPaid, call, configured, flowProvider, type Order } from './flow.js';
import { billingDisabled, type CheckoutTier } from './provider.js';

// Renews a monthly plan by itself with the Yape or card the owner linked on Flow's
// page. We decide when and how much, and businesses.current_period_end stays the
// only calendar. The rule that matters: while we don't know what happened to a
// charge, we never make another one.

const DAY = 86_400;
/** Days after the end date of each try. All inside the grace days, so nothing is cut off meanwhile. */
const TRY_ON_DAY = [0, 2, 4];
const GIVE_UP_WAITING = DAY;
/** Older than this, an unanswered charge is for a person: the owner already has the notice. */
const FORGET_AFTER = 7 * DAY;

const available = () => config.billingProvider === 'flow' && configured() && config.flowAutoRenew;
const seconds = () => Math.floor(Date.now() / 1000);
const date = (s: number) => new Date(s * 1000).toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'long' });
const planPage = () => `${config.dashboardUrl}/settings?tab=plan`;

interface Customer { business_id: number; customer_id: string; auto_renew: boolean; label: string | null; registering_at: number | null; linked_at: number | null }
const customerOf = (businessId: number) => one<Customer>('SELECT * FROM flow_customers WHERE business_id = $1', [businessId]);
const planOf = (businessId: number) => one<{ name: string; tier: CheckoutTier; status: string | null; ends: number }>(
  'SELECT name, plan_tier AS tier, subscription_status AS status, current_period_end AS ends FROM businesses WHERE id = $1', [businessId]);
const ownerEmail = async (businessId: number) => (await one<{ email: string }>(
  'SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.business_id = $1 ORDER BY m.created_at LIMIT 1', [businessId]))?.email;

export async function autoRenewStatus(businessId: number): Promise<{ available: boolean; on: boolean; label: string | null; amount: number | null }> {
  if (!available()) return { available: false, on: false, label: null, amount: null };
  const [customer, plan] = [await customerOf(businessId), await planOf(businessId)];
  const payable = plan?.status === 'manual' && MANUAL_TIERS.includes(plan.tier);
  return { available: true, on: !!customer?.auto_renew, label: customer?.label ?? null, amount: payable ? await renewalPrice(businessId, plan.tier) : null };
}

/** Flow's page to link a Yape or a card. Nothing is charged there. */
export async function startAutoRenew(businessId: number): Promise<string> {
  if (!available()) throw billingDisabled();
  const plan = await planOf(businessId);
  if (plan?.status !== 'manual') throw Object.assign(new Error('Primero paga tu plan. Después puedes hacer que se renueve solo.'), { code: 'NO_SUBSCRIPTION' });
  let customerId = (await customerOf(businessId))?.customer_id;
  if (!customerId) {
    const email = await ownerEmail(businessId);
    if (!email) throw new Error('the business has no owner email');
    // A new id each time: if saving fails below, trying again is not refused as a repeat.
    const made = await call('POST', '/customer/create', { name: plan.name || 'Negocio', email, externalId: `wabos-${businessId}-${crypto.randomUUID().slice(0, 8)}` });
    if (!made.customerId) throw new Error('Flow did not return a customer');
    const saved = await one<{ customer_id: string }>(
      `INSERT INTO flow_customers (business_id, customer_id) VALUES ($1, $2)
       ON CONFLICT (business_id) DO UPDATE SET customer_id = flow_customers.customer_id RETURNING customer_id`, [businessId, String(made.customerId)]);
    customerId = saved!.customer_id;
  }
  const page = await call('POST', '/customer/register', { customerId, url_return: `${config.dashboardUrl}/api/billing/flow/linked` });
  if (!page.url || !page.token) throw new Error('Flow did not return a page to link');
  await none(
    `UPDATE flow_customers SET register_token = $2, registering_at = $3, linked_at = CASE WHEN auto_renew THEN linked_at END WHERE business_id = $1`,
    [businessId, String(page.token), seconds()]);
  return `${page.url}?token=${encodeURIComponent(page.token)}`;
}

/** Back from that page. The token proves nothing: Flow says whether it was linked, and for whom. */
export async function finishAutoRenew(token: string): Promise<boolean> {
  const customer = await one<Customer>('SELECT * FROM flow_customers WHERE register_token = $1', [token]);
  if (!customer || !available()) return false;
  if (customer.linked_at && customer.linked_at >= (customer.registering_at ?? 0)) return customer.auto_renew; // the page was loaded twice
  const st = await call('GET', '/customer/getRegisterStatus', { token });
  if (String(st.status) !== '1' || st.customerId !== customer.customer_id) return false;
  const plan = await planOf(customer.business_id);
  if (plan?.status !== 'manual') return false;
  const label = [st.creditCardType, st.last4CardDigits && `terminada en ${st.last4CardDigits}`].filter(Boolean).join(' ').slice(0, 60) || null;
  // Turning it off clears the token, so an old page can't turn it on again.
  const done = await one(
    `UPDATE flow_customers SET auto_renew = true, linked_at = $2, label = $3, tier = $4, amount = $5 WHERE register_token = $1 RETURNING business_id`,
    [token, seconds(), label, plan.tier, await renewalPrice(customer.business_id, plan.tier)]);
  return !!done;
}

/** Off at once: our own switch decides. Then Flow is asked to forget the Yape or card. */
export async function stopAutoRenew(businessId: number): Promise<void> {
  await none('UPDATE flow_customers SET auto_renew = false, register_token = NULL WHERE business_id = $1', [businessId]);
  const customer = await customerOf(businessId);
  if (customer?.linked_at) await unlink(customer);
}

async function unlink(customer: Customer): Promise<void> {
  try {
    await call('POST', '/customer/unRegister', { customerId: customer.customer_id });
  } catch (err) {
    logger.warn({ err, businessId: customer.business_id }, 'flow unlink failed');
    await notifyOwner(`Flow no pudo desvincular el Yape o tarjeta del cliente ${customer.customer_id}. WABOS ya no le cobra. Bórralo a mano en Flow > Suscripciones > Clientes.`, `flow-unlink:${customer.customer_id}`);
  }
  await none('UPDATE flow_customers SET linked_at = NULL, label = NULL WHERE business_id = $1 AND NOT auto_renew', [customer.business_id]);
}

async function mail(businessId: number, subject: string, text: string): Promise<void> {
  const to = await ownerEmail(businessId);
  if (to && isEmailEnabled()) await sendMail({ to, subject, text: `Hola:\n\n${text}\n\nWABOS` }).catch((err) => logger.warn({ err, businessId }, 'renewal email failed'));
}

/** Flow's answer about a charge, or null when Flow has never heard of it. */
async function lookUp(order: Order): Promise<any | null> {
  try {
    return await call('GET', '/payment/getStatusByCommerceId', { commerceId: order.id });
  } catch (err) {
    if (err instanceof FlowError && err.status < 500 && !/credential|signature/i.test(err.reason)) return null;
    throw err;
  }
}

/** Asks Flow what happened to a charge. `refused` is Flow's own answer when it said no. */
async function resolve(order: Order, refused?: string): Promise<void> {
  const waitedEnough = !!refused || seconds() - order.created_at > GIVE_UP_WAITING;
  const st = await lookUp(order);
  if (!st) {
    if (waitedEnough) await failed(order, refused ?? 'Flow no registró el cobro');
  } else if (await applyIfPaid(order, st)) {
    const plan = (await planOf(order.business_id!))!;
    await mail(order.business_id!, 'Renovamos tu plan de WABOS',
      `Se cobraron S/${order.amount} por un mes más del plan ${LABEL[order.tier]} de "${plan.name}". Está pagado hasta el ${date(plan.ends)}.\n\nPara desactivar la renovación automática: ${planPage()}`);
  } else if (waitedEnough || [3, 4].includes(Number(st.status))) {
    await failed(order, refused ?? `estado ${st.status} en Flow`);
  }
}

async function failed(order: Order, reason: string): Promise<void> {
  const mine = await one('UPDATE flow_orders SET failed_at = $2 WHERE id = $1 AND failed_at IS NULL AND paid_at IS NULL RETURNING id', [order.id, seconds()]);
  if (!mine || !order.business_id) return;
  const next = TRY_ON_DAY[order.attempt!];
  const plan = (await planOf(order.business_id))!;
  const last = date(order.renews_end! + GRACE_DAYS * DAY);
  await notifyOwner(`No se pudo renovar solo el plan ${order.tier} de "${plan.name}" (S/${order.amount}, intento ${order.attempt} de ${TRY_ON_DAY.length}): ${reason}.`, `flow-auto:${order.id}`);
  await mail(order.business_id, 'No pudimos renovar tu plan de WABOS',
    `No pudimos cobrar los S/${order.amount} de tu plan ${LABEL[order.tier]} con el Yape o la tarjeta que vinculaste.\n\n` +
    (next === undefined ? '' : `Lo intentaremos otra vez el ${date(order.renews_end! + next * DAY)}. `) +
    `También puedes pagar ahora aquí: ${planPage()}\n\nTu plan sigue activo hasta el ${last}. Si no se paga, tu cuenta pasa al plan gratis. No se borra nada.`);
}

async function renew(b: { id: number; tier: CheckoutTier; ends: number; customer_id: string }): Promise<void> {
  const tries = await many<Order>('SELECT * FROM flow_orders WHERE business_id = $1 AND renews_end = $2 ORDER BY attempt', [b.id, b.ends]);
  const day = TRY_ON_DAY[tries.length];
  if (day === undefined || seconds() < b.ends + day * DAY) return;
  // Someone may have paid by QR a minute ago, or an earlier try may have gone through late.
  if (await runWithBusiness(b.id, () => flowProvider.syncFromProvider())) return;
  for (const t of tries) {
    const st = await lookUp(t);
    if (st && await applyIfPaid(t, st)) return;
  }
  // One statement: still wanted, still due, nothing else in the air, and not tried by anybody else.
  const order = await one<Order>(
    `INSERT INTO flow_orders (id, business_id, tier, amount, months, renews_end, attempt)
     SELECT $1, b.id, b.plan_tier, $4, 1, b.current_period_end, $5 FROM businesses b JOIN flow_customers f ON f.business_id = b.id
      WHERE b.id = $2 AND b.current_period_end = $3 AND b.plan_tier = $6 AND b.subscription_status = 'manual' AND f.auto_renew AND f.linked_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM flow_orders o WHERE o.business_id = b.id AND o.renews_end IS NOT NULL AND o.paid_at IS NULL AND o.failed_at IS NULL AND o.created_at > $7)
     ON CONFLICT DO NOTHING RETURNING *`,
    [`wabos-auto-${crypto.randomUUID()}`, b.id, b.ends, await renewalPrice(b.id, b.tier), tries.length + 1, b.tier, seconds() - FORGET_AFTER]);
  if (!order) return;
  let refused: string | undefined;
  try {
    await call('POST', '/customer/charge', {
      customerId: b.customer_id, commerceOrder: order.id, subject: `WABOS ${LABEL[order.tier]} - 1 mes`, currency: 'PEN', amount: String(order.amount),
    }, 30_000);
  } catch (err) {
    // A refusal is an answer. A timeout or a 5xx is not: the money may have moved.
    if (err instanceof FlowError && err.status < 500) refused = err.reason || `error ${err.status}`;
    logger.warn({ err, order: order.id }, 'automatic charge did not go through');
  }
  await resolve(order, refused);
}

/** Every few minutes. */
export async function sweepAutoRenewals(): Promise<void> {
  if (!configured()) return;
  const pending = await many<Order>('SELECT * FROM flow_orders WHERE renews_end IS NOT NULL AND paid_at IS NULL AND failed_at IS NULL AND created_at > $1 ORDER BY created_at LIMIT 50', [seconds() - FORGET_AFTER]);
  for (const o of pending) await resolve(o).catch((err) => logger.warn({ err, order: o.id }, 'automatic charge check failed'));

  // The plan ended or is no longer paid month by month: forget the linked Yape or card.
  const leftover = await many<Customer>(
    `SELECT f.* FROM flow_customers f JOIN businesses b ON b.id = f.business_id
      WHERE (f.auto_renew AND b.subscription_status IS DISTINCT FROM 'manual') OR (NOT f.auto_renew AND f.linked_at IS NOT NULL) LIMIT 50`);
  for (const f of leftover) await stopAutoRenew(f.business_id);

  if (!available()) return;
  const due = await many<{ id: number; tier: CheckoutTier; ends: number; customer_id: string }>(
    `SELECT b.id, b.plan_tier AS tier, b.current_period_end AS ends, f.customer_id FROM businesses b JOIN flow_customers f ON f.business_id = b.id
      WHERE f.auto_renew AND f.linked_at IS NOT NULL AND b.subscription_status = 'manual' AND b.plan_tier = ANY($3)
        AND b.current_period_end <= $1 AND b.current_period_end > $2 LIMIT 200`, [seconds(), seconds() - GRACE_DAYS * DAY, [...MANUAL_TIERS]]);
  for (const b of due) await renew(b).catch((err) => logger.error({ err, businessId: b.id }, 'automatic renewal failed'));
}
