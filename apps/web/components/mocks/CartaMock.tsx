'use client';

import { useEffect, useState } from 'react';
import { Bike, Plus, ShoppingBag, Store } from 'lucide-react';

// Photos: CC0 stock (content/motion/anuncio-variedad/fotos/CREDITOS.md), the
// same shops as the «Vendas lo que vendas» ad.
const SHOPS = [
  {
    tab: 'Comida', name: 'Sazón de Rosa', line: 'Comida peruana', color: '#c62828', page: '#fffaf5',
    items: [['Lomo saltado', 28, 'lomo'], ['Causa rellena', 22, 'causa'], ['Arroz chaufa', 20, 'chaufa']],
    order: { who: 'Rosa Quispe', delivery: 5, lines: [0, 1] },
  },
  {
    tab: 'Ropa', name: 'Percha Urbana', line: 'Ropa y zapatillas', color: '#1f2937', page: '#f3f4f6',
    items: [['Polo básico', 39, 'polos'], ['Vestido lino', 89, 'vestidos'], ['Zapatillas', 129, 'zapatillas']],
    order: { who: 'Luis Ramos', delivery: 8, lines: [0, 2] },
  },
  {
    tab: 'Postres', name: 'Dulce Antojo', line: 'Postres por encargo', color: '#be185d', page: '#fdf2f8',
    items: [['Torta de chocolate', 14, 'torta'], ['Cheesecake', 16, 'cheesecake'], ['Croissant', 8, 'croissant']],
    order: { who: 'Ana Torres', delivery: null, lines: [1, 2] },
  },
] as const;

const soles = (n: number) => n.toFixed(2);

/** One carta, three kinds of shop. It turns by itself until someone picks a tab. Illustrative. */
export function CartaMock() {
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState(false);

  useEffect(() => {
    if (picked || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => setAt((i) => (i + 1) % SHOPS.length), 4000);
    return () => clearInterval(id);
  }, [picked]);

  return (
    <div className="mx-auto w-full max-w-[25rem]">
      <div className="mb-4 flex justify-center gap-2" role="group" aria-label="Ver un ejemplo de carta">
        {SHOPS.map((s, i) => (
          <button key={s.tab} type="button" aria-pressed={i === at} onClick={() => { setAt(i); setPicked(true); }}
            style={i === at ? { background: s.color, borderColor: s.color } : undefined}
            className={`min-h-11 rounded-full border px-5 text-sm font-semibold transition-colors duration-500 ${i === at ? 'text-white' : 'border-border bg-surface text-muted hover:text-fg'}`}>
            {s.tab}
          </button>
        ))}
      </div>
      {/* Every shop sits in the same grid cell, so nothing moves when it changes. */}
      <div className="grid">
        {SHOPS.map((s, i) => <Shop key={s.tab} shop={s} on={i === at} />)}
      </div>
      <p className="mt-4 text-center text-xs text-muted">Ejemplos con nombres, fotos y precios ilustrativos.</p>
    </div>
  );
}

function Shop({ shop, on }: { shop: (typeof SHOPS)[number]; on: boolean }) {
  const { order } = shop;
  const total = order.lines.reduce((sum, l) => sum + shop.items[l]![1], order.delivery ?? 0);
  const move = 'transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none';
  return (
    <div role="img" aria-hidden={!on} aria-label={`Ejemplo: la carta de ${shop.name} (${shop.line}) y un pedido que recibe`}
      className={`relative pb-28 [grid-area:1/1] ${on ? 'z-10' : 'pointer-events-none'}`}>
      <div className={`mr-10 overflow-hidden rounded-[2rem] border border-border shadow-[var(--shadow-float)] sm:mr-14 ${move} ${on ? 'opacity-100' : 'scale-[0.97] opacity-0'}`} style={{ background: shop.page }}>
        <div className="px-5 pb-5 pt-6 text-white" style={{ background: shop.color }}>
          <p className="text-xl font-extrabold tracking-[-0.02em]">{shop.name}</p>
          <p className="mt-0.5 text-sm text-white/85">{shop.line}</p>
        </div>
        <ul className="space-y-2.5 p-3.5 pb-28">
          {shop.items.map(([name, price, photo]) => (
            <li key={name} className="flex items-center gap-3 rounded-2xl border border-black/5 bg-white p-2">
              <img src={`/ejemplos/${photo}.jpg`} alt="" width={80} height={80} decoding="async" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold leading-snug text-[#1f1a17]">{name}</span>
                <span className="tabular mt-0.5 block text-[15px] font-bold" style={{ color: shop.color }}>S/ {soles(price)}</span>
              </span>
              <span className="mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-white" style={{ background: shop.color }}><Plus size={16} /></span>
            </li>
          ))}
        </ul>
      </div>
      <div className={`absolute bottom-0 right-0 w-64 rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-float)] ${move} ${on ? 'opacity-100 delay-200' : 'translate-y-6 opacity-0'}`}>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-sm font-semibold text-fg"><ShoppingBag size={15} className="text-brand" /> {order.who}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand">
            {order.delivery === null ? <><Store size={12} /> Recojo</> : <><Bike size={12} /> Delivery</>}
          </span>
        </div>
        <div className="mt-3 space-y-1 border-y border-border py-2.5 text-[13px] text-muted">
          {order.lines.map((l) => <p key={l} className="flex justify-between"><span>1× {shop.items[l]![0]}</span><span className="tabular">{soles(shop.items[l]![1])}</span></p>)}
          <p className="flex justify-between"><span>{order.delivery === null ? 'Recojo en tienda' : 'Delivery'}</span><span className="tabular">{soles(order.delivery ?? 0)}</span></p>
        </div>
        <p className="mt-2.5 flex items-baseline justify-between text-sm"><span className="text-muted">Total</span><span className="tabular text-lg font-bold text-fg">S/ {soles(total)}</span></p>
        <p className="mt-3 rounded-xl bg-brand py-2 text-center text-sm font-semibold text-white">Aceptar pedido</p>
      </div>
    </div>
  );
}
