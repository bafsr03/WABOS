import { z } from 'zod';
import { one, many, none, tx, getSetting } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { bus } from '../events.js';
import { logger } from '../logger.js';
import { recordEvent } from './analytics.js';
import { asCartaOwner, waPhone, type OptionGroup } from './carta.js';
import { createCharge, emitChargeUpdated, getCharge, getPaymentSettings, paymentDetails, type Charge, type ChargeItem } from './charges.js';
import { createSale, createSaleFromCharge } from './sales.js';

// Pedidos: from the carta to the register. The page registers every order under
// a code. What happens next depends on the shop's WhatsApp:
//
//   - Linked: the customer's message brings the code back and the order becomes a
//     charge. The existing flow takes over (receipt → sale → stock).
//   - Not linked: the message lands on the shop's own phone, which we can't see.
//     The order is on the Pedidos screen and a person accepts and charges it.
//
// The money never comes from the message, which the customer can edit before
// sending. It comes from the order, which registerOrder() priced against the
// catalog.

const CODE = /^[A-HJKMNP-Z2-9]{6}$/; // no 0/O, 1/I/L
const CODE_IN_MESSAGE = /Pedido #([A-HJKMNP-Z2-9]{6})(?![A-Z0-9])/i;
const DAY = 24 * 3600;
/** How long a message may take to claim its order, and how long one never sent is kept. */
const KEEP_SECONDS = 2 * DAY;
/** New orders one store may hold: far above real traffic, a stop for a script. */
const MAX_WAITING = 500;

export class OrderError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const round = (n: number) => Math.round(n * 100) / 100;
const cur = (currency: string) => (currency === 'PEN' ? 'S/' : currency);
const amountText = (n: number, currency: string) => `${cur(currency)} ${n.toFixed(2)}`;

/** Letters and digits only: WhatsApp and phones alter spaces, bold marks and dashes. */
const messageKey = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export const orderInput = z.object({
  code: z.string().regex(CODE),
  // The text the customer should be sending, written by apps/web on the server
  // from the current catalog: a changed price or an edited message won't match.
  message: z.string().min(1).max(12_000),
  // The order this customer registered before changing their mind.
  replaces: z.string().regex(CODE).nullish(),
  customer: z.object({
    name: z.string().trim().min(1).max(80),
    mode: z.enum(['delivery', 'pickup']),
    address: z.string().trim().max(200).default(''),
    reference: z.string().trim().max(200).default(''),
  }),
  lines: z.array(z.object({
    productId: z.number().int().positive(),
    qty: z.number().int().min(1).max(99),
    picks: z.array(z.array(z.string().max(60)).max(40)).max(12),
    note: z.string().trim().max(300).default(''),
  })).min(1).max(60),
});
export type OrderInput = z.infer<typeof orderInput>;

type OrderItem = ChargeItem & { name: string };
export interface OrderRow {
  id: number; code: string; status: 'new' | 'accepted' | 'done' | 'cancelled' | 'expired';
  customer_name: string; mode: 'delivery' | 'pickup'; address: string; reference: string;
  currency: string; subtotal: number;
  /** null = the store still has to say what the delivery costs. */
  fee: number | null; items: OrderItem[]; message_key: string;
  expects_message: boolean; message_at: number | null;
  contact_id: number | null; charge_id: number | null; sale_id: number | null;
  created_at: number; updated_at: number;
}

/** The unit price of a product with its chosen options; null if the choice isn't valid. */
export function priceWithOptions(price: number, options: OptionGroup[], picks: string[][]): number | null {
  if (picks.length > options.length) return null;
  let unit = price;
  for (const [i, g] of options.entries()) {
    const chosen = picks[i] ?? [];
    if (new Set(chosen).size !== chosen.length) return null;
    if ((g.required && chosen.length === 0) || (g.max > 0 && chosen.length > g.max)) return null;
    for (const name of chosen) {
      const choice = g.choices.find((c) => c.name === name);
      if (!choice) return null;
      unit += choice.price;
    }
  }
  return round(unit);
}

