import { z } from 'zod';
import { one, none } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { getDocumentProfile, profileInput, saveDocumentProfile, type DocumentProfile } from './documents.js';

// How a store presents itself, edited in one place (Ajustes → Marca) and used by
// the carta digital and the nota de venta. It lives in document_profiles, which
// had the logo and the name first.

/** "@tienda", "tienda" or the pasted profile URL → "tienda". */
export function socialHandle(raw: string): string {
  const path = raw.trim().replace(/^(https?:\/\/)?(www\.|m\.|web\.)?(instagram|facebook|tiktok)\.com\//i, '');
  return path.split(/[?#]/)[0].replace(/^@/, '').replace(/\/+$/, '');
}

const social = z.string().trim().max(200).transform(socialHandle)
  .refine((s) => s === '' || /^[\p{L}\p{N}._/-]{1,100}$/u.test(s), 'Revisa el usuario de tus redes sociales.');
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'El color no es válido.');

const lookInput = z.object({
  tagline: z.string().trim().max(160),
  badge: z.string().trim().max(16),
  color,
  accent: color.nullable(),
  theme: z.enum(['light', 'dark']),
  font: z.enum(['moderna', 'audaz', 'elegante']),
  background: z.enum(['liso', 'cuadros', 'puntos', 'diagonal', 'foto']),
  layout: z.enum(['fotos', 'cuadricula', 'lista']),
  instagram: social, facebook: social, tiktok: social,
});
export type BrandLook = z.infer<typeof lookInput>;
// Images are saved on their own, the moment they are picked.
export const brandInput = profileInput.omit({ logo: true }).merge(lookInput);
export type BrandInput = z.infer<typeof brandInput>;
export type Brand = DocumentProfile & BrandLook & { cover_url: string | null; background_url: string | null; updated_at: number };

const LOOK = 'tagline, badge, color, accent, theme, font, background, layout, instagram, facebook, tiktok, cover_url, background_url, updated_at';
const DEFAULTS: Omit<Brand, keyof DocumentProfile> = {
  tagline: '', badge: '', color: '#D6282F', accent: null, theme: 'light', font: 'moderna', background: 'liso', layout: 'fotos',
  instagram: '', facebook: '', tiktok: '', cover_url: null, background_url: null, updated_at: 0,
};

export async function getBrand(): Promise<Brand> {
  const look = await one<typeof DEFAULTS>(`SELECT ${LOOK} FROM document_profiles WHERE business_id = $1`, [currentBusinessId()]);
  return { ...(await getDocumentProfile()), ...(look ?? DEFAULTS) };
}

export async function saveBrand(b: BrandInput): Promise<Brand> {
  await saveDocumentProfile(b); // creates the row; logo untouched
  await none(
    `UPDATE document_profiles SET tagline = $2, badge = $3, color = $4, accent = $5, theme = $6, font = $7, background = $8, layout = $9,
            instagram = $10, facebook = $11, tiktok = $12 WHERE business_id = $1`,
    [currentBusinessId(), b.tagline, b.badge, b.color, b.accent, b.theme, b.font, b.background, b.layout, b.instagram, b.facebook, b.tiktok]);
  return getBrand();
}

export const LOGO_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
// `cover` is the photo of the promotion: it is content, so the carta page edits it, not Marca.
const IMAGE_COLUMN = { logo: 'logo', cover: 'cover_url', background: 'background_url' } as const;
export type BrandImage = keyof typeof IMAGE_COLUMN;

/** `value` is a data URL for the logo (the nota de venta draws it on a canvas) and our bucket's URL for the photos. */
export async function setBrandImage(slot: BrandImage, value: string | null): Promise<void> {
  const column = IMAGE_COLUMN[slot];
  await none(
    `INSERT INTO document_profiles (business_id, ${column}) VALUES ($1, $2)
     ON CONFLICT (business_id) DO UPDATE SET ${column} = EXCLUDED.${column}, updated_at = extract(epoch from now())::bigint`,
    [currentBusinessId(), value]);
  // Uploading a background is choosing it; removing it can't leave the choice pointing at nothing.
  if (slot === 'background') {
    await none(
      `UPDATE document_profiles SET background = CASE WHEN $2 THEN 'foto' WHEN background = 'foto' THEN 'liso' ELSE background END
        WHERE business_id = $1`, [currentBusinessId(), value !== null]);
  }
}
