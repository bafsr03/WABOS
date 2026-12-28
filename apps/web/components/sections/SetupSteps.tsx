import { Container, Eyebrow } from '../ui';
import { RevealStagger, RevealItem, Reveal } from '../Reveal';

/**
 * "Una tarde, y queda andando" — four numbered steps in a row, divided by
 * hairlines. Not cards: the page has enough boxes already.
 */
const STEPS = [
  { t: 'Vincula tu número', d: 'Escaneas un QR o escribes un código en WhatsApp → Dispositivos vinculados, igual que WhatsApp Web. Es el mismo número de siempre.' },
  { t: 'Sube tus productos', d: 'Uno por uno con foto, o todos de una vez desde una hoja de cálculo.' },
  { t: 'Escribe tus respuestas', d: 'Horarios, delivery, garantías: lo que ya contestas cien veces al día.' },
  { t: 'Prende la IA', d: 'Desde ahí contesta con eso y con nada más. La apagas cuando quieras.' },
];

export function SetupSteps() {
  return (
    <section className="border-y border-border bg-bg-tint py-20 lg:py-28">
      <Container>
        <Reveal>
          <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
            <div className="max-w-xl">
              <Eyebrow>Puesta en marcha</Eyebrow>
              <h2 className="mt-3 text-4xl leading-[1.04] text-fg sm:text-5xl">
                Una tarde, <span className="text-brand">y queda andando.</span>
              </h2>
            </div>
            <p className="max-w-sm text-[15px] leading-relaxed text-muted">
              Sin migraciones, sin capacitación y sin un número nuevo que repartir. Tus clientes te siguen escribiendo adonde siempre.
            </p>
          </div>
        </Reveal>

        <RevealStagger className="mt-14 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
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
