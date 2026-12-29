import { saleLock } from './sunat.js';
import type { PoolClient } from 'pg';
import { one, many, none, tx, getAllSettings } from '../db/index.js';
import { currentBusinessId, runWithBusiness } from '../context.js';
import { recordEvent } from './analytics.js';
import { bus } from '../events.js';
import { adjustStock } from './inventory.js';
import type { ChargeItem } from './charges.js';
import { logger } from '../logger.js';

// The register: records completed sales (POS, WhatsApp, AI) and reads them back
// for the daily close. Money is stored on the tables (not derived from events) so
// analytics/digests are truthful. Stock is decremented inside the same transaction
// as the sale, and restored on void.

export interface PaymentMethod { id: string; label: string; fee_pct: number }

// Sensible Peru-first defaults. fee_pct is a percentage: 3.5 means 3.5%, about what
// card processors charge here. Each shop sets its exact rate in Ajustes.
export const DEFAULT_PAYMENT_METHODS: PaymentMethod[] = [
  { id: 'cash', label: 'Efectivo', fee_pct: 0 },
  { id: 'yape', label: 'Yape', fee_pct: 0 },
  { id: 'plin', label: 'Plin', fee_pct: 0 },
  { id: 'card', label: 'Tarjeta', fee_pct: 3.5 },
];
export const DEFAULT_TIMEZONE = 'America/Lima';

export interface SalesSettings {
  paymentMethods: PaymentMethod[];
  timezone: string;
}

export async function getSalesSettings(): Promise<SalesSettings> {
  const s = await getAllSettings();
  let paymentMethods = DEFAULT_PAYMENT_METHODS;
  const raw = s['sales_payment_methods'];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        paymentMethods = parsed.map((m: any) => ({
          id: String(m.id), label: String(m.label ?? m.id), fee_pct: Number(m.fee_pct) || 0,
        }));
      }
    } catch { /* fall back to defaults on malformed JSON */ }
  }
  return { paymentMethods, timezone: s['business_timezone'] || DEFAULT_TIMEZONE };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function feePctFor(methods: PaymentMethod[], id: string): number {
  return methods.find((m) => m.id === id)?.fee_pct ?? 0;
}

export interface SaleItemInput {
  productId?: number | null;
  name: string;
  qty: number;
  unitPrice: number;
  unitCost?: number | null;
}

export interface CreateSaleInput {
  items: SaleItemInput[];
  paymentMethod: string;
  discount?: number;
  note?: string;
  contactId?: number | null;
  channel?: 'pos' | 'whatsapp' | 'ai';
  createdBy?: string;
  currency?: string;
}

export interface Sale {
  id: number;
  contact_id: number | null;
  channel: string;
  status: string;
  subtotal: number;
  discount: number;
  total: number;
  cost_total: number;
  payment_method: string;
  fee_pct: number;
  fee_amount: number;
  net: number;
  currency: string;
  note: string;
  charge_id: number | null;
  created_by: string;
  sold_at: number;
  created_at: number;
}

/**
 * A sale may only reference this tenant's own contact and products. The ids
 * come straight from the request body; without this a sale could point at
 * another shop's customer, or carry its product ids into our sale_items.
 */
export async function assertOwnRefs(
  businessId: number,
  contactId: number | null | undefined,
  items: { productId?: number | null }[],
): Promise<void> {
  if (contactId != null) {
    const ok = await one('SELECT 1 FROM contacts WHERE id = $1 AND business_id = $2', [contactId, businessId]);
    if (!ok) throw Object.assign(new Error('Cliente no encontrado'), { code: 'BAD_REFERENCE' });
  }
  const ids = [...new Set(items.map((it) => it.productId).filter((v): v is number => v != null))];
  if (ids.length) {
    const found = await one<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM products WHERE business_id = $1 AND id = ANY($2::bigint[])', [businessId, ids]);
    if ((found?.n ?? 0) !== ids.length) throw Object.assign(new Error('Producto no encontrado'), { code: 'BAD_REFERENCE' });
  }
}

