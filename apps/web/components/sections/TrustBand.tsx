import { Container, Eyebrow } from '../ui';
import { Reveal } from '../Reveal';

/**
 * Two ideas: it's built for how business is done here, and nothing about it
 * locks you in. A two-column editorial list — heading left, four statements
 * right, hairlines between — instead of the old icon-card grid.
 *
 * This section owns the "tus datos son tuyos" claim — /about should not restate
 * the CSV-export line.
 */
const ITEMS = [
  {
    title: 'Yape, Plin y transferencias',
    desc: 'Los medios con los que de verdad te pagan, entendidos de fábrica. Precios y reportes en soles, con IGV donde corresponde.',
  },
  {
    title: 'Habla y cierra como acá',
    desc: 'La IA responde en el español que usan tus clientes, y el cierre del día cuadra con tu jornada, no con otro huso horario.',
  },
  {
    title: 'Tus datos salen contigo',
    desc: 'Exporta tu catálogo y tu información en CSV cuando quieras. El sistema además guarda respaldos automáticos.',
  },
  {
    title: 'Tu número sigue siendo tuyo',
    desc: 'Se vincula como un dispositivo más y se desvincula con un clic. Importar tus conversaciones anteriores es opcional y lo decides tú.',
  },
];

export function TrustBand() {
  return (
    <section className="py-20 lg:py-28">
      <Container>
        <div className="grid gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-20">
          <Reveal>
            <Eyebrow>Sin ataduras</Eyebrow>
            <h2 className="mt-3 text-4xl leading-[1.04] text-fg sm:text-5xl">
              Hecho para vender acá, <span className="text-brand">y sin amarrarte.</span>
            </h2>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
              Que la herramienta entienda cómo se cobra en el Perú, y que puedas irte con todo lo tuyo el día que quieras.
            </p>
          </Reveal>
          <Reveal delay={0.08}>
            <dl className="divide-y divide-border border-y border-border">
              {ITEMS.map((it) => (
                <div key={it.title} className="grid gap-1 py-6 sm:grid-cols-[13rem_1fr] sm:gap-8">
                  <dt className="text-[15px] font-bold tracking-[-0.01em] text-fg">{it.title}</dt>
                  <dd className="text-[15px] leading-relaxed text-muted">{it.desc}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
        </div>
      </Container>
    </section>
  );
}
