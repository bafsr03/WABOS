import { ArrowRight, Check } from 'lucide-react';
import { REGISTER_URL } from '@/lib/site';
import { CARTA_FAQS } from '@/lib/faqs';
import { buildMetadata, graph, breadcrumbSchema, faqSchema } from '@/lib/seo';
import { JsonLd } from '@/components/seo/JsonLd';
import { Container, Button, Eyebrow, Backdrop } from '@/components/ui';
import { CartaMock } from '@/components/mocks/CartaMock';
import { FAQ, CTASection, SetupSteps } from '@/components/sections';

export const metadata = buildMetadata({
  title: 'Tu carta digital, gratis',
  description: 'Crea la carta de tu negocio, compártela con un enlace y recibe los pedidos en tu WhatsApp. Gratis hasta 20 productos, sin tarjeta.',
  path: '/carta-digital',
});

/**
 * Where the «carta gratis» ad lands (content/motion/anuncio-carta). It repeats
 * the ad's promise word for word and asks for one thing: create the carta. The
 * home page sells the whole product; whoever taps this ad was promised a menu.
 */
export default function CartaDigitalPage() {
  return (
    <>
      <JsonLd data={graph(
        breadcrumbSchema([{ name: 'Inicio', path: '/' }, { name: 'Carta digital', path: '/carta-digital' }]),
        faqSchema(CARTA_FAQS),
      )} />

      <section className="relative isolate overflow-hidden">
        <Backdrop />
        <Container className="grid items-center gap-12 pb-20 pt-8 sm:pt-14 lg:grid-cols-2 lg:gap-20 lg:pb-28 lg:pt-20">
          <div>
            <Eyebrow>Para negocios que venden por WhatsApp</Eyebrow>
            <h1 className="mt-4 text-balance text-[2.9rem] font-extrabold leading-[1] tracking-[-0.05em] text-fg sm:text-6xl lg:text-7xl">
              Tu carta digital, <span className="text-brand">gratis.</span>
            </h1>
            <p className="mt-5 max-w-lg text-pretty text-lg leading-relaxed text-muted">
              Compártela con un enlace. Tus clientes eligen y el pedido llega a tu WhatsApp, con el total y la dirección.
            </p>
            <Button href={REGISTER_URL} size="xl" className="mt-7 w-full sm:w-auto">Crear mi carta gratis <ArrowRight size={16} /></Button>
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
              {['Hasta 20 productos', 'Sin tarjeta', 'Sin comisión por pedido'].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check size={14} strokeWidth={2.6} className="text-brand" /> {t}</li>
              ))}
            </ul>
          </div>
          <CartaMock />
        </Container>
      </section>

      <SetupSteps />

      <Container className="py-20 lg:py-28">
        <FAQ items={CARTA_FAQS} center title="Antes de empezar" />
      </Container>

      <CTASection lines={['Tu carta digital,', 'gratis.']} subtitle="Créala hoy y compártela en tus estados. Tus clientes no instalan nada." />
    </>
  );
}
