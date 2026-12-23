'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/primitives';
import { logoDataUrl } from '@/components/documents/ProfileFields';
import type { Carta, Toast } from './types';

/** A phone photo is 4+ MB; the cover is shown at most 1600 px wide. */
async function coverJpeg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('No se pudo leer la imagen'); });
  const r = Math.min(1, 1600 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * r);
  canvas.height = Math.round(bitmap.height * r);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.84).split(',')[1];
}

export default function BrandImages({ carta, onChange, toast }: { carta: Carta; onChange: (p: Partial<Carta>) => void; toast: Toast }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Slot label="Logo" hint="El mismo de tus notas de venta." src={carta.logo} fit="object-contain p-2" toast={toast}
        save={async (file) => {
          const logo = file ? await logoDataUrl(file) : null;
          await api('/api/carta/logo', { method: 'PUT', body: JSON.stringify({ logo }) });
          onChange({ logo });
        }} />
      <Slot label="Portada" hint={carta.canUpload ? 'Una foto horizontal de tu local o producto estrella.' : 'La subida de fotos no está configurada.'}
        src={carta.cover_url} fit="object-cover" disabled={!carta.canUpload} toast={toast}
        save={async (file) => {
          const image = file ? { contentType: 'image/jpeg', data: await coverJpeg(file) } : null;
          onChange(await api('/api/carta/cover', { method: 'PUT', body: JSON.stringify({ image }) }));
        }} />
    </div>
  );
}

function Slot({ label, hint, src, fit, disabled, save, toast }: {
  label: string; hint: string; src: string | null; fit: string; disabled?: boolean; save: (file: File | null) => Promise<void>; toast: Toast;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function run(file: File | null) {
    setBusy(true);
    try { await save(file); toast(file ? `${label}: imagen guardada` : `${label}: imagen quitada`, 'success'); }
    catch (err: any) { toast(err.message ?? 'No se pudo guardar la imagen', 'error'); }
    finally { setBusy(false); if (input.current) input.current.value = ''; }
  }
  return (
    <div>
      <p className="text-sm font-medium text-fg">{label}</p>
      <p className="mb-2 mt-0.5 text-xs text-muted">{hint}</p>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f); }} />
      <button type="button" disabled={busy || disabled} onClick={() => input.current?.click()} aria-label={src ? `Cambiar ${label.toLowerCase()}` : `Subir ${label.toLowerCase()}`}
        className="grid h-32 w-full place-items-center overflow-hidden rounded-xl border border-dashed border-border-strong transition hover:border-brand disabled:opacity-60">
        {src ? <img src={src} alt="" className={`h-32 w-full bg-white ${fit}`} />
          : <span className="flex items-center gap-2 text-sm font-medium text-brand"><ImagePlus size={18} /> {busy ? 'Subiendo…' : 'Subir imagen'}</span>}
      </button>
      {src && <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={busy} onClick={() => run(null)}><Trash2 size={14} /> Quitar</Button>}
    </div>
  );
}
