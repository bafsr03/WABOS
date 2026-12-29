import { Banknote, Package, Smartphone } from 'lucide-react';

// [product, units, price, cost, how they paid]. The totals below are computed,
// so the picture can never disagree with itself. Illustrative.
const SALES = [
  ['Polo oversize', 2, 45, 22, 'Yape'],
  ['Jean recto', 1, 89, 52, 'Efectivo'],
  ['Gorra', 1, 35, 15, 'Plin'],
] as const;

const soles = (n: number) => `S/ ${n.toFixed(2)}`;
const sold = SALES.reduce((a, [, q, p]) => a + q * p, 0);
const cost = SALES.reduce((a, [, q, , c]) => a + q * c, 0);

/** A shop's day: what it sold against what it earned. */
export function GananciaMock() {
  return (
    <div className="mx-auto w-full max-w-[25rem]">
      <div role="img" aria-label={`Ejemplo: vendiste ${soles(sold)} y ganaste ${soles(sold - cost)}`}
        className="overflow-hidden rounded-[2rem] border border-border bg-surface shadow-[var(--shadow-float)]">
        <div className="p-6 pb-5">
          <div className="flex items-center justify-between text-sm"><span className="font-bold text-fg">Hoy</span><span className="text-muted">{SALES.length} ventas</span></div>
          <div className="mt-5 flex items-baseline justify-between"><span className="text-[15px] text-muted">Vendiste</span><span className="tabular text-xl font-semibold text-fg">{soles(sold)}</span></div>
          <div className="mt-2 flex items-baseline justify-between"><span className="text-[15px] text-muted">Te costó</span><span className="tabular text-xl font-semibold text-muted">− {soles(cost)}</span></div>
          <div className="mt-5 rounded-2xl bg-brand px-5 py-4 text-white">
            <p className="text-sm font-medium text-white/85">Ganaste</p>
            <p className="tabular text-[2.6rem] font-extrabold leading-tight tracking-[-0.04em]">{soles(sold - cost)}</p>
          </div>
        </div>
        <ul className="divide-y divide-border border-t border-border px-6">
          {SALES.map(([name, q, p, c, pay]) => (
            <li key={name} className="flex items-center gap-3 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">{pay === 'Efectivo' ? <Banknote size={17} /> : <Smartphone size={17} />}</span>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-fg">{q}× {name}</span><span className="text-[13px] text-muted">{pay} · {soles(q * p)}</span></span>
              <span className="tabular shrink-0 text-[15px] font-semibold text-[#15803d]">+{(q * (p - c)).toFixed(2)}</span>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 border-t border-border bg-bg-tint px-6 py-3.5 text-[13px] text-muted"><Package size={15} className="text-brand" /> Polo oversize: quedan 10 en stock</p>
      </div>
      <p className="mt-4 text-center text-xs text-muted">Ejemplo con productos y cifras ilustrativas.</p>
    </div>
  );
}
