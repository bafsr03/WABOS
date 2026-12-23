'use client';

import { Anton, Fraunces } from 'next/font/google';
import { look } from './look';
import type { Brand, BrandForm } from './types';

const anton = Anton({ subsets: ['latin'], weight: '400', display: 'swap', preload: false });
const fraunces = Fraunces({ subsets: ['latin'], display: 'swap', preload: false });

export const displayFont = (font: BrandForm['font']): React.CSSProperties =>
  font === 'audaz' ? { fontFamily: anton.style.fontFamily, textTransform: 'uppercase', fontWeight: 400 }
    : font === 'elegante' ? { fontFamily: fraunces.style.fontFamily, fontWeight: 600 } : { fontWeight: 700 };

/** A small drawing of the carta with what is on the form, before saving. The notice and the promotion are the real ones. */
export default function BrandPreview({ form, brand }: { form: BrandForm; brand: Brand }) {
  const l = look(form);
  const title = displayFont(form.font);
  const notice = brand.texts.notice;
  const promo = brand.texts.promo_title || brand.texts.promo_text;
  const photo = form.background === 'foto' ? brand.background_url : null;
  const grid = form.layout === 'cuadricula' ? 'grid-cols-2' : 'grid-cols-1';
  const picture = <span className="block" style={{ background: `linear-gradient(135deg, ${l.brand}30, ${l.accent}55)` }} />;
  const price = <span className="rounded px-1 py-0.5 text-[8px] font-bold" style={{ background: `${l.brand}18`, color: l.brandText }}>S/ 18.00</span>;
  return (
    <div aria-hidden className="relative isolate mx-auto h-[25rem] w-full max-w-[13.5rem] select-none overflow-hidden rounded-[1.75rem] border-4 border-fg/85 text-[9px]" style={{ background: l.bg, color: l.fg }}>
      <div className="absolute inset-0 -z-10" style={{ backgroundImage: photo ? `linear-gradient(${l.bg}d6, ${l.bg}d6), url("${photo}")` : l.pattern?.image, backgroundSize: photo ? 'cover' : l.pattern?.size }} />
      {notice && <div className="truncate px-2 py-1.5 text-center font-semibold" style={{ background: l.brand, color: l.on }}>{notice}</div>}
      <div className="p-3">
        <div className="flex items-center gap-2">
          {brand.logo && <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border-2 bg-white p-0.5" style={{ borderColor: l.accent }}><img src={brand.logo} alt="" className="h-full w-full object-contain" /></span>}
          <div className="min-w-0">
            <p className="line-clamp-2 text-[15px] leading-tight" style={{ ...title, color: l.brandText }}>
              {form.trade_name || 'Tu negocio'}
              {form.badge && <span className="ml-1 inline-block rounded px-1 py-0.5 align-middle text-[7px] leading-none" style={{ background: l.accent, color: l.onAccent }}>{form.badge}</span>}
            </p>
            {form.tagline && <p className="truncate" style={{ color: l.muted }}>{form.tagline}</p>}
          </div>
        </div>
        {(promo || brand.cover_url) && <div className="relative mt-2.5 flex h-16 items-end overflow-hidden rounded-xl p-2.5" style={{ background: brand.cover_url ? `linear-gradient(to top, #000c, #0002), url("${brand.cover_url}") center / cover` : `linear-gradient(112deg, ${l.brand} 30%, ${l.brandEnd})`, color: brand.cover_url ? '#fff' : l.on }}>
          <p className="line-clamp-2 text-[13px] leading-tight" style={title}>{promo}</p>
        </div>}
        <p className="mt-3 pb-1 text-[13px]" style={{ ...title, color: l.brandText, borderBottom: `2px solid ${l.brand}47` }}>Categoría</p>
        <div className={`mt-2 grid gap-2 ${grid}`}>
          {[0, 1, 2, 3].map((i) => (form.layout === 'lista' ? (
            <div key={i} className="flex gap-2 rounded-lg border p-1.5" style={{ background: l.surface, borderColor: l.line }}>
              <span className="flex flex-1 flex-col justify-between"><b>Producto</b><span>{price}</span></span>
              <span className="grid h-9 w-9 overflow-hidden rounded-md">{picture}</span>
            </div>
          ) : (
            <div key={i} className="overflow-hidden rounded-xl border" style={{ background: l.surface, borderColor: l.line }}>
              <span className={`grid ${form.layout === 'fotos' ? 'h-24' : 'h-16'}`}>{picture}</span>
              <span className="flex items-center justify-between gap-1 p-2"><b>Producto</b>{price}</span>
            </div>
          )))}
        </div>
      </div>
    </div>
  );
}