// Record a full sale (line items + payment) and decrement stock atomically.
// `link` runs inside the same transaction: if it throws, there is no sale.
export async function createSale(input: CreateSaleInput, link?: (client: PoolClient, saleId: number) => Promise<void>): Promise<Sale> {
  const businessId = currentBusinessId();
  await assertOwnRefs(businessId, input.contactId, input.items);
  const { paymentMethods } = await getSalesSettings();
  const feePct = feePctFor(paymentMethods, input.paymentMethod);
  const discount = round2(input.discount ?? 0);

  const items = input.items.map((it) => ({
    ...it,
    qty: it.qty,
    unitPrice: it.unitPrice,
    unitCost: it.unitCost ?? 0,
    lineTotal: round2(it.qty * it.unitPrice),
  }));
  const subtotal = round2(items.reduce((a, it) => a + it.lineTotal, 0));
  const costTotal = round2(items.reduce((a, it) => a + it.qty * (it.unitCost ?? 0), 0));
  const total = round2(Math.max(0, subtotal - discount));
  const feeAmount = round2(total * feePct / 100);
  const net = round2(total - feeAmount);

  const sale = await tx(async (client) => {
    const row = (await client.query<Sale>(
      `INSERT INTO sales (business_id, contact_id, channel, subtotal, discount, total, cost_total,
         payment_method, fee_pct, fee_amount, net, currency, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        businessId, input.contactId ?? null, input.channel ?? 'pos', subtotal, discount, total, costTotal,
        input.paymentMethod, feePct, feeAmount, net, input.currency ?? 'PEN', input.note ?? '', input.createdBy ?? 'dashboard',
      ],
    )).rows[0];
    await link?.(client, row.id); // first: a refused sale must not touch stock

    for (const it of items) {
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, name, qty, unit_price, unit_cost, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [row.id, it.productId ?? null, it.name, it.qty, it.unitPrice, it.unitCost ?? 0, it.lineTotal],
      );
      // Decrement tracked stock and log the movement in the same transaction.
      // Untracked items and ad-hoc lines are left alone (adjustStock no-ops).
      if (it.productId != null) {
        await adjustStock({
          productId: it.productId,
          qtyDelta: -it.qty,
          kind: 'sale',
          origin: input.channel === 'ai' || input.createdBy === 'ai' ? 'ai' : 'pos',
          unitCost: it.unitCost ?? null,
          refType: 'sale',
          refId: row.id,
          createdBy: input.createdBy ?? 'dashboard',
        }, client);
      }
    }
    return row;
  });

  recordEvent('sale.recorded', {
    contactId: sale.contact_id, amount: sale.total,
    meta: { channel: sale.channel, method: sale.payment_method },
  });
  bus.emitEvent({ type: 'register.updated', reason: 'sale' });
  return sale;
}

// Auto-create a sale when a WhatsApp charge is marked paid, so revenue has a
// single source of truth (POS + WhatsApp). Idempotent: the unique charge_id index
// means a re-verify inserts nothing, and RETURNING tells us whether this call was
// the one that inserted — everything after that gate must only run once, or a
// re-verify would discount stock twice.
export async function createSaleFromCharge(chargeId: number, method: string): Promise<void> {
  const charge = await one<{
    id: number; contact_id: number; amount: number; currency: string; business_id: number;
    items: ChargeItem[] | null; delivery_address: string | null; delivery_reference: string | null;
  }>(
    `SELECT id, contact_id, amount, currency, business_id, items, delivery_address, delivery_reference
       FROM charges WHERE id = $1 AND business_id = $2`,
    [chargeId, currentBusinessId()],
  );
  if (!charge) return;
  const { paymentMethods } = await getSalesSettings();
  // A receipt names its provider (a bank counts as Yape); a person picks one of the shop's methods.
  const paymentMethod = ['plin', 'card'].includes(method) || paymentMethods.some((m) => m.id === method) ? method : 'yape';
  const feePct = feePctFor(paymentMethods, paymentMethod);
  const feeAmount = round2(charge.amount * feePct / 100);
  const inserted = await tx(async (client) => {
    const row = (await client.query<{ id: number }>(
      `INSERT INTO sales (business_id, contact_id, channel, subtotal, total, payment_method, fee_pct, fee_amount, net, currency, charge_id, created_by, delivery_address, delivery_reference)
       VALUES ($1,$2,'whatsapp',$3,$3,$4,$5,$6,$7,$8,$9,'ai',$10,$11)
       ON CONFLICT (charge_id) WHERE charge_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [charge.business_id, charge.contact_id, charge.amount, paymentMethod, feePct, feeAmount, round2(charge.amount - feeAmount), charge.currency, chargeId,
       charge.delivery_address, charge.delivery_reference],
    )).rows[0];
    // Together with the sale: an order that looks unpaid would be charged again.
    // One that expired and was paid after all is a finished order.
    if (row) await client.query(
      `UPDATE orders SET sale_id = $2, status = CASE WHEN status IN ('cancelled', 'expired') THEN 'done' ELSE status END, updated_at = extract(epoch from now())::bigint
        WHERE charge_id = $1 AND business_id = $3`, [chargeId, row.id, charge.business_id]);
    return row;
  }).catch((err) => {
    logger.warn({ err, chargeId }, 'createSaleFromCharge failed');
    return undefined;
  });
  if (!inserted) return; // already recorded, or the insert failed — never touch stock
  if (charge.items?.length) await materializeChargeItems(inserted.id, charge.business_id, charge.items, chargeId);
  bus.emitEvent({ type: 'register.updated', reason: 'sale', businessId: charge.business_id });
}

