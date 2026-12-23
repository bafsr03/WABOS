import { z } from 'zod';
import { one, many, none, tx } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { logger } from '../logger.js';
import { asCartaOwner, type OptionGroup } from './carta.js';
import { createCharge, emitChargeUpdated, getCharge, getPaymentSettings, paymentDetails, type Charge, type ChargeItem } from './charges.js';

// From the carta to the register: the page registers an order under a code, the
// customer's WhatsApp message brings the code back, and the order becomes a
// charge. From there the existing flow takes over (receipt → sale → stock).
//
// The money never comes from the message, which the customer can edit before
// sending. It comes from the order, which registerOrder() priced against the
// catalog.

const CODE = /^[A-HJKMNP-Z2-9]{6}$/; // no 0/O, 1/I/L
const CODE_IN_MESSAGE = /Pedido #([A-HJKMNP-Z2-9]{6})(?![A-Z0-9])/i;
const KEEP_SECONDS = 2 * 24 * 3600;
/** Unsent orders one store may hold: far above real traffic, a stop for a script. */
const MAX_WAITING = 500;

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

interface OrderData {
  name: string; mode: 'delivery' | 'pickup'; address: string; reference: string;
  currency: string; subtotal: number;
  /** null = the store confirms it order by order. */
  fee: number | null; items: (ChargeItem & { name: string })[];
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
 */
export async function registerOrder(slug: string, preview: string, input: OrderInput): Promise<boolean> {
  return (await asCartaOwner(slug, preview, async (carta) => {
    const { customer } = input;
    if (!carta.auto_orders) return false;
    if (customer.mode === 'delivery' ? !carta.delivery || !customer.address : !carta.pickup) return false;

    const rows = await many<{ id: number; name: string; price: number; currency: string; options: OptionGroup[] }>(
      `SELECT id, name, price, currency, carta_options AS options FROM products
        WHERE business_id = $1 AND active = 1 AND carta_visible AND NOT (track_stock = 1 AND COALESCE(stock, 0) <= 0)
          AND id = ANY($2::bigint[])`, [currentBusinessId(), input.lines.map((l) => l.productId)]);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    const items: OrderData['items'] = [];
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

    await none('DELETE FROM carta_orders WHERE created_at < extract(epoch from now())::bigint - $1', [KEEP_SECONDS]);
    const waiting = await one<{ n: number }>('SELECT count(*)::int AS n FROM carta_orders WHERE business_id = $1', [currentBusinessId()]);
    if ((waiting?.n ?? 0) >= MAX_WAITING) {
      logger.warn({ businessId: currentBusinessId() }, 'carta: too many unsent orders, new ones are not registered');
      return false;
    }
    const data: OrderData = {
      name: customer.name, mode: customer.mode, currency, subtotal, items, fee: customer.mode === 'pickup' ? 0 : carta.delivery_fee,
      address: customer.mode === 'delivery' ? customer.address : '', reference: customer.mode === 'delivery' ? customer.reference : '',
    };
    await none(
      'INSERT INTO carta_orders (business_id, code, data, message_key) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT DO NOTHING',
      [currentBusinessId(), input.code, JSON.stringify(data), messageKey(input.message)]);
    return true;
  })) ?? false;
}

function paymentRequest(charge: Charge, details: string): string {
  const total = `Total: *${amountText(charge.amount, charge.currency)}*`;
  return details
    ? `${total}\n${details}\n\nCuando pagues, envíanos la captura por aquí para confirmar tu pedido.`
    : `${total}\nEn un momento te confirmamos cómo pagar.`;
}

/**
 * If this message is an order from the carta, turns it into a charge and returns
 * the reply. null = not an order we know: let the normal flow answer it.
 */
export async function claimOrder(text: string, contactId: number): Promise<{ charge: Charge; reply: string } | null> {
  const code = CODE_IN_MESSAGE.exec(text)?.[1]?.toUpperCase();
  if (!code) return null;
  // Consuming the row is the lock: the same message handled twice finds nothing.
  const row = await one<{ data: OrderData; message_key: string }>(
    `DELETE FROM carta_orders WHERE business_id = $1 AND code = $2
        AND created_at >= extract(epoch from now())::bigint - $3 RETURNING data, message_key`, [currentBusinessId(), code, KEEP_SECONDS]);
  if (!row) return null;
  // Sent twice from the page: the charge already exists.
  if (await one('SELECT 1 FROM charges WHERE business_id = $1 AND order_code = $2', [currentBusinessId(), code])) return null;

  const o = row.data;
  const fee = o.fee;
  const edited = messageKey(text) !== row.message_key;
  const needsConfirm = edited ? 'edited' as const : fee === null ? 'delivery' as const : null;
  const items: ChargeItem[] = [...o.items];
  if (fee) items.push({ productId: null, name: 'Delivery', qty: 1, unitPrice: fee });

  const summary = o.items.map((i) => `${i.qty} x ${i.name}`).join(', ');
  const charge = await createCharge({
    contactId, amount: round(o.subtotal + (fee ?? 0)), currency: o.currency, items, createdBy: 'carta',
    concept: `Pedido #${code}: ${summary}`.slice(0, 240),
    order: { code, mode: o.mode, address: o.address || null, reference: o.reference || null, needsConfirm },
  });
  logger.info({ chargeId: charge.id, needsConfirm }, 'carta order became a charge');

  const hello = `¡Gracias, ${o.name.split(/\s+/)[0]}! Recibimos tu pedido *#${code}* ✅`;
  if (needsConfirm) {
    const what = edited ? 'Lo revisamos' : 'Calculamos el costo del delivery';
    return { charge, reply: `${hello}\n\n${what} y te confirmamos el total por aquí en un momento.` };
  }
  const feeLine = fee ? `Delivery: ${amountText(fee, o.currency)}\n` : '';
  return { charge, reply: `${hello}\n\n${feeLine}${paymentRequest(charge, paymentDetails(await getPaymentSettings(), '\n'))}` };
}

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
    return true;
  });
  if (!done) return null;
  await emitChargeUpdated(chargeId);
  const charge = (await getCharge(chargeId))!;
  const feeLine = charge.delivery_mode === 'delivery' ? `Delivery: ${fee > 0 ? amountText(fee, charge.currency) : 'gratis'}\n` : '';
  return { charge, reply: `Tu pedido *#${charge.order_code}* está confirmado.\n\n${feeLine}${paymentRequest(charge, paymentDetails(await getPaymentSettings(), '\n'))}` };
}