/**
 * Called by the public page as WhatsApp opens. false = not registered; the
 * customer's message still goes out and is answered like any other.
 * `isLinked` tells whether the store's WhatsApp is connected right now.
 */
export async function registerOrder(slug: string, preview: string, input: OrderInput, isLinked: () => Promise<boolean>): Promise<boolean> {
  return (await asCartaOwner(slug, preview, async (carta) => {
    const { customer } = input;
    const businessId = currentBusinessId();
    if (customer.mode === 'delivery' ? !carta.delivery || !customer.address : !carta.pickup) return false;

    const rows = await many<{ id: number; name: string; price: number; currency: string; options: OptionGroup[] }>(
      `SELECT id, name, price, currency, carta_options AS options FROM products
        WHERE business_id = $1 AND active = 1 AND carta_visible AND NOT (track_stock = 1 AND COALESCE(stock, 0) <= 0)
          AND id = ANY($2::bigint[])`, [businessId, input.lines.map((l) => l.productId)]);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const items: OrderItem[] = [];
    for (const l of input.lines) {
      const p = byId.get(l.productId);
      const unitPrice = p ? priceWithOptions(Number(p.price), p.options, l.picks) : null;
      if (!p || unitPrice === null) return false;
      const detail = [...l.picks.flat(), ...(l.note ? [`Nota: ${l.note}`] : [])].join(' · ');
      items.push({ productId: l.productId, name: p.name, qty: l.qty, unitPrice, ...(detail ? { detail } : {}) });
    }
    const currency = rows[0].currency;
    const subtotal = round(items.reduce((s, i) => s + i.qty * i.unitPrice!, 0));
    if (subtotal <= 0 || rows.some((r) => r.currency !== currency)) return false;

    // They went back, changed the cart and are sending it again: one order, not two.
    if (input.replaces && input.replaces !== input.code) {
      await none(`DELETE FROM orders WHERE business_id = $1 AND code = $2 AND status = 'new' AND message_at IS NULL
                     AND created_at >= extract(epoch from now())::bigint - $3`, [businessId, input.replaces, KEEP_SECONDS]);
    }
    const waiting = await one<{ n: number }>(`SELECT count(*)::int AS n FROM orders WHERE business_id = $1 AND status = 'new'`, [businessId]);
    if ((waiting?.n ?? 0) >= MAX_WAITING) {
      logger.warn({ businessId }, 'carta: too many new orders, this one is not registered');
      return false;
    }
    // The message reaches us only if it goes to the number that is linked here.
    const linkedPhone = waPhone(await getSetting('account_phone', ''));
    const expectsMessage = linkedPhone !== '' && waPhone(carta.phone || linkedPhone) === linkedPhone && await isLinked().catch(() => false);
    const delivery = customer.mode === 'delivery';
    const row = await one<OrderRow>(
      `INSERT INTO orders (business_id, code, customer_name, mode, address, reference, currency, subtotal, fee, items, message_key, expects_message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12) ON CONFLICT DO NOTHING RETURNING *`,
      [businessId, input.code, customer.name, customer.mode, delivery ? customer.address : '', delivery ? customer.reference : '',
        currency, subtotal, delivery ? carta.delivery_fee : 0, JSON.stringify(items), messageKey(input.message), expectsMessage]);
    // Linked: nobody is told until the customer really sends the message.
    if (row) emitOrder(row, !expectsMessage);
    return true;
  })) ?? false;
}

/** `arrived` = it needs a person now: the dashboard rings and the phone gets a push. */
function emitOrder(o: OrderRow, arrived = false, conversationId?: number): void {
  bus.emitEvent({
    type: 'order.updated', arrived,
    order: {
      id: Number(o.id), code: o.code, status: o.status, name: o.customer_name, mode: o.mode, conversationId: conversationId ?? null,
      total: o.fee === null ? null : amountText(round(o.subtotal + o.fee), o.currency),
      summary: summaryOf(o.items).slice(0, 160),
    },
  });
}