// Turn the products the AI quoted into real sale lines and stock movements.
//
// Deliberately a SEPARATE transaction from the sale insert: the customer has
// already paid and been told so, so a bad product id or a fractional quantity
// must cost us the line detail, never the sale or the paid charge. Failure here
// leaves exactly what we recorded before this existed — a lineless sale, which
// the dashboard still offers to fix by hand via attachSaleItems.
async function materializeChargeItems(saleId: number, businessId: number, items: ChargeItem[], chargeId: number): Promise<void> {
  try {
    await runWithBusiness(businessId, () => tx(async (client) => {
      const products = (await client.query<{ id: number; name: string; price: number; cost: number | null }>(
        'SELECT id, name, price, cost FROM products WHERE business_id = $1 AND id = ANY($2::bigint[])',
        [businessId, items.map((it) => it.productId).filter((id) => id !== null)],
      )).rows;
      const byId = new Map(products.map((p) => [p.id, p]));

      let costTotal = 0;
      for (const it of items) {
        if (it.productId === null) { // delivery and the like: a line, but no product behind it
          await client.query(
            `INSERT INTO sale_items (sale_id, product_id, name, qty, unit_price, unit_cost, line_total) VALUES ($1, NULL, $2, $3, $4, 0, $5)`,
            [saleId, it.name ?? 'Otro', it.qty, it.unitPrice ?? 0, round2(it.qty * (it.unitPrice ?? 0))],
          );
          continue;
        }
        const product = byId.get(it.productId);
        if (!product) throw new Error(`charge ${chargeId} references unknown product ${it.productId}`);
        const unitPrice = it.unitPrice ?? product.price;
        const unitCost = product.cost ?? 0;
        costTotal += it.qty * unitCost;
        await client.query(
          `INSERT INTO sale_items (sale_id, product_id, name, qty, unit_price, unit_cost, line_total)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [saleId, product.id, product.name, it.qty, unitPrice, unitCost, round2(it.qty * unitPrice)],
        );
        await adjustStock({
          productId: product.id, qtyDelta: -it.qty, kind: 'sale', origin: 'ai',
          unitCost: product.cost ?? null, refType: 'sale', refId: saleId,
          note: 'Venta cobrada por WhatsApp', createdBy: 'ai',
        }, client);
      }
      // The customer paid the charge amount; lines only tell us what it cost us.
      await client.query('UPDATE sales SET cost_total = $1 WHERE id = $2', [round2(costTotal), saleId]);
    }));
  } catch (err) {
    logger.warn({ err, chargeId, saleId }, 'charge items could not be recorded — sale stays lineless');
  }
}

// Void a completed sale and restore any stock it decremented.
export async function voidSale(id: number): Promise<{ ok: boolean; error?: string }> {
  const businessId = currentBusinessId();
  const sale = await one<Sale>('SELECT * FROM sales WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!sale) return { ok: false, error: 'Venta no encontrada' };
  if (sale.status !== 'completed') return { ok: false, error: 'Esta venta ya fue anulada' };
  const locked = await tx(async (client) => {
    // FOR UPDATE: issuing a boleta references the sale, so one of the two waits.
    await client.query('SELECT 1 FROM sales WHERE id = $1 FOR UPDATE', [id]);
    const lock = await saleLock(id, 'void', client);
    if (lock) return lock;
    await client.query(`UPDATE sales SET status = 'void' WHERE id = $1`, [id]);
    const items = (await client.query<{ product_id: number | null; qty: number }>(
      'SELECT product_id, qty FROM sale_items WHERE sale_id = $1', [id],
    )).rows;
    for (const it of items) {
      if (it.product_id != null) {
        await adjustStock({
          productId: it.product_id,
          qtyDelta: it.qty,
          kind: 'void',
          origin: 'dashboard',
          refType: 'sale',
          refId: id,
          note: `Anulación de venta #${id}`,
        }, client);
      }
    }
    return null;
  });
  if (locked) return { ok: false, error: locked };
  bus.emitEvent({ type: 'register.updated', reason: 'void' });
  return { ok: true };
}

