'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import type { Toast } from '@/components/carta/types';

/** An image that saves the moment it is picked. */
export default function ImageSlot({ label, hint, src, fit, disabled, save, toast }: {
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
        className="grid h-28 w-full place-items-center overflow-hidden rounded-xl border border-dashed border-border-strong transition hover:border-brand disabled:opacity-60">
        {src ? <img src={src} alt="" className={`h-28 w-full bg-white ${fit}`} />
          : <span className="flex items-center gap-2 text-sm font-medium text-brand"><ImagePlus size={18} /> {busy ? 'Subiendo…' : 'Subir imagen'}</span>}
      </button>
      {src && <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={busy} onClick={() => run(null)}><Trash2 size={14} /> Quitar</Button>}
    </div>
  );
}
