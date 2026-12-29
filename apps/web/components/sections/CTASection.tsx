import { ArrowRight } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { Container, Button, Backdrop } from '../ui';
import { DemoButton } from '../DemoButton';
import { RiseHeadline } from '../motion/RiseHeadline';

/**
 * The end card — the films' last frame, as a section: the app icon, the
 * tagline with its last words in indigo, and the two ways in, over the same
 * drifting light as the hero.
 */
export function CTASection({
  lines = ['Vende, cobra y cuadra tu caja', 'en WhatsApp.'],
  href = REGISTER_URL,
  subtitle = 'Crea tu cuenta gratis, sin tarjeta, y publica tu carta. Tus clientes no instalan nada.',
}: { lines?: string[]; subtitle?: string; href?: string }) {
  return (
    <section className="relative isolate overflow-hidden border-t border-border">
      <Backdrop />
      <Container className="py-24 text-center lg:py-32">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" width={64} height={64} className="mx-auto h-16 w-16 rounded-[18px] shadow-[var(--shadow-lg)]" />
        <RiseHeadline
          lines={lines}
          className="mx-auto mt-8 max-w-3xl text-balance text-4xl leading-[1.03] tracking-[-0.045em] text-fg sm:text-6xl"
        />
        <p className="mx-auto mt-6 max-w-xl text-pretty text-lg text-muted">{subtitle}</p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button href={href} size="xl" className="w-full sm:w-auto">
            Empieza gratis <ArrowRight size={16} />
          </Button>
          <DemoButton placement="cierre" className="w-full sm:w-auto" />
          <Button href="/pricing" size="xl" variant="secondary" className="w-full sm:w-auto">Ver precios</Button>
        </div>
      </Container>
    </section>
  );
}
