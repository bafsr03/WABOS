'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useReducedMotion } from 'framer-motion';
import { Check, Package } from 'lucide-react';
import { cn } from '@/lib/cn';
import { MORPH, POP, useSequence } from './useSequence';

const TOTAL = 1284;
const BARS = [34, 48, 41, 66, 55, 80, 61, 72, 100];
const HOURS = ['10', '11', '12', '13', '14', '15', '16', '17', '18'];
// split rows → cursor in → press → caja cuadrada → stock chip (film v4, 11.4–15 s).
const BEATS = [1300, 1900, 2700, 2900, 3400];

const money = (v: number) => 'S/ ' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Chapter 3 — the day's register, closed with one tap, stock already updated. */
export function CajaPanel({
  active, instant, layoutId, className,
}: { active: boolean; instant?: boolean; layoutId?: string; className?: string }) {
  const step = useSequence(active, BEATS, instant);
  const reduced = useReducedMotion();
  const totalRef = useRef<HTMLSpanElement>(null);
  // Decided after mount (the server can't know `reduced`), so hydration matches.
  const [counted, setCounted] = useState(Boolean(instant));
  useEffect(() => { if (instant || reduced) setCounted(true); }, [instant, reduced]);

  // Count the day's total up, writing to the node (no 60 fps re-renders).
  useEffect(() => {
    const el = totalRef.current;
    if (!el || !active || counted) return;
    el.textContent = money(0);
    const c = animate(0, TOTAL, { duration: 1.3, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => { el.textContent = money(v); } });
    return () => c.stop();
  }, [active, counted]);

  const pressed = step >= 4;

  return (
    <div className={cn('relative w-full max-w-[420px]', className)}>
      <motion.div
        layoutId={layoutId}
        transition={MORPH}
        style={{ borderRadius: 22 }}
        className="overflow-hidden border border-border bg-surface shadow-[var(--shadow-float)]"
      >
        <motion.div layout="position" className="p-6 sm:p-7">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-bold text-fg">Caja del día</span>
            <span className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-muted">Hoy</span>
          </div>
          <div className="tabular mt-3 text-[2.4rem] font-extrabold leading-none tracking-[-0.04em] text-fg">
            {/* Always rendered as the final value (right for crawlers and no-JS);
                the effect rewinds it to zero and counts up. */}
            <span ref={totalRef}>{money(TOTAL)}</span>
          </div>
          <div className="mt-2 text-[13px] text-muted">28 ventas · ticket promedio S/ 45.86</div>

          <div className="mt-5 flex h-[92px] items-end gap-2" aria-hidden>
            {BARS.map((h, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
                <motion.div
                  className={cn('w-full rounded-[5px]', i === BARS.length - 1 ? 'bg-brand' : 'bg-[#dcd8ff]')}
                  initial={false}
                  animate={{ height: active || counted ? `${h * 0.72}px` : '4px' }}
                  transition={counted ? { duration: 0 } : { duration: 0.7, delay: 0.15 + i * 0.06, ease: [0.25, 1, 0.5, 1] }}
                />
                <span className="text-[9px] text-subtle">{HOURS[i]}</span>
              </div>
            ))}
          </div>

          <motion.div
            initial={false}
            animate={{ opacity: step >= 1 ? 1 : 0, y: step >= 1 ? 0 : 6 }}
            transition={{ duration: 0.4 }}
            className="mt-4 divide-y divide-border border-t border-border text-[13.5px]"
          >
            <div className="flex justify-between py-2.5"><span className="text-muted">Efectivo</span><span className="tabular font-semibold text-fg">S/ 540.00</span></div>
            <div className="flex justify-between py-2.5"><span className="text-muted">Transferencias y billeteras</span><span className="tabular font-semibold text-fg">S/ 744.00</span></div>
          </motion.div>

          <div className="relative mt-3">
            <motion.div
              animate={{ scale: step === 3 ? 0.97 : 1 }}
              transition={{ duration: 0.12 }}
              className={cn(
                'flex h-11 items-center justify-center gap-2 rounded-xl text-[14px] font-semibold text-white transition-colors duration-300',
                pressed ? 'bg-success' : 'bg-brand',
              )}
              aria-live="polite"
            >
              {pressed ? <><Check size={16} strokeWidth={3} /> Caja cuadrada · diferencia S/ 0.00</> : 'Cerrar caja'}
            </motion.div>

            {/* the films' cursor: glides in, presses, leaves */}
            <AnimatePresence>
              {step >= 2 && step < 5 && !instant && (
                <motion.svg
                  key="cursor"
                  width="22" height="22" viewBox="0 0 24 24" aria-hidden
                  className="pointer-events-none absolute z-10 drop-shadow"
                  initial={{ left: '92%', top: 70, opacity: 0 }}
                  animate={{ left: '56%', top: 18, opacity: 1, scale: step === 3 ? 0.85 : 1 }}
                  exit={{ left: '80%', top: 60, opacity: 0, transition: { duration: 0.5 } }}
                  transition={{ duration: 0.7, ease: [0.65, 0, 0.25, 1] }}
                >
                  <path d="M4 2.5 19 13l-6.6 1.2 3.7 6.9-2.6 1.3-3.6-7L5 19.5z" fill="#0b0b0f" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
                </motion.svg>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </motion.div>

      {/* the stock chip that falls out of the sale */}
      <AnimatePresence>
        {step >= 5 && (
          <motion.div
            key="stock"
            {...POP}
            className="absolute -bottom-5 left-4 flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-2 text-[12.5px] font-medium text-fg shadow-[var(--shadow-lg)] sm:-left-6"
          >
            <span className="grid h-5 w-5 place-items-center rounded-md bg-brand-soft text-brand"><Package size={12} /></span>
            Polera Oversize · stock <span className="tabular">12 → 10</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
