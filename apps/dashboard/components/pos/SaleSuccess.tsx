'use client';

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import Confetti from './Confetti';
import { money, prefersReducedMotion } from './types';

// "Venta registrada" — the last screen of the sketch. WABOS indigo, a smiley
// that draws itself (and blinks once), the amount, and the change if they paid
// cash. It stays up until the cashier taps "Nueva venta": the vuelto is the one
// number they still need to read off this screen.

export interface SaleResult { total: number; methodLabel: string; change: number | null; count: number; discount: number }

export default function SaleSuccess({ result, onNew }: { result: SaleResult; onNew: () => void }) {
  const faceRef = useRef<HTMLDivElement>(null);
  const still = prefersReducedMotion();

  useEffect(() => { navigator.vibrate?.(30); }, []);

  const spring = { type: 'spring', stiffness: 420, damping: 18 } as const;

  return (
    <div
      className="relative flex h-full flex-col items-center overflow-hidden px-6 text-center text-white"
      style={{
        background: 'radial-gradient(120% 75% at 50% 32%, #8576ff 0%, #5b4bff 46%, #3a2bd1 100%)',
        paddingTop: 'max(env(safe-area-inset-top), 1.25rem)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 1.25rem)',
      }}
    >
      <div className="flex items-center gap-2 pt-2 opacity-90">
        <img src="/logo.png" alt="" width={22} height={22} className="h-[22px] w-[22px] rounded-md" />
        <span className="text-sm font-semibold tracking-tight">WABOS</span>
      </div>

      <div className="flex w-full flex-1 flex-col items-center justify-center">
        <div className="relative grid place-items-center">
          {/* Two soft rings expanding behind the face. */}
          {!still && [0, 1].map((i) => (
            <motion.span key={i} className="absolute h-36 w-36 rounded-full border-2 border-white/40"
              initial={{ scale: 0.6, opacity: 0.8 }} animate={{ scale: 2.1, opacity: 0 }}
              transition={{ duration: 1.6, delay: 0.15 + i * 0.35, ease: 'easeOut' }} />
          ))}
          <motion.div
            ref={faceRef}
            initial={still ? false : { scale: 0, rotate: -25 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={spring}
            className="relative grid h-36 w-36 place-items-center rounded-full bg-white shadow-[0_24px_60px_-12px_rgba(20,10,120,.65)]"
          >
            <svg viewBox="0 0 100 100" className="h-24 w-24" aria-hidden>
              {[36, 64].map((cx, i) => (
                // Pop in, then one blink a moment later.
                <motion.ellipse key={cx} cx={cx} cy={40} rx={5.5} ry={6.5} fill="#5b4bff"
                  initial={still ? false : { scale: 0 }}
                  animate={still ? { scale: 1 } : { scale: [0, 1.2, 1], scaleY: [1, 1, 0.12, 1] }}
                  transition={{
                    scale: { duration: 0.35, delay: 0.3 + i * 0.05 },
                    scaleY: { duration: 0.32, delay: 1.6, times: [0, 0.3, 0.55, 1] },
                  }} />
              ))}
              <motion.path d="M28 58 Q50 80 72 58" fill="none" stroke="#5b4bff" strokeWidth={7} strokeLinecap="round"
                initial={still ? false : { pathLength: 0 }} animate={{ pathLength: 1 }}
                transition={{ duration: 0.45, delay: 0.45, ease: 'easeOut' }} />
            </svg>
          </motion.div>
        </div>

        <motion.h2 initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}
          className="mt-9 text-[2rem] font-semibold leading-tight tracking-tight">
          ¡Venta registrada!
        </motion.h2>
        <motion.p initial={still ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.45 }}
          className="mt-2 text-base text-white/85">
          <span className="tabular font-semibold text-white">{money(result.total)}</span> · {result.methodLabel}
          <span className="block text-sm text-white/65">
            {result.count} artículo{result.count === 1 ? '' : 's'}{result.discount > 0 ? ` · descuento ${money(result.discount)}` : ''}
          </span>
        </motion.p>

        {result.change !== null && result.change > 0 && (
          <motion.div initial={still ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.6, ...spring }}
            className="mt-6 rounded-3xl bg-white/15 px-7 py-3.5 ring-1 ring-white/30 backdrop-blur-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/75">Vuelto</p>
            <p className="tabular text-4xl font-semibold tracking-tight">{money(result.change)}</p>
          </motion.div>
        )}
      </div>

      <motion.button
        initial={still ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7 }}
        onClick={onNew}
        autoFocus
        className="flex h-14 w-full max-w-sm items-center justify-center gap-2 rounded-2xl bg-white text-base font-semibold text-[#4a3ae0] shadow-[0_12px_30px_-10px_rgba(20,10,120,.6)] transition active:scale-[.98]"
      >
        Nueva venta <ArrowRight size={18} />
      </motion.button>

      <Confetti originRef={faceRef} />
    </div>
  );
}