const summaryOf = (items: OrderItem[]) => items.map((i) => `${i.qty} x ${i.name}`).join(', ');

function paymentRequest(charge: Pick<Charge, 'amount' | 'currency'>, details: string): string {
  const total = `Total: *${amountText(charge.amount, charge.currency)}*`;
  return details
    ? `${total}\n${details}\n\nCuando pagues, envíanos la captura por aquí para confirmar tu pedido.`
    : `${total}\nEn un momento te confirmamos cómo pagar.`;
}

/** The order as a charge: what the receipt verifier and the reminders work with. */
async function chargeFor(o: OrderRow, contactId: number, needsConfirm: Charge['needs_confirm']): Promise<Charge> {
  const items: ChargeItem[] = [...o.items];
  if (o.fee) items.push({ productId: null, name: 'Delivery', qty: 1, unitPrice: o.fee });
  const charge = await createCharge({
    contactId, amount: round(o.subtotal + (o.fee ?? 0)), currency: o.currency, items, createdBy: 'carta',
    concept: `Pedido #${o.code}: ${summaryOf(o.items)}`.slice(0, 240),
    order: { code: o.code, mode: o.mode, address: o.address || null, reference: o.reference || null, needsConfirm },
  });
  await none('UPDATE orders SET charge_id = $3 WHERE id = $1 AND business_id = $2', [o.id, currentBusinessId(), charge.id]);
  return charge;
}

/**
 * If this message is an order from the carta, turns it into a charge and returns
 * the reply. null = not an order we answer: let the normal flow handle it.
 */
export async function claimOrder(text: string, contactId: number, conversationId?: number): Promise<{ charge: Charge; reply: string } | null> {
  const code = CODE_IN_MESSAGE.exec(text)?.[1]?.toUpperCase();
  if (!code) return null;
  // message_at is the lock: the same message handled twice finds nothing.
  const o = await one<OrderRow>(
    `UPDATE orders SET message_at = extract(epoch from now())::bigint, contact_id = $3, updated_at = extract(epoch from now())::bigint
      WHERE business_id = $1 AND code = $2 AND message_at IS NULL AND status IN ('new', 'accepted')
        AND created_at >= extract(epoch from now())::bigint - $4 RETURNING *`, [currentBusinessId(), code, contactId, KEEP_SECONDS]);
  if (!o) return null;
  // Without a link to wait for, the owner was already told when it was made.
  const isNews = o.expects_message && o.status === 'new';
  const carta = await one<{ auto_orders: boolean }>('SELECT auto_orders FROM cartas WHERE business_id = $1', [currentBusinessId()]);
  // Accepted by hand already, or a store that answers its orders itself.
  if (o.status !== 'new' || !carta?.auto_orders) {
    // Its payment capture will come through this chat: it needs a charge to be checked against.
    if (o.status === 'accepted' && !o.charge_id && !o.sale_id) await chargeFor(o, contactId, null);
    emitOrder(o, isNews, conversationId);
    return null;
  }

  const edited = messageKey(text) !== o.message_key;
  const needsConfirm = edited ? 'edited' as const : o.fee === null ? 'delivery' as const : null;
  const charge = await chargeFor(o, contactId, needsConfirm);
  logger.info({ chargeId: charge.id, needsConfirm }, 'carta order became a charge');
  emitOrder(o, isNews, conversationId);

  const hello = `¡Gracias, ${firstName(o)}! Recibimos tu pedido *#${code}* ✅`;
  if (needsConfirm) {
    const what = edited ? 'Lo revisamos' : 'Calculamos el costo del delivery';
    return { charge, reply: `${hello}\n\n${what} y te confirmamos el total por aquí en un momento.` };
  }
  const feeLine = o.fee ? `Delivery: ${amountText(o.fee, o.currency)}\n` : '';
  return { charge, reply: `${hello}\n\n${feeLine}${paymentRequest(charge, paymentDetails(await getPaymentSettings(), '\n'))}` };
}

