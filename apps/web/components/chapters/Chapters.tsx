'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Container, Eyebrow } from '../ui';
import { RiseHeadline } from '../motion/RiseHeadline';
import { ChatScene } from './ChatScene';
import { VerifyCard } from './VerifyCard';
import { CajaPanel } from './CajaPanel';

/**
 * The v4 film's three beats, rebuilt as the page's main section. The copy is
 * the film's own (content/motion/anuncio-wabos-v4/assets/brief.json), so the
 * ad and the page say the same thing in the same words.
 *
 * Desktop: the text scrolls, the stage stays put, and one card travels between
 * scenes — the customer's capture grows into the verification card, which
 * becomes the day's register. That is the motion skill's rule: every handoff
 * shares a position, so the eye never has to jump.
 * Mobile: each chapter is text then scene, and the scene plays as it arrives.
 */

type Chapter = {
  key: string;
  kicker: string;
  eyebrow: string;
  lines: [string, string];
  body: string;
  facts?: string[];
  steps?: string[];
  note?: string;
};

const CHAPTERS: Chapter[] = [
  {
    key: 'ia',
    kicker: 'Son las 23:47 y siguen escribiendo.',
    eyebrow: 'Empleado IA',
    lines: ['Responde', 'en segundos.'],
    body: 'Contesta con tu catálogo, de día y de noche.',
    facts: [
      'Responde solo con lo que hay en tu catálogo y en tus respuestas guardadas.',
      'Cuando algo se sale del libreto, te pasa el chat en vez de improvisar.',
      'Tú decides en qué chats contesta: un interruptor por conversación.',
    ],
  },
  {
    key: 'cobros',
    kicker: 'Te mandan capturas que no son.',
    eyebrow: 'Cobros verificados',
    lines: ['Cobra', 'sin dudas.'],
    body: 'Cada captura se compara con la notificación real del pago.',
    steps: [
      'Llega la captura por WhatsApp, como siempre.',
      'La IA lee monto, operación, fecha y destino.',
      'Se cruza con la notificación real de tu banco o billetera.',
    ],
    note: 'Si algo no calza, el pago pasa a tu cola de revisión con el motivo. WABOS nunca rechaza un pago por su cuenta.',
  },
  {
    key: 'caja',
    kicker: 'Cierras el día contando billetes y capturas.',
    eyebrow: 'Caja y stock',
    lines: ['Cuadra tu caja', 'al céntimo.'],
    body: 'Ventas, stock y cierre de caja en un solo lugar.',
    facts: [
      'Cada venta descuenta el stock y queda en el kardex.',
      'Apertura y cierre de caja, con efectivo y billeteras por separado.',
      'Te avisa qué reponer antes de que se acabe.',
    ],
  },
];

const SCENE_LABEL = [
  'Simulación: el Empleado IA responde a una clienta con la ficha del producto y ella envía la captura de su pago.',
  'Simulación: la captura de un pago de S/ 90.00 verificada campo por campo con la notificación real.',
  'Simulación: la caja del día suma S/ 1,284.00 y se cierra cuadrada; el stock de la polera baja de 12 a 10.',
];

