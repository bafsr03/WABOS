'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import type { Toast } from '@/components/carta/types';

type Save = (file: File | null) => Promise<void>;

/** A file input behind any button. The image saves the moment it is picked. Render `input` somewhere. */
export function useImagePicker(label: string, save: Save, toast: Toast) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function run(file: File | null) {
    setBusy(true);
    try { await save(file); toast(file ? `${label}: imagen guardada` : `${label}: imagen quitada`, 'success'); }
    catch (err: any) { toast(err.message ?? 'No se pudo guardar la imagen', 'error'); }
    finally { setBusy(false); if (ref.current) ref.current.value = ''; }
  }
  const input = (
    <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" aria-label={label} className="hidden"
      onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f); }} />
  );
  return { input, busy, open: () => ref.current?.click(), clear: () => run(null) };
}

export default function ImageSlot({ label, hint, src, fit, disabled, save, toast }: {
  label: string; hint: string; src: string | null; fit: string; disabled?: boolean; save: Save; toast: Toast;
}) {
  const { input, busy, open, clear } = useImagePicker(label, save, toast);
  return (
    <div>
      <p className="text-sm font-medium text-fg">{label}</p>
      <p className="mb-2 mt-0.5 text-xs text-muted">{hint}</p>
      {input}
      <button type="button" disabled={busy || disabled} onClick={open} aria-label={src ? `Cambiar ${label.toLowerCase()}` : `Subir ${label.toLowerCase()}`}
        className="grid h-28 w-full place-items-center overflow-hidden rounded-xl border border-dashed border-border-strong transition hover:border-brand disabled:opacity-60">
        {src ? <img src={src} alt="" className={`h-28 w-full bg-white ${fit}`} />
          : <span className="flex items-center gap-2 text-sm font-medium text-brand"><ImagePlus size={18} /> {busy ? 'Subiendo…' : 'Subir imagen'}</span>}
      </button>
      {src && <Button type="button" variant="ghost" size="sm" className="mt-1" disabled={busy} onClick={clear}><Trash2 size={14} /> Quitar</Button>}
    </div>
  );
}
