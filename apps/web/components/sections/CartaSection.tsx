import { ArrowRight, Check } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { Container, Eyebrow, Button } from '../ui';
import { Reveal } from '../Reveal';
import { CartaMock } from '../mocks/CartaMock';

/** Where every shop starts: its page, the order, and nothing to connect. */
const FACTS = [
  'Tus clientes eligen, escriben su dirección y te mandan el pedido ya armado a tu WhatsApp.',
  'Ven el total y tu Yape o Plin, así no tienes que dictarlos en cada chat.',
  'Lo aceptas, lo cobras y lo entregas desde una pantalla. La venta y el stock se registran solos.',
];

export function CartaSection() {
  return (
    <section id="carta" className="border-t border-border py-20 lg:py-28">
      <Container>
        <div className="grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
          <Reveal>
            <Eyebrow>Carta digital</Eyebrow>
            <h2 className="mt-3 text-balance text-4xl leading-[1.04] text-fg sm:text-5xl">
              Un enlace, <span className="text-brand">y ya te pueden pedir.</span>
            </h2>
            <p className="mt-5 max-w-lg text-pretty text-lg leading-relaxed text-muted">
              Pon tu número, sube tus productos y comparte tu carta en tus estados y grupos. No conectas tu WhatsApp a nada.
            </p>
            <ul className="mt-7 max-w-lg space-y-3.5">
              {FACTS.map((f) => (
                <li key={f} className="flex items-start gap-3 text-[15px] leading-relaxed text-fg">
                  <Check size={17} strokeWidth={2.6} className="mt-1 shrink-0 text-brand" /> {f}
                </li>
              ))}
            </ul>
            <Button href={REGISTER_URL} size="lg" className="mt-9">Crear mi carta gratis <ArrowRight size={16} /></Button>
          </Reveal>

          <Reveal delay={0.1}>
            <CartaMock />
          </Reveal>
        </div>
      </Container>
    </section>
  );
}
