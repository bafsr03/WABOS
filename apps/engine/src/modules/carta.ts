import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { runWithBusiness, currentBusinessId } from '../context.js';
import { one, many, none, getSetting } from '../db/index.js';
import { getLimits, getPlanTier } from './entitlements.js';
import { getPaymentSettings } from './charges.js';
import { getBrand, LOGO_RE, type BrandLook } from './brand.js';
import { safeEqual } from '../security/index.js';

// Carta digital: the store's public page. One shared template (apps/web) drawn
// from the live catalog, so a price change or a sold-out product shows up
// without anyone "updating the carta".
//
// Everything that leaves through getPublicCarta() is readable by anyone with the
// link. Its product query names its columns on purpose: cost, stock counts and
// SKUs must never be added to it.

export class CartaError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

// ---------------------------------------------------------------------------
// Pure helpers

/** "Don Broaster & Cía." → "don-broaster-cia" */
export function slugify(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

// Paths the site itself needs, plus names that would let a store pose as us.
const RESERVED = new Set(['carta', 'api', 'admin', 'app', 'www', 'wabos', 'demo', 'login', 'soporte', 'support', 'ayuda', 'robots', 'sitemap', 'favicon']);
export const isReservedSlug = (s: string) => RESERVED.has(s);

/** Digits for wa.me. A bare Peruvian mobile (9 digits) gets its country code. */
export function waPhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  return /^9\d{8}$/.test(d) ? `51${d}` : d;
}

// ---------------------------------------------------------------------------
// Input

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'La hora no es válida.');
const day = z.object({ open: time, close: time })
  .refine((d) => d.open !== d.close, 'La hora de apertura y la de cierre no pueden ser iguales.').nullable();

export const cartaInput = z.object({
  slug: z.string().trim().toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'El enlace usa de 3 a 40 letras, números o guiones.')
    .refine((s) => !isReservedSlug(s), 'Ese enlace está reservado. Elige otro.'),
  published: z.boolean(),
  notice: z.string().trim().max(140),
  notice_moving: z.boolean().default(true),
  promo_title: z.string().trim().max(80).default(''),
  promo_text: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(30).refine((s) => s === '' || /^\d{10,15}$/.test(waPhone(s)), 'El número de WhatsApp no es válido.'),
  delivery: z.boolean(),
  pickup: z.boolean(),
  delivery_note: z.string().trim().max(200),
  // null = the store confirms the cost order by order.
  delivery_fee: z.number().min(0).max(10_000).nullable().default(null),
  auto_orders: z.boolean().default(true),
  // Yape/Plin when the customer finishes the order. It publishes a phone number, so it is asked for.
  show_payments: z.boolean().default(false),
  // "Hecho con WABOS": only paid plans may take it off.
  hide_badge: z.boolean().default(false),
  hours: z.array(day).length(7).nullable(),
  orders_after_hours: z.boolean(),
  category_order: z.array(z.string().max(120)).max(200),
}).refine((c) => c.delivery || c.pickup, 'Activa delivery, recojo o ambos.');
export type CartaInput = z.infer<typeof cartaInput>;

const optionGroup = z.object({
  name: z.string().trim().min(1, 'Ponle nombre a cada grupo de opciones.').max(60),
  required: z.boolean(),
  max: z.number().int().min(0).max(30),
  choices: z.array(z.object({
    name: z.string().trim().min(1, 'Ponle nombre a cada opción.').max(60),
    price: z.number().min(0).max(100_000),
  })).min(1, 'Cada grupo necesita al menos una opción.').max(40),
});
export type OptionGroup = z.infer<typeof optionGroup>;

