'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft, SendHorizontal, Shirt, Sparkles } from 'lucide-react';
import { cn } from '@/lib/cn';
import { POP, MORPH, useSequence } from './useSequence';

// Beats, ms after the scene becomes active (film v4, 4.2–7.5 s).
const BEATS = [250, 900, 1750, 2350, 3300, 4000];

/**
 * Chapter 1 — the Empleado IA answering inside the app, as in the film:
 * question → typing → indigo AI reply → product card → "¡Me llevo 2!" → the
 * customer's payment capture, which is where chapter 2 picks up.
 */
export function ChatScene({
  active, instant, layoutId, className,
}: {
  active: boolean;
  instant?: boolean;
  /** Only on the desktop stage: lets the capture grow into the next scene's card. */
  layoutId?: string;
  className?: string;
}) {
  const step = useSequence(active, BEATS, instant);

  return (
    <div className={cn('phone w-[292px] shrink-0', className)}>
      <div className="screen flex h-[600px] flex-col">
        {/* status bar + header */}
        <div className="flex items-center justify-between px-6 pt-3 text-[11px] font-semibold text-fg">
          <span className="tabular">23:47</span>
          <span className="h-[22px] w-[84px] rounded-full bg-fg" />
          <span className="flex items-center gap-0.5" aria-hidden>
            <i className="block h-2 w-[3px] rounded-sm bg-fg" />
            <i className="block h-2.5 w-[3px] rounded-sm bg-fg" />
            <i className="ml-1 block h-[9px] w-[18px] rounded-[3px] border border-fg p-[1px]"><i className="block h-full w-3/4 rounded-[1px] bg-fg" /></i>
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2 border-b border-border px-3 pb-2.5">
          <ChevronLeft size={16} className="text-muted" />
          <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-soft text-[12px] font-bold text-brand">A</span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[13px] font-semibold text-fg">Andrea</div>
            <div className="text-[10.5px] text-muted">WhatsApp</div>
          </div>
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[9.5px] font-semibold text-brand">● IA activa</span>
        </div>

        {/* thread */}
        <div className="flex flex-1 flex-col gap-2 overflow-hidden px-3 py-3 text-[12px] leading-snug">
          <AnimatePresence initial={false}>
            {step >= 1 && (
              <motion.div key="q" {...POP} className="max-w-[78%] self-start rounded-2xl rounded-tl-md bg-surface-2 px-3 py-2 text-fg">
                ¿Tienes la polera en M?
                <span className="ml-2 text-[9.5px] text-subtle">23:47</span>
              </motion.div>
            )}
            {step === 2 && (
              <motion.div key="typing" {...POP} exit={{ opacity: 0, transition: { duration: 0.15 } }} className="flex gap-1 self-end rounded-2xl rounded-tr-md bg-brand px-3 py-2.5">
                {[0, 1, 2].map((d) => (
                  <motion.i
                    key={d}
                    className="block h-1.5 w-1.5 rounded-full bg-white/80"
                    animate={{ y: [0, -3, 0] }}
                    transition={{ duration: 0.6, repeat: Infinity, delay: d * 0.12 }}
                  />
                ))}
              </motion.div>
            )}
            {step >= 3 && (
              <motion.div key="a" {...POP} className="flex max-w-[82%] flex-col items-end self-end">
                <span className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold text-brand">
                  <Sparkles size={10} /> Empleado IA · respondió al toque
                </span>
                <span className="rounded-2xl rounded-tr-md bg-brand px-3 py-2 text-white">
                  ¡Hola Andrea! Sí, la talla M está disponible.
                </span>
              </motion.div>
            )}
            {step >= 4 && (
              <motion.div key="card" {...POP} className="w-[172px] self-end overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)]">
                <div className="grid h-[86px] place-items-center bg-brand-soft">
                  <Shirt size={44} strokeWidth={1.4} className="text-brand/60" />
                </div>
                <div className="px-2.5 py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-fg">Polera Oversize</span>
                    <span className="tabular text-[11.5px] font-bold text-brand">S/ 45.00</span>
                  </div>
                  <div className="text-[10px] text-muted">Disponible</div>
                  <div className="mt-1.5 rounded-md bg-brand-soft py-1 text-center text-[10.5px] font-semibold text-brand">Comprar</div>
                </div>
              </motion.div>
            )}
            {step >= 5 && (
              <motion.div key="yes" {...POP} className="self-start rounded-2xl rounded-tl-md bg-surface-2 px-3 py-2 text-fg">
                ¡Me llevo 2!
              </motion.div>
            )}
            {step >= 6 && (
              <motion.div
                key="capture"
                layoutId={layoutId}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...MORPH, opacity: { duration: 0.3 } }}
                style={{ borderRadius: 14 }}
                className="w-[124px] self-start overflow-hidden border border-border bg-surface shadow-[var(--shadow-card)]"
              >
                <motion.div layout="position" className="p-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="grid h-4 w-4 place-items-center rounded-full bg-success text-[7px] font-bold text-white">S/</span>
                    <span className="text-[9px] font-semibold text-muted">Pago enviado</span>
                  </div>
                  <div className="tabular mt-1 text-[17px] font-extrabold tracking-tight text-fg">S/ 90.00</div>
                  <div className="mt-1 space-y-1">
                    <i className="block h-1 w-full rounded bg-surface-3" />
                    <i className="block h-1 w-3/4 rounded bg-surface-3" />
                    <i className="block h-1 w-1/2 rounded bg-surface-3" />
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* composer */}
        <div className="flex items-center gap-2 border-t border-border px-3 py-2.5">
          <span className="flex-1 rounded-full bg-surface-2 px-3 py-1.5 text-[11px] text-subtle">Escribe un mensaje</span>
          <span className="grid h-7 w-7 place-items-center rounded-full bg-brand text-white"><SendHorizontal size={13} /></span>
        </div>
      </div>
    </div>
  );
}
