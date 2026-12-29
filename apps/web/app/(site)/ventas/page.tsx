import { ArrowRight, Check } from 'lucide-react';
import { REGISTER_SHOP_URL } from '@/lib/site';
import { VENTAS_FAQS } from '@/lib/faqs';
import { buildMetadata, graph, breadcrumbSchema, faqSchema } from '@/lib/seo';
import { JsonLd } from '@/components/seo/JsonLd';
import { Container, Button, Eyebrow, Backdrop } from '@/components/ui';
import { GananciaMock } from '@/components/mocks/GananciaMock';
import { FAQ, CTASection, SetupSteps } from '@/components/sections';

export const metadata = buildMetadata({
  title: '¿Cuánto ganaste hoy?',
  description: 'Registra tus ventas, controla tu stock y mira cuánto ganas de verdad, desde tu celular. Gratis hasta 20 productos, sin tarjeta.',
  path: '/ventas',
});

const STEPS = [
  { t: 'Sube tus productos', d: 'Con su precio, lo que te cuestan y cuántos tienes. Uno por uno, o todos desde una hoja de cálculo.' },
  { t: 'Registra cada venta', d: 'Busca el producto, elige cómo te pagaron y listo. El stock baja solo.' },
  { t: 'Mira cuánto ganaste', d: 'Tu ganancia del día, ya sin el costo de lo que vendiste ni la comisión de la tarjeta.' },
];

/**
 * Where the «¿Cuánto ganaste hoy?» ad lands (content/motion/anuncio-ganancia).
 * For shops with stock. No AI, boletas or verified payments here: this page
 * promises only what a new account can do on its first day.
 */
export default function VentasPage() {
  return (
    <>
      <JsonLd data={graph(
        breadcrumbSchema([{ name: 'Inicio', path: '/' }, { name: 'Ventas y ganancia', path: '/ventas' }]),
        faqSchema(VENTAS_FAQS),
      )} />

      <section className="relative isolate overflow-hidden">
        <Backdrop />
        <Container className="grid items-center gap-12 pb-20 pt-8 sm:pt-14 lg:grid-cols-2 lg:gap-20 lg:pb-28 lg:pt-20">
          <div>
            <Eyebrow>Para tiendas y emprendedores</Eyebrow>
            <h1 className="mt-4 text-balance text-[2.9rem] font-extrabold leading-[1] tracking-[-0.05em] text-fg sm:text-6xl lg:text-7xl">
              ¿Cuánto <span className="text-brand">ganaste</span> hoy?
            </h1>
            <p className="mt-5 max-w-lg text-pretty text-lg leading-relaxed text-muted">
              No cuánto vendiste. Registra tus ventas, controla tu stock y mira tu ganancia real, desde tu celular.
            </p>
            <Button href={REGISTER_SHOP_URL} size="xl" className="mt-7 w-full sm:w-auto">Empezar gratis <ArrowRight size={16} /></Button>
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
              {['Hasta 20 productos gratis', 'Sin tarjeta', 'No vence'].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check size={14} strokeWidth={2.6} className="text-brand" /> {t}</li>
              ))}
            </ul>
          </div>
          <GananciaMock />
        </Container>
      </section>

      <SetupSteps steps={STEPS} lead="Tres pasos," end="y sabes cuánto ganas." note="Sin equipos que comprar ni capacitación. Empieza con los productos que más vendes y agrega el resto después." />

      <Container className="py-20 lg:py-28">
        <FAQ items={VENTAS_FAQS} center title="Antes de empezar" />
      </Container>

      <CTASection lines={['Hoy vendiste.', '¿Cuánto ganaste?']} subtitle="Registra tu primera venta hoy, gratis y sin tarjeta." href={REGISTER_SHOP_URL} />
    </>
  );
}