export const cartaProductInput = z.object({
  visible: z.boolean().optional(),
  options: z.array(optionGroup).max(12).optional(),
  // Cremas are the same for every plate: save once, apply to the category.
  applyToCategory: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Owner side

export interface CartaRow extends CartaInput { preview_token: string; updated_at: number; blocked: boolean }

const COLUMNS = `slug, published, preview_token, notice, notice_moving, promo_title, promo_text, phone, delivery, pickup,
  delivery_note, delivery_fee, auto_orders, show_payments, hide_badge, hours, orders_after_hours, category_order, updated_at, blocked`;

const loadRow = () => one<CartaRow>(`SELECT ${COLUMNS} FROM cartas WHERE business_id = $1`, [currentBusinessId()]);
export const cartaUrl = (slug: string) => `${config.cartaUrl}/${slug}`;

async function freeSlug(base: string): Promise<string> {
  const root = base.length >= 3 && !isReservedSlug(base) ? base : `tienda-${currentBusinessId()}`;
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? root : `${root.slice(0, 36)}-${i}`;
    if (!(await one('SELECT 1 FROM cartas WHERE slug = $1', [slug]))) return slug;
  }
  return `tienda-${randomBytes(4).toString('hex')}`;
}

/** The store's carta, created unpublished on first visit so there is something to edit. */
export async function getCarta() {
  const brand = await getBrand();
  let row = await loadRow();
  if (!row) {
    await none(
      `INSERT INTO cartas (business_id, slug, preview_token) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [currentBusinessId(), await freeSlug(slugify(brand.trade_name)), randomBytes(18).toString('base64url')]);
    row = await loadRow();
    // Only a lost race for the slug gets here; asking again picks another one.
    if (!row) throw new CartaError(409, 'RETRY', 'Vuelve a intentarlo.');
  }
  return {
    ...row,
    url: cartaUrl(row.slug),
    default_phone: await getSetting('account_phone', ''),
    can_hide_badge: await paysForPlan(),
    // Products past the plan's cap (after a downgrade) stay in the catalog but not on the page.
    products_shown: await productCap(),
    promo_photo: brand.cover_url,
    // For the summary only: it is edited in Ajustes → Marca.
    brand: { name: brand.trade_name, tagline: brand.tagline, logo: brand.logo, color: brand.color, accent: brand.accent, address: brand.address },
  };
}

export const isCartaPublished = async () => !!(await one('SELECT 1 FROM cartas WHERE business_id = $1 AND published AND NOT blocked', [currentBusinessId()]));

/** What the preview in Ajustes → Marca shows. Doesn't create the carta: looking at the brand isn't starting one. */
export async function cartaTexts() {
  const row = await loadRow();
  return { notice: row?.notice ?? '', promo_title: row?.promo_title ?? '', promo_text: row?.promo_text ?? '' };
}

const paysForPlan = async () => (await getPlanTier()) !== 'free';
/** null = no cap. */
const productCap = async () => { const n = (await getLimits()).products; return Number.isFinite(n) ? n : null; };

export async function saveCarta(c: CartaInput) {
  const current = await getCarta();
  if (c.published && !waPhone(c.phone || current.default_phone)) {
    throw new CartaError(400, 'PHONE_REQUIRED', 'Falta el WhatsApp que recibe los pedidos: escríbelo o conecta tu número.');
  }
  try {
    await none(
      `UPDATE cartas SET slug = $2, published = $3, notice = $4, notice_moving = $5, promo_title = $6, promo_text = $7, phone = $8,
              delivery = $9, pickup = $10, delivery_note = $11, delivery_fee = $12, auto_orders = $13,
              hours = $14::jsonb, orders_after_hours = $15, category_order = $16::jsonb, show_payments = $17, hide_badge = $18,
              updated_at = extract(epoch from now())::bigint
        WHERE business_id = $1`,
      [currentBusinessId(), c.slug, c.published, c.notice, c.notice_moving, c.promo_title, c.promo_text, c.phone,
        c.delivery, c.pickup, c.delivery_note, c.delivery_fee, c.auto_orders,
        c.hours ? JSON.stringify(c.hours) : null, c.orders_after_hours, JSON.stringify(c.category_order), c.show_payments, c.hide_badge]);
  } catch (err: any) {
    if (err?.code === '23505') throw new CartaError(409, 'SLUG_TAKEN', 'Ese enlace ya lo usa otra tienda. Prueba con otro.');
    throw err;
  }
  return getCarta();
}

export async function saveCartaProduct(id: number, input: z.infer<typeof cartaProductInput>): Promise<{ updated: number }> {
  const product = await one<{ category: string }>('SELECT category FROM products WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  if (!product) throw new CartaError(404, 'NOT_FOUND', 'Producto no encontrado');
  if (input.visible !== undefined) {
    await none('UPDATE products SET carta_visible = $3 WHERE id = $1 AND business_id = $2', [id, currentBusinessId(), input.visible]);
  }
  if (input.options === undefined) return { updated: 1 };
  const rows = await many(
    `UPDATE products SET carta_options = $3::jsonb
      WHERE business_id = $2 AND (id = $1 OR ($4::boolean AND category = $5)) RETURNING id`,
    [id, currentBusinessId(), JSON.stringify(input.options), !!input.applyToCategory && product.category !== '', product.category]);
  return { updated: rows.length };
}

// ---------------------------------------------------------------------------
// Public side

export interface PublicCarta {
  slug: string; url: string; preview: boolean; version: number;
  title: string; tagline: string; badge: string; color: string; accent: string | null;
  theme: BrandLook['theme']; font: BrandLook['font']; background: BrandLook['background']; layout: BrandLook['layout'];
  notice: string; noticeMoving: boolean; promoTitle: string; promoText: string;
  hasLogo: boolean; cover: string | null; backgroundPhoto: string | null; phone: string; address: string;
  instagram: string; facebook: string; tiktok: string;
  delivery: boolean; pickup: boolean; deliveryNote: string; deliveryFee: number | null;
  hours: CartaInput['hours']; ordersAfterHours: boolean;
  /** Where to pay, if the store shows it at checkout. */
  payments: { label: 'Yape' | 'Plin'; name: string; phone: string }[];
  /** "Hecho con WABOS" */
  madeWith: boolean;
  categories: { name: string; products: PublicProduct[] }[];
}
export interface PublicProduct {
  id: number; name: string; description: string; price: number; currency: string;
  image: string | null; soldOut: boolean; options: OptionGroup[];
}

/** Runs `fn` as the store that owns `slug`; null when the page may not be shown. */
export async function asCartaOwner<T>(slug: string, preview: string, fn: (row: CartaRow, isPreview: boolean) => Promise<T>): Promise<T | null> {
  if (!/^[a-z0-9-]{3,40}$/i.test(slug)) return null;
  const row = await one<CartaRow & { business_id: number }>(`SELECT business_id, ${COLUMNS} FROM cartas WHERE slug = $1`, [slug.toLowerCase()]);
  if (!row || row.blocked) return null;
  if (!row.published && !safeEqual(preview, row.preview_token)) return null;
  return runWithBusiness(Number(row.business_id), () => fn(row, !row.published));
}

async function publicPayments(): Promise<PublicCarta['payments']> {
  const s = await getPaymentSettings();
  // Without a number there is nothing to pay to: a name alone is no use here.
  return [{ label: 'Yape' as const, name: s.yapeName, phone: s.yapePhone }, { label: 'Plin' as const, name: s.plinName, phone: s.plinPhone }]
    .filter((p) => p.phone.trim() !== '');
}

export function groupByCategory<T extends { category: string }>(items: T[], order: string[]): { name: string; products: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const key = it.category.trim();
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  const rank = (n: string) => { const i = order.indexOf(n); return n === '' ? Infinity : i < 0 ? order.length : i; };
  return [...groups].map(([name, products]) => ({ name, products }))
    .sort((a, b) => (rank(a.name) === rank(b.name) ? a.name.localeCompare(b.name, 'es') : rank(a.name) - rank(b.name)));
}

export function getPublicCarta(slug: string, preview = ''): Promise<PublicCarta | null> {
  return asCartaOwner(slug, preview, async (c, isPreview) => {
    const b = await getBrand();
    const products = await many<PublicProduct & { category: string }>(
      `SELECT id, name, description, price, currency, category, image_path AS image,
              (track_stock = 1 AND COALESCE(stock, 0) <= 0) AS "soldOut", carta_options AS options
         FROM products WHERE business_id = $1 AND active = 1 AND carta_visible ORDER BY id LIMIT $2`, [currentBusinessId(), await productCap()]);
    return {
      // The version busts the logo's cache, so a brand change must move it too.
      slug: c.slug, url: cartaUrl(c.slug), preview: isPreview, version: Math.max(Number(c.updated_at), Number(b.updated_at)),
      title: b.trade_name || 'Carta digital', tagline: b.tagline, badge: b.badge, color: b.color, accent: b.accent,
      theme: b.theme, font: b.font, background: b.background, layout: b.layout,
      notice: c.notice, noticeMoving: c.notice_moving, promoTitle: c.promo_title, promoText: c.promo_text,
      hasLogo: !!b.logo, cover: b.cover_url, backgroundPhoto: b.background === 'foto' ? b.background_url : null,
      phone: waPhone(c.phone || await getSetting('account_phone', '')), address: b.address,
      instagram: b.instagram, facebook: b.facebook, tiktok: b.tiktok,
      delivery: c.delivery, pickup: c.pickup, deliveryNote: c.delivery_note, deliveryFee: c.delivery_fee,
      hours: c.hours, ordersAfterHours: c.orders_after_hours,
      payments: c.show_payments ? await publicPayments() : [],
      madeWith: !(c.hide_badge && await paysForPlan()),
      categories: groupByCategory(products, c.category_order).map((g) => ({
        name: g.name, products: g.products.map(({ category: _c, ...p }) => ({ ...p, id: Number(p.id) })),
      })),
    };
  });
}

export function getPublicCartaLogo(slug: string, preview = ''): Promise<{ type: string; data: Buffer } | null> {
  return asCartaOwner(slug, preview, async () => {
    const m = LOGO_RE.exec((await getBrand()).logo ?? '');
    return m ? { type: m[1], data: Buffer.from(m[2], 'base64') } : null;
  });
}
