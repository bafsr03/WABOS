import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { runWithBusiness, currentBusinessId } from '../context.js';
import { one, many, none, getSetting } from '../db/index.js';
import { isFeatureEnabled } from './entitlements.js';
import { getDocumentProfile } from './documents.js';
import { safeEqual } from '../security/index.js';

// Carta digital: the store's public page. One shared template (apps/web) drawn
// from the live catalog, so a price change or a sold-out product shows up
// without anyone "updating the carta".
//
// Everything that leaves through getPublicCarta() is readable by anyone with the
// link. Its product query names its columns on purpose: cost, stock counts and
// SKUs must never be added to it.

export const CARTA_FEATURE = 'carta';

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

/** "@tienda", "tienda" or the pasted profile URL → "tienda". */
export function socialHandle(raw: string): string {
  const s = raw.trim();
  const path = s.replace(/^(https?:\/\/)?(www\.|m\.|web\.)?(instagram|facebook|tiktok)\.com\//i, '');
  return path.split(/[?#]/)[0].replace(/^@/, '').replace(/\/+$/, '');
}

// ---------------------------------------------------------------------------
// Input

const social = z.string().trim().max(200).transform(socialHandle)
  .refine((s) => s === '' || /^[\p{L}\p{N}._/-]{1,100}$/u.test(s), 'Revisa el usuario de tus redes sociales.');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'La hora no es válida.');
const day = z.object({ open: time, close: time })
  .refine((d) => d.open !== d.close, 'La hora de apertura y la de cierre no pueden ser iguales.').nullable();

export const cartaInput = z.object({
  slug: z.string().trim().toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'El enlace usa de 3 a 40 letras, números o guiones.')
    .refine((s) => !isReservedSlug(s), 'Ese enlace está reservado. Elige otro.'),
  published: z.boolean(),
  title: z.string().trim().max(80),
  tagline: z.string().trim().max(160),
  notice: z.string().trim().max(140),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'El color no es válido.'),
  theme: z.enum(['light', 'dark']),
  font: z.enum(['moderna', 'audaz', 'elegante']),
  phone: z.string().trim().max(30).refine((s) => s === '' || /^\d{10,15}$/.test(waPhone(s)), 'El número de WhatsApp no es válido.'),
  address: z.string().trim().max(240),
  instagram: social, facebook: social, tiktok: social,
  delivery: z.boolean(),
  pickup: z.boolean(),
  delivery_note: z.string().trim().max(200),
  // null = the store confirms the cost order by order.
  delivery_fee: z.number().min(0).max(10_000).nullable().default(null),
  auto_orders: z.boolean().default(true),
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

export interface CartaRow extends CartaInput { cover_url: string | null; preview_token: string; updated_at: number }

const COLUMNS = `slug, published, preview_token, title, tagline, notice, color, theme, font, cover_url, phone, address,
  instagram, facebook, tiktok, delivery, pickup, delivery_note, delivery_fee, auto_orders, hours, orders_after_hours, category_order, updated_at`;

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
  const profile = await getDocumentProfile();
  let row = await loadRow();
  if (!row) {
    await none(
      `INSERT INTO cartas (business_id, slug, preview_token, address) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [currentBusinessId(), await freeSlug(slugify(profile.trade_name)), randomBytes(18).toString('base64url'), profile.address]);
    row = await loadRow();
    // Only a lost race for the slug gets here; asking again picks another one.
    if (!row) throw new CartaError(409, 'RETRY', 'Vuelve a intentarlo.');
  }
  return {
    ...row,
    url: cartaUrl(row.slug),
    default_title: profile.trade_name,
    default_phone: await getSetting('account_phone', ''),
    logo: profile.logo,
  };
}

export async function requireCarta(): Promise<void> {
  if (!(await isFeatureEnabled(CARTA_FEATURE))) {
    throw new CartaError(402, 'PLAN_REQUIRED', 'La carta digital está en el plan Pro.');
  }
}

export async function saveCarta(c: CartaInput) {
  await requireCarta();
  const current = await getCarta();
  if (c.published && !waPhone(c.phone || current.default_phone)) {
    throw new CartaError(400, 'PHONE_REQUIRED', 'Falta el WhatsApp que recibe los pedidos: escríbelo o conecta tu número.');
  }
  try {
    await none(
      `UPDATE cartas SET slug = $2, published = $3, title = $4, tagline = $5, notice = $6, color = $7, theme = $8, font = $9,
              phone = $10, address = $11, instagram = $12, facebook = $13, tiktok = $14, delivery = $15, pickup = $16,
              delivery_note = $17, hours = $18::jsonb, orders_after_hours = $19, category_order = $20::jsonb,
              delivery_fee = $21, auto_orders = $22,
              updated_at = extract(epoch from now())::bigint
        WHERE business_id = $1`,
      [currentBusinessId(), c.slug, c.published, c.title, c.tagline, c.notice, c.color, c.theme, c.font, c.phone, c.address,
        c.instagram, c.facebook, c.tiktok, c.delivery, c.pickup, c.delivery_note,
        c.hours ? JSON.stringify(c.hours) : null, c.orders_after_hours, JSON.stringify(c.category_order), c.delivery_fee, c.auto_orders]);
  } catch (err: any) {
    if (err?.code === '23505') throw new CartaError(409, 'SLUG_TAKEN', 'Ese enlace ya lo usa otra tienda. Prueba con otro.');
    throw err;
  }
  return getCarta();
}

export async function setCartaCover(url: string | null) {
  await requireCarta();
  await getCarta();
  await none('UPDATE cartas SET cover_url = $2, updated_at = extract(epoch from now())::bigint WHERE business_id = $1', [currentBusinessId(), url]);
}

export const LOGO_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

/** Writes the logo the nota de venta also uses, leaving the rest of that profile alone. */
export async function setCartaLogo(logo: string | null) {
  await requireCarta();
  await getCarta();
  await none(
    `INSERT INTO document_profiles (business_id, logo) VALUES ($1, $2)
     ON CONFLICT (business_id) DO UPDATE SET logo = EXCLUDED.logo, updated_at = extract(epoch from now())::bigint`,
    [currentBusinessId(), logo]);
  await none('UPDATE cartas SET updated_at = extract(epoch from now())::bigint WHERE business_id = $1', [currentBusinessId()]);
}

export async function saveCartaProduct(id: number, input: z.infer<typeof cartaProductInput>): Promise<{ updated: number }> {
  await requireCarta();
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
  title: string; tagline: string; notice: string; color: string; theme: 'light' | 'dark'; font: CartaInput['font'];
  hasLogo: boolean; cover: string | null; phone: string; address: string;
  instagram: string; facebook: string; tiktok: string;
  delivery: boolean; pickup: boolean; deliveryNote: string; deliveryFee: number | null;
  hours: CartaInput['hours']; ordersAfterHours: boolean;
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
  if (!row) return null;
  if (!row.published && !safeEqual(preview, row.preview_token)) return null;
  return runWithBusiness(Number(row.business_id), async () => {
    // A store that leaves Pro keeps its settings, but the page goes offline.
    if (!(await isFeatureEnabled(CARTA_FEATURE))) return null;
    return fn(row, !row.published);
  });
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
    const profile = await getDocumentProfile();
    const products = await many<PublicProduct & { category: string }>(
      `SELECT id, name, description, price, currency, category, image_path AS image,
              (track_stock = 1 AND COALESCE(stock, 0) <= 0) AS "soldOut", carta_options AS options
         FROM products WHERE business_id = $1 AND active = 1 AND carta_visible ORDER BY id`, [currentBusinessId()]);
    return {
      slug: c.slug, url: cartaUrl(c.slug), preview: isPreview, version: Number(c.updated_at),
      title: c.title || profile.trade_name || 'Carta digital', tagline: c.tagline, notice: c.notice,
      color: c.color, theme: c.theme, font: c.font, hasLogo: !!profile.logo, cover: c.cover_url,
      phone: waPhone(c.phone || await getSetting('account_phone', '')), address: c.address,
      instagram: c.instagram, facebook: c.facebook, tiktok: c.tiktok,
      delivery: c.delivery, pickup: c.pickup, deliveryNote: c.delivery_note, deliveryFee: c.delivery_fee,
      hours: c.hours, ordersAfterHours: c.orders_after_hours,
      categories: groupByCategory(products, c.category_order).map((g) => ({
        name: g.name, products: g.products.map(({ category: _c, ...p }) => ({ ...p, id: Number(p.id) })),
      })),
    };
  });
}

export function getPublicCartaLogo(slug: string, preview = ''): Promise<{ type: string; data: Buffer } | null> {
  return asCartaOwner(slug, preview, async () => {
    const m = LOGO_RE.exec((await getDocumentProfile()).logo ?? '');
    return m ? { type: m[1], data: Buffer.from(m[2], 'base64') } : null;
  });
}
