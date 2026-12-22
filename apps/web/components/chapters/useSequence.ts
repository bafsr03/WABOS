'use client';

import { useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

/**
 * Steps a scene through its beats, like the films' timelines: `times` are
 * milliseconds after activation; the hook returns how many beats have landed.
 *
 * - `instant` jumps straight to the end (scrolling BACK into a scene should
 *   show it finished, not replay it).
 * - Reduced motion always shows the end state.
 */
export function useSequence(active: boolean, times: number[], instant = false): number {
  const reduced = useReducedMotion();
  // The initial state must not depend on `reduced`: the server can't know it,
  // and a different first render would break hydration. The effect catches up.
  const [step, setStep] = useState(instant ? times.length : 0);

  useEffect(() => {
    if (instant || reduced) { setStep(times.length); return; }
    if (!active) return;
    const ids = times.map((t, i) => window.setTimeout(() => setStep(i + 1), t));
    return () => ids.forEach(clearTimeout);
    // `times` is a module constant at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, instant, reduced]);

  return step;
}

/** The films' card entrance: rise + settle, ease-out-quart. */
export const POP = {
  initial: { opacity: 0, y: 14, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { duration: 0.5, ease: [0.25, 1, 0.5, 1] as const },
};

/** The handoff between scenes: one curve for position, size and radius. */
export const MORPH = { type: 'spring' as const, stiffness: 170, damping: 24, mass: 0.9 };
