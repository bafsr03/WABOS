import { ArrowRight, Check } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { HOME_FAQS } from '@/lib/faqs';
import { FILM_V4 } from '@/lib/films';
import { graph, softwareApplicationSchema, faqSchema } from '@/lib/seo';
import { JsonLd } from '@/components/seo/JsonLd';
import { Container, Button, Eyebrow, Backdrop } from '@/components/ui';
import { DemoButton } from '@/components/DemoButton';
import { RiseHeadline } from '@/components/motion/RiseHeadline';
import { FilmPlayer } from '@/components/film/FilmPlayer';
import { Chapters } from '@/components/chapters/Chapters';
import { FAQ, CartaSection, CTASection, ReelSection, SetupSteps, TrustBand, PricingTeaser } from '@/components/sections';

/**
 * The landing page is the launch film, continued.
 *
 * Someone who taps the Facebook ad should land on what they just watched: the
 * same off-white light, the same heavy Inter, the same indigo last line, the
 * same three beats in the same words. So the page runs in the film's order:
 *
 *   1 · Hero       — the tagline as the headline, the v4 film right under it
 *   2 · Carta      — where a shop starts, with nothing to connect
 *   3 · Chapters   — the film's three beats as live, scroll-driven scenes
 *   4 · Reel       — the v2 vertical cut, the page's one saturated band
 *   5 · Setup      — four steps, the last one optional
 *   6 · Trust      — built for Peru, nothing locks you in
 *   7 · Price + FAQ
 *   8 · End card   — the film's last frame
 *
 * Each module is described in exactly one place; /features carries the specs.
 */
export default function Home() {
  return (
    <>
      <JsonLd data={graph(softwareApplicationSchema(), faqSchema(HOME_FAQS))} />

      {/* 1 · Hero */}
      <section className="relative isolate overflow-hidden">
        <Backdrop />
        <Container className="pb-16 pt-12 sm:pt-16 lg:pb-24 lg:pt-20">
          <div className="mx-auto max-w-4xl text-center">
            <Eyebrow className="hero-in [--d:0s]">Tu tienda en WhatsApp</Eyebrow>
            <RiseHeadline
              as="h1"
              onMount
              delay={0.08}
              lines={['Vende, cobra y cuadra tu caja', 'en WhatsApp.']}
              className="mt-5 text-balance text-[2.6rem] leading-[1.02] tracking-[-0.05em] text-fg sm:text-6xl lg:text-[5.4rem]"
            />
            <p className="hero-in mx-auto mt-7 max-w-2xl text-pretty text-lg leading-relaxed text-muted [--d:.45s] sm:text-xl">
              Publica tu carta, recibe los pedidos en el WhatsApp que ya usas y cierra el día con la caja y
              el stock cuadrados. Cuando quieras, una IA contesta por ti y revisa cada captura de pago.
            </p>
            <div className="hero-in mt-9 flex flex-col items-center justify-center gap-3 [--d:.55s] sm:flex-row">
              <Button href={REGISTER_URL} size="xl" className="w-full sm:w-auto">
                Empieza gratis <ArrowRight size={16} />
              </Button>
              <DemoButton placement="hero" className="w-full sm:w-auto" />
            </div>
            <ul className="hero-in mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm text-muted [--d:.65s]">
              {['Gratis para empezar', 'Sin tarjeta', 'Sin apps para tus clientes'].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check size={14} strokeWidth={2.6} className="text-brand" /> {t}
                </li>
              ))}
            </ul>
          </div>

          <div className="hero-lift mx-auto mt-12 max-w-5xl [--d:.35s] lg:mt-14">
            <FilmPlayer
              film={FILM_V4}
              priority
              className="rounded-[1.25rem] border border-border shadow-[var(--shadow-float)] sm:rounded-[1.75rem]"
            />
          </div>
        </Container>
      </section>

      {/* 2 · The carta */}
      <CartaSection />

      {/* 3 · The film's three beats, live */}
      <Chapters />

      {/* 4 · The vertical cut */}
      <ReelSection />

      {/* 5 · Setup */}
      <SetupSteps />

      {/* 6 · Trust */}
      <TrustBand />

      {/* 7 · Price strip + FAQ */}
      <section className="border-t border-border bg-bg-tint">
        <PricingTeaser />
        <Container className="pb-20 pt-16 lg:pb-28">
          <FAQ items={HOME_FAQS} center title="Lo que casi siempre nos preguntan" />
        </Container>
      </section>

      {/* 8 · End card */}
      <CTASection />
    </>
  );
}
