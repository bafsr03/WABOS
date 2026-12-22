'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Check, LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MORPH, useSequence } from './useSequence';

const ROWS: [string, string][] = [
  ['Monto', 'S/ 90.00'],
  ['Operación', '04812733'],
  ['Fecha', '22/12 · 23:49'],
  ['Destino', 'Boutique Lima'],
];
// One check per row, then the verdict (film v4, 8.6–11.4 s).
const BEATS = [700, 1050, 1400, 1750, 2400];

/** Chapter 2 — the capture, checked field by field against the real notification. */
export function VerifyCard({
  active, instant, layoutId, className,
}: { active: boolean; instant?: boolean; layoutId?: string; className?: string }) {
  const step = useSequence(active, BEATS, instant);
  const verified = step >= 5;

  return (
    <motion.div
      layoutId={layoutId}
      transition={MORPH}
      style={{ borderRadius: 22 }}
      className={cn('w-full max-w-[380px] overflow-hidden border border-border bg-surface shadow-[var(--shadow-float)]', className)}
    >
      <motion.div layout="position" className="p-6 sm:p-7">
        <div className="flex items-center justify-between text-[13px]">
          <span className="flex items-center gap-2 font-semibold text-fg">
            <span className="h-2 w-2 rounded-full bg-brand" /> Pago recibido
          </span>
          <span className="tabular text-muted">22 dic · 23:49</span>
        </div>
        <div className="tabular mt-3 text-[2.6rem] font-extrabold leading-none tracking-[-0.04em] text-fg">S/ 90.00</div>
        <div className="mt-2 text-[13px] text-muted">De Andrea Q. · Pedido #0128</div>

        <div className="mt-5 divide-y divide-border border-t border-border">
          {ROWS.map(([k, v], i) => (
            <div key={k} className="flex items-center justify-between py-2.5 text-[14px]">
              <span className="text-muted">{k}</span>
              <span className="flex items-center gap-2.5 font-semibold text-fg">
                <span className="tabular">{v}</span>
                <span className="grid h-5 w-5 place-items-center">
                  <AnimatePresence>
                    {step > i && (
                      <motion.span
                        initial={{ scale: 0.3, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 420, damping: 18 }}
                        className="grid h-5 w-5 place-items-center rounded-full bg-success text-white"
                      >
                        <Check size={12} strokeWidth={3} />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
              </span>
            </div>
          ))}
        </div>

        <div
          className={cn(
            'mt-4 flex items-center gap-2 rounded-full px-4 py-2.5 text-[13px] font-semibold transition-colors duration-300',
            verified ? 'bg-success-soft text-success' : 'bg-surface-2 text-muted',
          )}
          aria-live="polite"
        >
          {verified ? (
            <motion.span initial={{ scale: 0.4 }} animate={{ scale: 1 }} className="grid h-5 w-5 place-items-center rounded-full bg-success text-white">
              <Check size={12} strokeWidth={3} />
            </motion.span>
          ) : (
            <LoaderCircle size={16} className="spin text-brand" />
          )}
          {verified ? 'Verificado con la notificación real' : 'Verificando con la notificación…'}
        </div>
      </motion.div>
    </motion.div>
  );
}
