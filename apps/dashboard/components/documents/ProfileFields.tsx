'use client';

import { useRef } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Input, Field, Button } from '@/components/ui/primitives';
import { isValidRuc, type DocumentProfile } from './types';

// What prints at the top of every nota de venta: the logo, then the brand and
// its tax details. Controlled — the parent decides when to save.

/** Bounds of what is not background: transparent or near-white margins don't count. */
function contentBox(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const { data } = ctx.getImageData(0, 0, w, h);
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] < 16) continue;
      if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Prepares a picked logo for the document: trims the empty margin most logos
 * come with (a square profile picture with the mark in the middle would print
 * tiny), fits it in 512 px, and returns a data URL small enough to store.
 */
export async function logoDataUrl(file: File): Promise<string> {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('No se pudo leer la imagen'));
      i.src = src;
    });
    // Work at up to 1024 px: enough to find the edges, cheap to scan.
    const r0 = Math.min(1, 1024 / Math.max(img.width, img.height));
    const work = document.createElement('canvas');
    work.width = Math.max(1, Math.round(img.width * r0));
    work.height = Math.max(1, Math.round(img.height * r0));
    const wctx = work.getContext('2d', { willReadFrequently: true })!;
    wctx.drawImage(img, 0, 0, work.width, work.height);
    // A logo that is all white (or empty) has no edges to find: keep it whole.
    const box = contentBox(wctx, work.width, work.height) ?? { x: 0, y: 0, w: work.width, h: work.height };
    const pad = Math.round(Math.max(box.w, box.h) * 0.04);
    const sx = Math.max(0, box.x - pad);
    const sy = Math.max(0, box.y - pad);
    const sw = Math.min(work.width - sx, box.w + pad * 2);
    const sh = Math.min(work.height - sy, box.h + pad * 2);

    const r = Math.min(1, 512 / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sw * r));
    canvas.height = Math.max(1, Math.round(sh * r));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(work, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png'); // keeps transparency
    if (png.length <= 350_000) return png;
    // A photo-like logo: JPEG on white is far smaller and prints the same.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(src);
  }
}

export default function ProfileFields({ value, onChange, onLogoChange, toast }: {
  value: DocumentProfile;
  onChange: (next: DocumentProfile) => void;
  onLogoChange: (logo: string | null) => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof DocumentProfile, v: string) => onChange({ ...value, [k]: v });
  const rucBad = value.ruc.trim() !== '' && !isValidRuc(value.ruc.trim());

  async function pick(file: File) {
    if (file.size > 10 * 1024 * 1024) { toast('La imagen supera 10 MB', 'error'); return; }
    try { onLogoChange(await logoDataUrl(file)); }
    catch (err: any) { toast(err.message ?? 'No se pudo usar esa imagen', 'error'); }
    finally { if (fileRef.current) fileRef.current.value = ''; }
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-sm font-medium text-fg">Logo</p>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); }} />
        {value.logo ? (
          <div className="flex items-center gap-4">
            <div className="grid h-20 w-32 shrink-0 place-items-center rounded-xl border border-border bg-white p-2">
              <img src={value.logo} alt="Logo" className="h-full w-full object-contain" />
            </div>
            <div className="flex flex-col gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}><ImagePlus size={14} /> Cambiar</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => onLogoChange(null)}><Trash2 size={14} /> Quitar</Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()}
            className="grid w-full place-items-center gap-1.5 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center transition hover:border-brand">
            <ImagePlus size={22} className="text-subtle" />
            <span className="text-sm font-medium text-brand">Subir logo</span>
            <span className="text-xs text-subtle">Sale arriba de cada nota de venta</span>
          </button>
        )}
      </div>
      <Field label="Nombre comercial" hint="La marca, como aparece debajo del logo.">
        <Input value={value.trade_name} onChange={(e) => set('trade_name', e.target.value)} placeholder="Ej. Stand 120" />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Razón social (opcional)">
          <Input value={value.legal_name} onChange={(e) => set('legal_name', e.target.value)} placeholder="Ej. Inversiones Pérez E.I.R.L." />
        </Field>
        <div>
          <Field label="RUC (opcional)">
            <Input value={value.ruc} onChange={(e) => set('ruc', e.target.value.replace(/\D/g, '').slice(0, 11))} inputMode="numeric" placeholder="20123456789" />
          </Field>
          {rucBad && <p className="mt-1 text-xs text-danger">El RUC no es válido.</p>}
        </div>
      </div>
      <Field label="Dirección (opcional)">
        <Input value={value.address} onChange={(e) => set('address', e.target.value)} placeholder="Ej. Jr. Gamarra 120, La Victoria" />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Teléfono">
          <Input value={value.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" placeholder="987 654 321" />
        </Field>
        <Field label="Correo">
          <Input value={value.email} onChange={(e) => set('email', e.target.value)} inputMode="email" placeholder="ventas@tienda.pe" />
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_7rem] gap-4">
        <Field label="Mensaje al pie">
          <Input value={value.footer} onChange={(e) => set('footer', e.target.value)} placeholder="¡Gracias por su compra!" />
        </Field>
        <Field label="Serie">
          <Input value={value.series_nota} onChange={(e) => set('series_nota', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))} placeholder="NV01" />
        </Field>
      </div>
    </div>
  );
}