function ChapterText({ c, index, headingAs = 'h2' }: { c: Chapter; index: number; headingAs?: 'h2' | 'h3' }) {
  return (
    <div className="max-w-md">
      <p className="text-[15px] text-muted">{c.kicker}</p>
      <div className="mt-7 flex items-center gap-3">
        <span className="tabular text-xs font-bold text-subtle">0{index + 1}</span>
        <span className="h-px w-6 bg-border-strong" />
        <Eyebrow>{c.eyebrow}</Eyebrow>
      </div>
      <RiseHeadline
        as={headingAs}
        lines={c.lines}
        className="mt-4 text-[2.7rem] font-extrabold leading-[1.02] tracking-[-0.045em] text-fg sm:text-6xl"
      />
      <p className="mt-5 text-lg leading-relaxed text-muted">{c.body}</p>

      {c.facts && (
        <ul className="mt-7 space-y-3">
          {c.facts.map((f) => (
            <li key={f} className="flex gap-3 text-[15px] leading-relaxed text-fg/85">
              <Check size={16} strokeWidth={2.6} className="mt-1 shrink-0 text-brand" />
              {f}
            </li>
          ))}
        </ul>
      )}

      {c.steps && (
        <div className="mt-7">
          <p className="text-sm font-semibold text-fg">¿Cómo lo sabe?</p>
          <ol className="mt-3 space-y-3">
            {c.steps.map((s, i) => (
              <li key={s} className="flex gap-3 text-[15px] leading-relaxed text-fg/85">
                <span className="tabular grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[11px] font-bold text-brand">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          {c.note && <p className="mt-5 border-l-2 border-success pl-4 text-sm leading-relaxed text-muted">{c.note}</p>}
        </div>
      )}
    </div>
  );
}

function Scene({ index, active, instant, layoutId }: { index: number; active: boolean; instant?: boolean; layoutId?: string }) {
  if (index === 0) return <ChatScene active={active} instant={instant} layoutId={layoutId} />;
  if (index === 1) return <VerifyCard active={active} instant={instant} layoutId={layoutId} />;
  return <CajaPanel active={active} instant={instant} layoutId={layoutId} />;
}

/** Desktop: sticky stage, the text column decides which scene is on. */
function StickyChapters() {
  const [current, setCurrent] = useState(0);
  const [prev, setPrev] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const blocks = blockRefs.current.filter(Boolean) as HTMLDivElement[];
    // A chapter is "on" while it crosses the middle band of the viewport.
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const i = blocks.indexOf(e.target as HTMLDivElement);
          setCurrent((c) => { if (c !== i) setPrev(c); return i; });
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    blocks.forEach((b) => io.observe(b));

    const seen = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.05 });
    if (sectionRef.current) seen.observe(sectionRef.current);
    return () => { io.disconnect(); seen.disconnect(); };
  }, []);

  return (
    <div ref={sectionRef} className="grid grid-cols-[1fr_1.05fr] gap-16">
      <div>
        {CHAPTERS.map((c, i) => (
          <div
            key={c.key}
            id={c.key === 'cobros' ? 'cobros' : undefined}
            ref={(el) => { blockRefs.current[i] = el; }}
            className="flex min-h-[92vh] scroll-mt-24 items-center py-16"
          >
            <ChapterText c={c} index={i} />
          </div>
        ))}
      </div>

      <div className="relative">
        <div className="sticky top-[calc(50vh-330px)] h-[660px]">
          {/* the scene's own soft light, as in the film */}
          <div aria-hidden className="absolute inset-6 -z-10 rounded-[3rem] bg-[radial-gradient(closest-side,rgb(91_75_255/0.10),transparent)]" />
          <div role="img" aria-label={SCENE_LABEL[current]} className="relative h-full">
            <LayoutGroup id="chapters">
              <AnimatePresence initial={false}>
                <motion.div
                  key={current}
                  className="absolute inset-0 grid place-items-center"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.35, delay: 0.1 } }}
                  exit={{ opacity: 0, transition: { duration: 0.3 } }}
                >
                  <Scene index={current} active={onScreen} instant={current < prev} layoutId="stage-card" />
                </motion.div>
              </AnimatePresence>
            </LayoutGroup>
          </div>
          {/* progress */}
          <div className="absolute -right-2 top-1/2 flex -translate-y-1/2 flex-col gap-2" aria-hidden>
            {CHAPTERS.map((c, i) => (
              <span key={c.key} className={cn('h-8 w-1 rounded-full transition-colors duration-300', i === current ? 'bg-brand' : 'bg-border-strong')} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Mobile: text, then its scene, playing once it scrolls in. */
function StackedChapter({ c, index }: { c: Chapter; index: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setActive(true); io.disconnect(); } }, { threshold: 0.35 });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);

  return (
    <div id={c.key === 'cobros' ? 'cobros-m' : undefined} className="py-14 first:pt-4">
      <ChapterText c={c} index={index} />
      <div ref={ref} role="img" aria-label={SCENE_LABEL[index]} className="mt-10 flex justify-center pb-4">
        <Scene index={index} active={active} />
      </div>
    </div>
  );
}

export function Chapters() {
  return (
    <section aria-label="Cómo funciona WABOS" className="relative py-12 lg:py-8">
      <Container>
        <div className="hidden lg:block"><StickyChapters /></div>
        <div className="lg:hidden">
          {CHAPTERS.map((c, i) => <StackedChapter key={c.key} c={c} index={i} />)}
        </div>
        <p className="pb-6 text-center text-xs text-subtle">Simulación · nombres y cifras ilustrativos</p>
      </Container>
    </section>
  );
}