/** The customer's unpaid carta order from the last day, if there is one. */
export const openOrder = (contactId: number) => one<Charge>(
  `SELECT * FROM charges WHERE business_id = $1 AND contact_id = $2 AND order_code IS NOT NULL AND status IN ('pending','review')
      AND created_at > extract(epoch from now())::bigint - 86400 ORDER BY id DESC LIMIT 1`, [currentBusinessId(), contactId]);

/** Tells the AI the order is already registered, so it neither charges twice nor quotes a wrong total. */
export async function openOrderPrompt(contactId: number): Promise<string | null> {
  const ch = await openOrder(contactId);
  if (!ch) return null;
  const pay = paymentDetails(await getPaymentSettings(), ' · ');
  return [
    `This customer already placed order #${ch.order_code} from the store's online menu and its charge is ALREADY registered. Do not call create_charge for it.`,
    ch.needs_confirm
      ? 'The store still has to confirm the delivery cost or a change, so the final total is not known yet: do not state a total or ask for payment.'
      : `Total to pay: ${amountText(ch.amount, ch.currency)}. ${pay ? `Payment details: ${pay}. Ask for the payment screenshot if they want to pay.` : 'No Yape/Plin is configured: a person will arrange payment.'}`,
    'If they want to change or cancel the order, use handoff_to_human.',
  ].join(' ');
}
