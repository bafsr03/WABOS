// GET/PUT /api/brand — see apps/engine/src/modules/brand.ts.
import type { DocumentProfile } from '@/components/documents/types';

export type Background = 'liso' | 'cuadros' | 'puntos' | 'diagonal' | 'foto';

/** What the person edits; exactly the body PUT /api/brand takes. */
export interface BrandForm extends Omit<DocumentProfile, 'logo'> {
  tagline: string; badge: string; color: string; accent: string | null;
  theme: 'light' | 'dark'; font: 'moderna' | 'audaz' | 'elegante'; background: Background; layout: 'fotos' | 'cuadricula' | 'lista';
  instagram: string; facebook: string; tiktok: string;
}
export interface Brand extends BrandForm {
  logo: string | null; background_url: string | null;
  /** Edited on the carta page, here only for the preview. cover_url is the promotion's photo. */
  texts: { notice: string; promo_title: string; promo_text: string }; cover_url: string | null;
  /** Photo uploads are configured / the plan includes the carta. */
  canUpload: boolean; carta: boolean;
}

/** 'foto' without a photo looks plain to customers, so it reads as plain here too. */
export const toBrandForm = (b: Brand): BrandForm => ({
  trade_name: b.trade_name, legal_name: b.legal_name, ruc: b.ruc, address: b.address, phone: b.phone, email: b.email,
  footer: b.footer, series_nota: b.series_nota, tagline: b.tagline, badge: b.badge, color: b.color, accent: b.accent,
  theme: b.theme, font: b.font, background: b.background === 'foto' && !b.background_url ? 'liso' : b.background, layout: b.layout,
  instagram: b.instagram, facebook: b.facebook, tiktok: b.tiktok,
});
