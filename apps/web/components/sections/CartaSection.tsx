import { ArrowRight, Bike, Check, Plus, ShoppingBag } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { Container, Eyebrow, Button } from '../ui';
import { Reveal } from '../Reveal';

/** Where every shop starts: its page, the order, and nothing to connect. */
const FACTS = [
  'Tus clientes eligen, escriben su dirección y te mandan el pedido ya armado a tu WhatsApp.',
  'Ven el total y tu Yape o Plin, así no tienes que dictarlos en cada chat.',
  'Lo aceptas, lo cobras y lo entregas desde una pantalla. La venta y el stock se registran solos.',
];

const PRODUCTS = [
  { name: 'Pollo a la brasa entero', price: 'S/ 62.00', tone: 'from-[#f7b267] to-[#c8553d]' },
  { name: '1/4 de pollo con papas', price: 'S/ 19.00', tone: 'from-[#f4d58d] to-[#e07a3f]' },
  { name: 'Chicha morada 1 L', price: 'S/ 12.00', tone: 'from-[#b56bc9] to-[#4a1d5e]' },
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
            <div className="relative mx-auto w-full max-w-[25rem] pb-24" aria-label="Ejemplo: la carta de una pollería y el pedido que recibe" role="img">
              <div className="mr-14 overflow-hidden rounded-[2rem] border border-border bg-[#fffaf5] shadow-[var(--shadow-float)]" aria-hidden>
                <div className="bg-[#c62828] px-5 pb-5 pt-6 text-white">
                  <p className="text-xl font-extrabold tracking-[-0.02em]">El Brasero</p>
                  <p className="mt-0.5 text-sm text-white/85">Pollo a la brasa en Breña</p>
                </div>
                <ul className="space-y-2.5 p-4 pb-20">
                  {PRODUCTS.map((p) => (
                    <li key={p.name} className="flex items-center gap-3 rounded-2xl border border-[#f0e4da] bg-white p-2.5">
                      <span className={`h-14 w-14 shrink-0 rounded-xl bg-gradient-to-br ${p.tone}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-snug text-[#1f1a17]">{p.name}</span>
                        <span className="tabular mt-0.5 block text-sm font-semibold text-[#b02323]">{p.price}</span>
                      </span>
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#c62828] text-white"><Plus size={16} /></span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="absolute bottom-0 right-0 w-64 rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-float)]" aria-hidden>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-sm font-semibold text-fg"><ShoppingBag size={15} className="text-brand" /> Rosa Quispe</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand"><Bike size={12} /> Delivery</span>
                </div>
                <div className="mt-3 space-y-1 border-y border-border py-2.5 text-[13px] text-muted">
                  <p className="flex justify-between"><span>1× Pollo a la brasa entero</span><span className="tabular">62.00</span></p>
                  <p className="flex justify-between"><span>Delivery</span><span className="tabular">5.00</span></p>
                </div>
                <p className="mt-2.5 flex items-baseline justify-between text-sm"><span className="text-muted">Total</span><span className="tabular text-lg font-bold text-fg">S/ 67.00</span></p>
                <p className="mt-3 rounded-xl bg-brand py-2 text-center text-sm font-semibold text-white">Aceptar pedido</p>
              </div>
            </div>
          </Reveal>
        </div>
      </Container>
    </section>
  );
}
