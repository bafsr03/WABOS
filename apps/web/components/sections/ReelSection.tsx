import { ArrowRight } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { FILM_V2 } from '@/lib/films';
import { Container, btnClass } from '../ui';
import { DemoButton } from '../DemoButton';
import { FilmPlayer } from '../film/FilmPlayer';
import { Reveal } from '../Reveal';

/**
 * The page's one saturated surface: the v2 reel on its own indigo band, the
 * way it runs in a feed. Three words, the film's own summary lines.
 */
const WORDS = [
  ['Vende.', 'Tu IA responde con tu catálogo.'],
  ['Cobra.', 'Cada pago, verificado.'],
  ['Cuadra.', 'Caja y stock al día.'],
] as const;

export function ReelSection() {
  return (
    <section className="relative overflow-hidden bg-brand text-white">
      <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 h-[36rem] w-[36rem] rounded-full bg-[radial-gradient(closest-side,rgb(255_255_255/0.14),transparent)]" />
      <Container className="relative py-20 lg:py-28">
        <div className="grid items-center gap-14 lg:grid-cols-[1fr_340px] lg:gap-24">
          <div>
            <Reveal>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-white/70">En 15 segundos</p>
            </Reveal>
            <h2 className="sr-only">Vende. Cobra. Cuadra.</h2>
            <div className="mt-6 space-y-5">
              {WORDS.map(([w, line], i) => (
                <Reveal key={w} delay={0.06 * i}>
                  <p>
                    <span className="block text-6xl font-extrabold leading-[0.95] tracking-[-0.05em] sm:text-7xl lg:text-8xl">{w}</span>
                    <span className="mt-2 block text-lg text-white/75">{line}</span>
                  </p>
                </Reveal>
              ))}
            </div>
            <Reveal delay={0.2}>
              <div className="mt-10 flex flex-col gap-3 sm:flex-row">
                <a href={REGISTER_URL} data-placement="reel" className={btnClass('secondary', 'xl', 'w-full border-transparent bg-white text-brand hover:bg-white/90 sm:w-auto')}>
                  Empieza gratis <ArrowRight size={16} />
                </a>
                <DemoButton placement="reel" className="w-full sm:w-auto" />
              </div>
            </Reveal>
          </div>

          <Reveal delay={0.1} className="mx-auto w-[min(100%,330px)]">
            <div className="phone !bg-[#0b0b10] shadow-[0_40px_90px_-30px_rgba(10,6,60,0.65)]">
              <div className="screen">
                <FilmPlayer film={FILM_V2} controlsClassName="bottom-4 left-1/2 -translate-x-1/2" />
              </div>
            </div>
          </Reveal>
        </div>
      </Container>
    </section>
  );
}
