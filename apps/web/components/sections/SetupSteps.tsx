import { Container, Eyebrow } from '../ui';
import { RevealStagger, RevealItem, Reveal } from '../Reveal';

/**
 * Four numbered steps in a row, divided by
 * hairlines. Not cards: the page has enough boxes already.
 */
const STEPS = [
  { t: 'Pon tu nombre y tu WhatsApp', d: 'Ahí te llegan los pedidos. Es el número de siempre, sin conectarlo a nada.' },
  { t: 'Sube tus productos', d: 'Con foto y precio, uno por uno, o todos de una vez desde una hoja de cálculo.' },
  { t: 'Comparte tu carta', d: 'En tus estados, en tus grupos y en tu perfil, o impresa con su QR en tu local.' },
  { t: 'Prende la IA, si quieres', d: 'Vinculas tu WhatsApp como en WhatsApp Web y contesta con tu catálogo. La apagas cuando quieras.' },
];

interface Step { t: string; d: string }

export function SetupSteps({
  steps = STEPS, lead = 'Tres pasos,', end = 'y ya vendes.',
  note = 'Sin migraciones, sin capacitación y sin un número nuevo que repartir. Tus clientes te siguen escribiendo adonde siempre.',
}: { steps?: Step[]; lead?: string; end?: string; note?: string }) {
  return (
    <section className="border-y border-border bg-bg-tint py-20 lg:py-28">
      <Container>
        <Reveal>
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-xl">
              <Eyebrow>Puesta en marcha</Eyebrow>
              <h2 className="mt-3 text-4xl leading-[1.04] text-fg sm:text-5xl">
                {lead} <span className="text-brand">{end}</span>
              </h2>
            </div>
            <p className="max-w-sm text-[15px] leading-relaxed text-muted">
              {note}
            </p>
          </div>
        </Reveal>

        <RevealStagger className={`mt-14 grid gap-px overflow-hidden rounded-2xl border border-border bg-border ${steps.length === 3 ? 'lg:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
          {steps.map((s, i) => (
            <RevealItem key={s.t} className="bg-bg-tint p-6 lg:p-7">
              <span className="tabular text-sm font-bold text-brand">0{i + 1}</span>
              <h3 className="mt-6 text-lg font-bold tracking-[-0.02em] text-fg">{s.t}</h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{s.d}</p>
            </RevealItem>
          ))}
        </RevealStagger>
      </Container>
    </section>
  );
}
