'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Minus, Plus, Trash2, ScanLine, ArrowRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { type Line, lineKey, money, round2 } from './types';

// The sale being rung up, read top to bottom the way the sketch draws it:
// "2× Inca Kola …… S/ 7.00", then the TOTAL you say out loud, then Cobrar.
// Each line is two rows (name + amount, then unit price + stepper) so a long
// product name still fits a 320pt phone without being cut to "Inca K…".

export default function CartList({ lines, setLines, onCobrar, onClear }: {
  lines: Line[];
  setLines: React.Dispatch<React.SetStateAction<Line[]>>;
  onCobrar: () => void;
  onClear: () => void;
}) {
  const total = round2(lines.reduce((a, l) => a + l.qty * l.unitPrice, 0));
  const count = lines.reduce((a, l) => a + l.qty, 0);

  const step = (key: string | number, delta: number) => setLines((prev) => prev.flatMap((l) => {
    if (lineKey(l) !== key) return [l];
    const qty = round2(l.qty + delta);
    return qty <= 0 ? [] : [{ ...l, qty }];
  }));

  return (
    <div className="rounded-3xl border border-border bg-surface p-4 shadow-[var(--shadow-card)]">
      <div className="mb-1 flex items-center justify-between">
        <p className="text-sm font-semibold text-fg">
          Venta actual{count > 0 && <span className="ml-1.5 font-normal text-muted">· {count} artículo{count === 1 ? '' : 's'}</span>}
        </p>
        {lines.length > 0 && (
          <button onClick={onClear} className="rounded-full px-2.5 py-1 text-xs text-subtle transition hover:bg-danger/10 hover:text-danger">Vaciar</button>
        )}
      </div>

      {lines.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand/10 text-brand"><ScanLine size={22} /></span>
          <p className="text-sm font-medium text-fg">Busca o escanea un producto</p>
          <p className="max-w-[16rem] text-xs text-muted">Toca la barra de búsqueda para ver todo tu catálogo, o usa la cámara.</p>
        </div>
      ) : (
        <div className="divide-y divide-border">
          <AnimatePresence initial={false}>
            {lines.map((l) => {
              const key = lineKey(l);
              return (
                <motion.div key={key} layout
                  initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  className="overflow-hidden"
                >
                  <div className="py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 text-[15px] font-medium leading-snug text-fg">
                        <span className="tabular text-brand">{l.qty}×</span> {l.name}
                      </p>
                      <span className="tabular shrink-0 text-[15px] font-semibold text-fg">{money(l.qty * l.unitPrice)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="tabular text-xs text-muted">{money(l.unitPrice)} c/u</span>
                      <div className="flex items-center gap-1">
                        <button onClick={() => step(key, -1)} aria-label={l.qty <= 1 ? 'Quitar' : 'Uno menos'}
                          className={cn('grid h-9 w-9 place-items-center rounded-xl border transition active:scale-95',
                            l.qty <= 1 ? 'border-danger/25 text-danger hover:bg-danger/10' : 'border-border text-muted hover:text-fg')}>
                          {l.qty <= 1 ? <Trash2 size={15} /> : <Minus size={15} />}
                        </button>
                        <span className="tabular w-8 text-center text-[15px] font-semibold text-fg">{l.qty}</span>
                        <button onClick={() => step(key, +1)} aria-label="Uno más"
                          className="grid h-9 w-9 place-items-center rounded-xl border border-border text-muted transition hover:text-fg active:scale-95">
                          <Plus size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      <div className="mt-2 flex items-baseline justify-between border-t-2 border-dashed border-border pt-3">
        <span className="text-sm font-semibold uppercase tracking-wide text-muted">Total</span>
        <motion.span key={total} initial={{ opacity: 0.4, y: -4 }} animate={{ opacity: 1, y: 0 }}
          className="tabular text-3xl font-semibold tracking-tight text-fg">{money(total)}</motion.span>
      </div>

      {/* Desktop only — on a phone the floating Cobrar bar does this job and
          stays reachable while the list scrolls. */}
      <button onClick={onCobrar} disabled={lines.length === 0}
        className="mt-4 hidden h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-base font-semibold text-white shadow-[var(--shadow-card)] transition hover:bg-brand-strong active:scale-[.99] disabled:cursor-not-allowed disabled:opacity-40 lg:flex">
        Cobrar <ArrowRight size={18} />
      </button>
    </div>
  );
}
