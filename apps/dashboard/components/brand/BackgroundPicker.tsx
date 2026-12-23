'use client';

import { ImagePlus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button, Spinner } from '@/components/ui/primitives';
import type { Toast } from '@/components/carta/types';
import { useImagePicker } from './ImageSlot';
import { look } from './look';
import type { Background, BrandForm } from './types';

const PATTERNS: { id: Background; label: string }[] = [
  { id: 'liso', label: 'Liso' }, { id: 'cuadros', label: 'Mantel' }, { id: 'puntos', label: 'Puntos' }, { id: 'diagonal', label: 'Rayas' },
];

/** Each option looks like what it does. "Tu foto" opens the photo library the first time; later it is one more option. */
export default function BackgroundPicker({ form, photo, canUpload, onPick, save, toast }: {
  form: BrandForm; photo: string | null; canUpload: boolean; onPick: (b: Background) => void; save: (file: File | null) => Promise<void>; toast: Toast;
}) {
  const { input, busy, open, clear } = useImagePicker('Foto de fondo', save, toast);
  const mine = form.background === 'foto';
  const tile = (on: boolean) => cn('relative block aspect-square w-full overflow-hidden rounded-xl border transition',
    on ? 'border-brand ring-2 ring-brand/30' : 'border-border group-hover:border-border-strong');
  const label = (on: boolean) => cn('mt-1.5 block whitespace-nowrap text-center text-[11px] sm:text-xs', on ? 'font-medium text-fg' : 'text-muted');
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-fg">Fondo de la página</p>
      {input}
      <div className="grid grid-cols-5 gap-2">
        {PATTERNS.map((p) => {
          const l = look({ ...form, background: p.id });
          const on = form.background === p.id;
          return (
            <button key={p.id} type="button" aria-pressed={on} onClick={() => onPick(p.id)} className="group min-w-0">
              <span className={tile(on)} style={{ background: l.bg }}>
                {/* Drawn at half size, so a small tile still shows the pattern repeat. */}
                <span className="absolute left-0 top-0 h-[200%] w-[200%] origin-top-left scale-50" style={{ backgroundImage: l.pattern?.image, backgroundSize: l.pattern?.size }} />
              </span>
              <span className={label(on)}>{p.label}</span>
            </button>
          );
        })}
        <button type="button" aria-pressed={mine} disabled={busy || (!photo && !canUpload)} onClick={() => (photo ? onPick('foto') : open())} className="group min-w-0 disabled:opacity-60">
          <span className={cn(tile(mine), !photo && 'border-dashed !border-border-strong')}>
            {photo && <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" />}
            {(busy || !photo) && <span className={cn('absolute inset-0 grid place-items-center text-brand', busy && 'bg-surface/80')}>{busy ? <Spinner /> : <ImagePlus size={20} />}</span>}
          </span>
          <span className={label(mine)}>Tu foto</span>
        </button>
      </div>
      {!canUpload && <p className="mt-2 text-xs text-muted">La subida de fotos no está configurada.</p>}
      {mine && photo && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <Button type="button" variant="secondary" size="sm" disabled={busy || !canUpload} onClick={open}><ImagePlus size={14} /> Cambiar foto</Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={clear}><Trash2 size={14} /> Quitar</Button>
          <p className="w-full pt-1 text-xs text-muted">Se ve suave detrás de todo, para que tus productos se lean bien.</p>
        </div>
      )}
    </div>
  );
}