const firstName = (o: OrderRow) => o.customer_name.split(/\s+/)[0];

/** The owner settles a waiting order: adds the delivery cost and gets the message to send. */
export async function confirmOrder(chargeId: number, deliveryFee: number): Promise<{ charge: Charge; reply: string } | null> {
  const fee = round(deliveryFee);
  const done = await tx(async (c) => {
    const ch = (await c.query<Charge>(
      `SELECT * FROM charges WHERE id = $1 AND business_id = $2 AND needs_confirm IS NOT NULL AND status IN ('pending','review') FOR UPDATE`,
      [chargeId, currentBusinessId()])).rows[0];
    if (!ch) return false;
    // An edited order may already carry the store's fixed fee; this one replaces it.
    const lines = (ch.items ?? []).filter((i) => i.productId !== null);
    const had = (ch.items ?? []).filter((i) => i.productId === null).reduce((s, i) => s + i.qty * (i.unitPrice ?? 0), 0);
    if (fee > 0) lines.push({ productId: null, name: 'Delivery', qty: 1, unitPrice: fee });
    await c.query('UPDATE charges SET amount = $2, items = $3::jsonb, needs_confirm = NULL WHERE id = $1',
      [chargeId, round(ch.amount - had + fee), JSON.stringify(lines)]);
    // Settling the total from Cobros is accepting the order.
    await c.query(`UPDATE orders SET fee = $2, status = 'accepted', updated_at = extract(epoch from now())::bigint
                    WHERE charge_id = $1 AND status = 'new'`, [chargeId, fee]);
    return true;
  });
  if (!done) return null;
  await emitChargeUpdated(chargeId);
  const charge = (await getCharge(chargeId))!;
  const order = await one<OrderRow>('SELECT * FROM orders WHERE charge_id = $1 AND business_id = $2', [chargeId, currentBusinessId()]);
  if (order) emitOrder(order);
  const text = { code: charge.order_code!, mode: charge.delivery_mode!, subtotal: charge.amount - fee, fee, currency: charge.currency };
  return { charge, reply: confirmedText(text, paymentDetails(await getPaymentSettings(), '\n')) };
}

/** For an order whose delivery cost is settled. */
function confirmedText(o: Pick<OrderRow, 'code' | 'mode' | 'subtotal' | 'fee' | 'currency'>, details: string): string {
  const fee = o.fee ?? 0;
  const feeLine = o.mode === 'delivery' ? `Delivery: ${fee > 0 ? amountText(fee, o.currency) : 'gratis'}\n` : '';
  return `Tu pedido *#${o.code}* está confirmado.\n\n${feeLine}${paymentRequest({ amount: round(o.subtotal + fee), currency: o.currency }, details)}`;
}

// ---------------------------------------------------------------------------
// The Pedidos screen

const VIEW = `
  SELECT o.id, o.code, o.status, o.customer_name, o.mode, o.address, o.reference, o.currency, o.subtotal, o.fee, o.items,
         o.created_at, o.updated_at, o.contact_id, o.charge_id, o.sale_id,
         (o.expects_message AND o.message_at IS NULL AND o.status = 'new') AS unsent,
         (o.message_at IS NOT NULL) AS message_arrived,
         ct.phone AS contact_phone, ch.needs_confirm, (ch.status = 'review') AS receipt_in_review,
         (s.id IS NOT NULL) AS paid, s.payment_method
    FROM orders o
    LEFT JOIN contacts ct ON ct.id = o.contact_id
    LEFT JOIN charges ch ON ch.id = o.charge_id
    LEFT JOIN sales s ON s.id = o.sale_id AND s.status = 'completed'
   WHERE o.business_id = $1`;