// Hard-delete a sale. Only void sales are removable (completed sales stay so the
// daily close stays truthful); stock was already restored when it was voided, and
// sale_items cascade via ON DELETE CASCADE.
export async function deleteSale(id: number): Promise<{ ok: boolean; error?: string }> {
  const businessId = currentBusinessId();
  const sale = await one<Sale>('SELECT * FROM sales WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!sale) return { ok: false, error: 'Venta no encontrada' };
  if (sale.status !== 'void') return { ok: false, error: 'Solo puedes eliminar una venta que ya anulaste' };
  const lock = await saleLock(id, 'delete');
  if (lock) return { ok: false, error: lock };
  await none('DELETE FROM sales WHERE id = $1 AND business_id = $2', [id, businessId]);
  return { ok: true };
}

// A local-day predicate: buckets a timestamp column into the business timezone so
// "today" matches the shopkeeper's day, not UTC. tz is validated against the IANA
// list before it reaches SQL (interpolated, so it must never be user-free text).
export const dayExpr = (col: string, tz: string) =>
  `to_char(to_timestamp(${col}) AT TIME ZONE '${tz.replace(/[^A-Za-z0-9_/+-]/g, '')}', 'YYYY-MM-DD')`;

/** Rows of one local day (`param` holds YYYY-MM-DD), as a range so an index on the column can serve it. */
export const onDay = (col: string, tz: string, param: string) => {
  const at = (day: string) => `extract(epoch from ((${day})::timestamp AT TIME ZONE '${tz.replace(/[^A-Za-z0-9_/+-]/g, '')}'))::bigint`;
  return `(${col} >= ${at(`${param}::date`)} AND ${col} < ${at(`${param}::date + 1`)})`;
};

export async function listSales(day: string, opts: { channel?: 'pos' | 'whatsapp' | 'ai' } = {}): Promise<any[]> {
  const { timezone } = await getSalesSettings();
  const params: any[] = [currentBusinessId(), day];
  if (opts.channel) params.push(opts.channel);
  return many(
    `SELECT s.*, c.name AS contact_name,
            COALESCE(json_agg(json_build_object('name', si.name, 'qty', si.qty, 'unit_price', si.unit_price)
              ORDER BY si.id) FILTER (WHERE si.id IS NOT NULL), '[]') AS items
     FROM sales s
     LEFT JOIN contacts c ON c.id = s.contact_id
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = $1 AND ${onDay('s.sold_at', timezone, '$2')}${opts.channel ? ' AND s.channel = $3' : ''}
     GROUP BY s.id, c.name
     ORDER BY s.sold_at DESC`,
    params,
  );
}

// Attach line items to a sale that has none. WhatsApp/AI charges become lineless
// sales — real revenue, but no products and therefore no stock movement and no
// cost. Rather than guessing what was sold, this lets the shopkeeper say so, and
// only then does the stock come off, tagged as the AI's doing.
export async function attachSaleItems(id: number, items: SaleItemInput[]): Promise<{ ok: boolean; error?: string }> {
  const businessId = currentBusinessId();
  try { await assertOwnRefs(businessId, null, items); } catch (err: any) { return { ok: false, error: err.message }; }
  const sale = await one<Sale>('SELECT * FROM sales WHERE id = $1 AND business_id = $2', [id, businessId]);
  if (!sale) return { ok: false, error: 'Venta no encontrada' };
  if (sale.status !== 'completed') return { ok: false, error: 'Esta venta ya fue anulada' };
  const existing = await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM sale_items WHERE sale_id = $1', [id]);
  if ((existing?.n ?? 0) > 0) return { ok: false, error: 'Esta venta ya tiene productos asignados' };
  if (items.length === 0) return { ok: false, error: 'Indica al menos un producto' };

  const costTotal = round2(items.reduce((a, it) => a + it.qty * (it.unitCost ?? 0), 0));
  await tx(async (client) => {
    for (const it of items) {
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, name, qty, unit_price, unit_cost, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, it.productId ?? null, it.name, it.qty, it.unitPrice, it.unitCost ?? 0, round2(it.qty * it.unitPrice)],
      );
      if (it.productId != null) {
        await adjustStock({
          productId: it.productId, qtyDelta: -it.qty, kind: 'sale', origin: 'ai',
          unitCost: it.unitCost ?? null, refType: 'sale', refId: id,
          note: 'Productos asignados a una venta por WhatsApp', createdBy: 'dashboard',
        }, client);
      }
    }
    // The sale's money doesn't change — only what it cost us to fulfil it.
    await client.query('UPDATE sales SET cost_total = $1 WHERE id = $2', [costTotal, id]);
  });
  bus.emitEvent({ type: 'register.updated', reason: 'sale' });
  return { ok: true };
}

