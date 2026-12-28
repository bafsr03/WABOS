import { Bike, Plus, ShoppingBag } from 'lucide-react';

const PRODUCTS = [
  { name: 'Pollo a la brasa entero', price: 'S/ 62.00', tone: 'from-[#f7b267] to-[#c8553d]' },
  { name: '1/4 de pollo con papas', price: 'S/ 19.00', tone: 'from-[#f4d58d] to-[#e07a3f]' },
  { name: 'Chicha morada 1 L', price: 'S/ 12.00', tone: 'from-[#b56bc9] to-[#4a1d5e]' },
];

/** A pollería's carta with the order it just received. Illustrative. */
export function CartaMock() {
  return (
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
  );
}