const CLOSED_SHOWN = 100;
export async function listOrders(view: 'open' | 'closed') {
  const rows = await many<OrderRow & { paid: boolean }>(
    view === 'open'
      ? `${VIEW} AND o.status IN ('new', 'accepted') ORDER BY o.created_at DESC`
      : `${VIEW} AND o.status IN ('done', 'cancelled', 'expired') ORDER BY o.updated_at DESC LIMIT ${CLOSED_SHOWN}`,
    [currentBusinessId()]);
  const details = paymentDetails(await getPaymentSettings(), '\n');
  // The message with the total, ready to send (again) from the store's own phone.
  return rows.map((o) => ({ ...o, reply: o.status === 'accepted' && !o.paid ? confirmedText(o, details) : null }));
}

/** Orders waiting for a person: the number on the menu. */
export const countNewOrders = async () => (await one<{ n: number }>(
  `SELECT count(*)::int AS n FROM orders WHERE business_id = $1 AND status = 'new' AND NOT (expects_message AND message_at IS NULL)`,
  [currentBusinessId()]))!.n;

async function ownOrder(id: number): Promise<OrderRow> {
  const o = await one<OrderRow>('SELECT * FROM orders WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  if (!o) throw new OrderError(404, 'NOT_FOUND', 'Pedido no encontrado');
  return o;
}
const isPaid = async (o: Pick<OrderRow, 'sale_id'>) =>
  o.sale_id !== null && !!(await one(`SELECT 1 FROM sales WHERE id = $1 AND status = 'completed'`, [o.sale_id]));
const closed = () => new OrderError(409, 'CLOSED', 'Este pedido ya está cerrado.');

/**
 * The store takes the order. Returns the message that tells the customer their
 * total, or null when WABOS already told them. `contactId` = we can send it.
 */
export async function acceptOrder(id: number, deliveryFee?: number): Promise<{ reply: string | null; contactId: number | null }> {
  const o = await ownOrder(id);
  if (o.status !== 'new') throw o.status === 'accepted' ? new OrderError(409, 'ACCEPTED', 'Ya habías aceptado este pedido.') : closed();
  const charge = o.charge_id ? await getCharge(o.charge_id) : undefined;

  if (charge && !charge.needs_confirm) {
    // The customer has the total since their message arrived: it can't change now.
    await setStatus(o.id, ['new'], 'accepted');
    return { reply: null, contactId: o.contact_id };
  }
  const fee = o.mode === 'pickup' ? 0 : deliveryFee ?? o.fee;
  if (fee === null) throw new OrderError(400, 'FEE_REQUIRED', 'Escribe cuánto cuesta el delivery. Pon 0 si es gratis.');
  if (charge) {
    const done = await confirmOrder(charge.id, fee);
    if (!done) throw closed();
    return { reply: done.reply, contactId: o.contact_id };
  }
  const row = await one<OrderRow>(
    `UPDATE orders SET fee = $3, status = 'accepted', updated_at = extract(epoch from now())::bigint
      WHERE id = $1 AND business_id = $2 AND status = 'new' RETURNING *`, [id, currentBusinessId(), round(fee)]);
  if (!row) throw new OrderError(409, 'ACCEPTED', 'Ya habías aceptado este pedido.');
  // With a chat behind it, the payment capture can be checked against a charge.
  if (row.contact_id) await chargeFor(row, row.contact_id, null);
  emitOrder(row);
  return { reply: confirmedText(row, paymentDetails(await getPaymentSettings(), '\n')), contactId: row.contact_id };
}

async function setStatus(id: number, from: OrderRow['status'][], to: OrderRow['status']): Promise<void> {
  const row = await one<OrderRow>(
    `UPDATE orders SET status = $4, updated_at = extract(epoch from now())::bigint
      WHERE id = $1 AND business_id = $2 AND status = ANY($3::text[]) RETURNING *`, [id, currentBusinessId(), from, to]);
  if (!row) throw closed();
  emitOrder(row);
}

/** The store got its money: the order becomes a sale, with its stock. `done` = it was handed over too. */
export async function payOrder(id: number, method: string, done: boolean): Promise<void> {
  const businessId = currentBusinessId();
  const o = await ownOrder(id);
  if (o.status !== 'accepted') throw o.status === 'new' ? new OrderError(409, 'NOT_ACCEPTED', 'Primero acepta el pedido.') : closed();
  if (await isPaid(o)) throw new OrderError(409, 'PAID', 'Este pedido ya está cobrado.');

  const charge = o.charge_id ? await getCharge(o.charge_id) : undefined;
  const hadSale = charge && await one('SELECT 1 FROM sales WHERE charge_id = $1', [charge.id]);
  if (charge && charge.status !== 'cancelled' && !hadSale) {
    await createSaleFromCharge(charge.id, method); // one sale per charge, whoever asks first
    if (!(await isPaid(await ownOrder(id)))) throw new Error(`order ${id}: its charge did not become a sale`);
    await none(`UPDATE charges SET status = 'paid', paid_at = extract(epoch from now())::bigint
                 WHERE id = $1 AND business_id = $2 AND status <> 'paid'`, [charge.id, businessId]);
    recordEvent('charge.paid', { contactId: charge.contact_id, amount: charge.amount, meta: { method: 'manual' } });
    await emitChargeUpdated(charge.id);
  } else {
    const products = await many<{ id: number; cost: number | null }>(
      'SELECT id, cost FROM products WHERE business_id = $1 AND id = ANY($2::bigint[])', [businessId, o.items.map((i) => i.productId)]);
    const cost = new Map(products.map((p) => [Number(p.id), p.cost]));
    await createSale({
      // A product deleted since then still was sold: it stays as a line with its name.
      items: [
        ...o.items.map((i) => ({ productId: cost.has(Number(i.productId)) ? i.productId : null, name: i.name, qty: i.qty, unitPrice: i.unitPrice!, unitCost: cost.get(Number(i.productId)) ?? null })),
        ...(o.fee ? [{ productId: null, name: 'Delivery', qty: 1, unitPrice: o.fee }] : []),
      ],
      paymentMethod: method, contactId: o.contact_id, channel: 'whatsapp', currency: o.currency, note: `Pedido #${o.code} · ${o.customer_name}`,
    }, async (c, saleId) => {
      // Inside the sale's transaction: a second tap waits here, finds the first
      // sale and takes its own back, stock included.
      const now = (await c.query<OrderRow>('SELECT * FROM orders WHERE id = $1 AND business_id = $2 FOR UPDATE', [id, businessId])).rows[0];
      if (now?.status !== 'accepted') throw closed();
      if (now.sale_id && (await c.query(`SELECT 1 FROM sales WHERE id = $1 AND status = 'completed'`, [now.sale_id])).rowCount) {
        throw new OrderError(409, 'PAID', 'Este pedido ya está cobrado.');
      }
      await c.query('UPDATE orders SET sale_id = $2, updated_at = extract(epoch from now())::bigint WHERE id = $1', [id, saleId]);
      await c.query('UPDATE sales SET delivery_address = $2, delivery_reference = $3 WHERE id = $1', [saleId, o.address || null, o.reference || null]);
    });
  }
  if (done) await setStatus(id, ['accepted'], 'done'); else emitOrder(await ownOrder(id));
}

export async function finishOrder(id: number): Promise<void> {
  const o = await ownOrder(id);
  if (!(await isPaid(o))) throw new OrderError(409, 'UNPAID', 'Antes de cerrarlo, registra cómo te pagaron.');
  await setStatus(id, ['new', 'accepted'], 'done');
}

export async function cancelOrder(id: number): Promise<void> {
  const o = await ownOrder(id);
  if (await isPaid(o)) throw new OrderError(409, 'PAID', 'Este pedido ya está cobrado. Primero anula la venta en Punto de venta.');
  await setStatus(id, ['new', 'accepted'], 'cancelled');
  if (!o.charge_id) return;
  const { rowCount } = await tx((c) => c.query(
    `UPDATE charges SET status = 'cancelled' WHERE id = $1 AND business_id = $2 AND status NOT IN ('paid', 'cancelled')`, [o.charge_id, currentBusinessId()]));
  if (rowCount) await emitChargeUpdated(o.charge_id);
}

/** Cancelling the charge in Cobros cancels its order too. */
export async function cancelOrderOfCharge(chargeId: number): Promise<void> {
  const row = await one<OrderRow>(
    `UPDATE orders SET status = 'cancelled', updated_at = extract(epoch from now())::bigint
      WHERE charge_id = $1 AND business_id = $2 AND status IN ('new', 'accepted') RETURNING *`, [chargeId, currentBusinessId()]);
  if (row) emitOrder(row);
}

/** For the customer who asks to be forgotten. The sale, if any, stays in the books. */
export async function deleteOrder(id: number): Promise<void> {
  const o = await ownOrder(id);
  if (o.status === 'new' || o.status === 'accepted') throw new OrderError(409, 'OPEN', 'Primero cierra o cancela el pedido.');
  await none('DELETE FROM orders WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
}

/** Hourly, for every store: closes what nobody closed and forgets names and addresses that led to nothing. */
export async function sweepOrders(now = Math.floor(Date.now() / 1000)): Promise<void> {
  await none(`DELETE FROM orders WHERE status = 'new' AND expects_message AND message_at IS NULL AND created_at < $1`, [now - KEEP_SECONDS]);
  await none(`UPDATE orders o SET status = 'done', updated_at = $1 FROM sales s
               WHERE s.id = o.sale_id AND s.status = 'completed' AND o.status IN ('new', 'accepted') AND o.created_at < $2`, [now, now - 2 * DAY]);
  await none(`UPDATE orders SET status = 'expired', updated_at = $1 WHERE status IN ('new', 'accepted') AND created_at < $2`, [now, now - 7 * DAY]);
  await none(`DELETE FROM orders WHERE status IN ('cancelled', 'expired') AND sale_id IS NULL AND updated_at < $1`, [now - 30 * DAY]);
  // Left from the previous version (see migration 0035).
  await none('DELETE FROM carta_orders WHERE created_at < $1', [now - KEEP_SECONDS]);
}

// ---------------------------------------------------------------------------
// What the AI knows about it

/** The customer's unpaid carta order from the last day, if there is one. */
export const openOrder = (contactId: number) => one<{ order_code: string; currency: string; amount: number | null; needs_confirm: Charge['needs_confirm'] }>(
  `SELECT o.code AS order_code, o.currency, ch.needs_confirm,
          CASE WHEN ch.id IS NOT NULL THEN ch.amount WHEN o.status = 'accepted' THEN o.subtotal + o.fee END AS amount
     FROM orders o LEFT JOIN charges ch ON ch.id = o.charge_id
    WHERE o.business_id = $1 AND o.contact_id = $2 AND o.status IN ('new', 'accepted') AND o.sale_id IS NULL
      AND (ch.id IS NULL OR ch.status IN ('pending', 'review'))
      AND o.created_at > extract(epoch from now())::bigint - 86400 ORDER BY o.id DESC LIMIT 1`, [currentBusinessId(), contactId]);

/** Tells the AI the order is already registered, so it neither charges twice nor quotes a wrong total. */
export async function openOrderPrompt(contactId: number): Promise<string | null> {
  const o = await openOrder(contactId);
  if (!o) return null;
  const pay = paymentDetails(await getPaymentSettings(), ' · ');
  return [
    `This customer already placed order #${o.order_code} from the store's online menu and it is ALREADY registered. Do not call create_charge for it.`,
    o.needs_confirm || o.amount === null
      ? 'The store still has to confirm the order, its delivery cost or a change, so the final total is not known yet: do not state a total or ask for payment.'
      : `Total to pay: ${amountText(o.amount, o.currency)}. ${pay ? `Payment details: ${pay}. Ask for the payment screenshot if they want to pay.` : 'No Yape/Plin is configured: a person will arrange payment.'}`,
    'If they want to change or cancel the order, use handoff_to_human.',
  ].join(' ');
}