export interface DaySummary {
  day: string;
  count: number;
  gross: number;      // sum of totals (completed)
  net: number;        // gross - fees
  fees: number;
  cost: number;       // COGS
  margin: number;     // net - cost
  byMethod: { method: string; total: number; net: number; count: number }[];
  byChannel: { channel: string; total: number; net: number; count: number }[];
  linelessCount: number; // sales with no products attached (WhatsApp/AI charges)
  uncostedCount: number; // sales missing some product's cost: `margin` reads too high by it
}

export async function getDaySummary(day: string, opts: { channel?: 'pos' | 'whatsapp' | 'ai' } = {}): Promise<DaySummary> {
  const biz = currentBusinessId();
  const { timezone } = await getSalesSettings();
  const base = `s.business_id = $1 AND s.status = 'completed' AND ${onDay('s.sold_at', timezone, '$2')}`;
  const where = base + (opts.channel ? ' AND s.channel = $3' : '');
  const params: any[] = opts.channel ? [biz, day, opts.channel] : [biz, day];
  const totals = await one<{ count: number; gross: number; net: number; fees: number; cost: number }>(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(total),0)::float8 AS gross,
            COALESCE(SUM(net),0)::float8 AS net, COALESCE(SUM(fee_amount),0)::float8 AS fees,
            COALESCE(SUM(cost_total),0)::float8 AS cost
     FROM sales s WHERE ${where}`,
    params,
  );
  const byMethod = await many<{ method: string; total: number; net: number; count: number }>(
    `SELECT payment_method AS method, COALESCE(SUM(total),0)::float8 AS total,
            COALESCE(SUM(net),0)::float8 AS net, COUNT(*)::int AS count
     FROM sales s WHERE ${where} GROUP BY payment_method ORDER BY total DESC`,
    params,
  );
  // Unfiltered on purpose: this is the split itself, so it shows every origin.
  const byChannel = await many<{ channel: string; total: number; net: number; count: number }>(
    `SELECT channel, COALESCE(SUM(total),0)::float8 AS total,
            COALESCE(SUM(net),0)::float8 AS net, COUNT(*)::int AS count
     FROM sales s WHERE ${base} GROUP BY channel ORDER BY total DESC`,
    [biz, day],
  );
  const lineless = await one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM sales s WHERE ${where}
       AND NOT EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id)`,
    params,
  );
  // A missing cost is stored as 0 on the line.
  const uncosted = await one<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM sales s WHERE ${where}
       AND (EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND si.unit_cost = 0)
            OR NOT EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id))`,
    params,
  );
  const t = totals ?? { count: 0, gross: 0, net: 0, fees: 0, cost: 0 };
  return {
    day, count: t.count, gross: t.gross, net: t.net, fees: t.fees, cost: t.cost,
    margin: round2(t.net - t.cost), byMethod, byChannel, linelessCount: lineless?.n ?? 0,
    uncostedCount: uncosted?.n ?? 0,
  };
}
