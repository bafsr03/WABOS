'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowLeft, Clock, MapPin, MessageCircle, Minus, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import {
  DAYS, feeFor, fold, hour12, isOpen, limaNow, money, newOrderCode, nextOpening, orderMessage, picksValid, priceLines, totalText, unitPrice,
  type Carta, type Customer, type Line, type OptionGroup, type OrderRequest, type PricedLine, type Product,
} from '@/lib/carta';
import { SITE_URL } from '@/lib/site';

const muted = 'text-[var(--c-muted)]';
const surface = 'bg-[var(--c-surface)] border';
const primary = 'bg-[var(--c-brand)] text-[var(--c-on-brand)] font-semibold transition active:scale-[0.98] disabled:opacity-50';

const EMPTY: Customer = { name: '', mode: 'delivery', address: '', reference: '' };
const catId = (i: number) => `cat-${i}`;

export default function CartaView({ carta, logo, now, imageHost }: { carta: Carta; logo: string | null; now: number; imageHost: string }) {
  const [clock, setClock] = useState(now); // the server's, so the first render matches
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [customer, setCustomer] = useState<Customer>({ ...EMPTY, mode: carta.delivery ? 'delivery' : 'pickup' });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setClock(Date.now());
    const t = setInterval(() => setClock(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // The cart survives a reload or a trip to WhatsApp and back.
  const storeKey = `carta:${carta.slug}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) ?? '{}');
      if (Array.isArray(saved.lines)) {
        setLines(saved.lines.filter((l: any) => l && Number.isInteger(l.productId) && Number.isInteger(l.qty) && l.qty > 0
          && Array.isArray(l.picks) && l.picks.every(Array.isArray) && typeof l.key === 'string' && typeof l.note === 'string'));
      }
      const c = saved.customer;
      if (c) {
        const text = (v: unknown) => (typeof v === 'string' ? v : '');
        setCustomer((prev) => ({
          name: text(c.name), address: text(c.address), reference: text(c.reference),
          mode: c.mode === 'pickup' && carta.pickup ? 'pickup' : c.mode === 'delivery' && carta.delivery ? 'delivery' : prev.mode,
        }));
      }
    } catch { /* private mode or damaged data: start empty */ }
    setLoaded(true);
  }, [storeKey, carta.pickup, carta.delivery]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storeKey, JSON.stringify({ lines, customer })); } catch { /* private mode */ }
  }, [loaded, storeKey, lines, customer]);

  const cart = useMemo(() => priceLines(lines, carta), [lines, carta]);
  const count = cart.reduce((n, l) => n + l.qty, 0);
  const open = isOpen(carta.hours, clock);
  const canOrder = !!carta.phone && (open || carta.ordersAfterHours);

  const categories = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return carta.categories
      .map((c, i) => ({
        id: catId(i), name: c.name || (carta.categories.length > 1 ? 'Otros' : 'Carta'),
        products: words.length === 0 ? c.products : c.products.filter((p) => {
          const text = fold(`${p.name} ${p.description} ${c.name}`);
          return words.every((w) => text.includes(w));
        }),
      }))
      .filter((c) => c.products.length > 0);
  }, [carta.categories, query]);

  function add(p: Product, picks: string[][], note: string, qty: number) {
    const key = JSON.stringify([p.id, picks, note]);
    setLines((ls) => (ls.some((l) => l.key === key)
      ? ls.map((l) => (l.key === key ? { ...l, qty: Math.min(99, l.qty + qty) } : l))
      : [...ls, { key, productId: p.id, picks, note, qty }]));
    setProduct(null);
  }
  const setQty = (key: string, qty: number) =>
    setLines((ls) => (qty <= 0 ? ls.filter((l) => l.key !== key) : ls.map((l) => (l.key === key ? { ...l, qty: Math.min(99, qty) } : l))));

  const opening = nextOpening(carta.hours, clock);

  return (
    <>
      {carta.preview && (
        <p className="bg-[#161616] px-4 py-2 text-center text-sm text-white">Vista previa. Solo tú la ves hasta que publiques la carta.</p>
      )}
      {carta.notice && (
        <p className="bg-[var(--c-brand)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--c-on-brand)]">{carta.notice}</p>
      )}

      <header>
        {carta.cover ? (
          <div className="relative h-44 w-full sm:h-64">
            <Photo src={carta.cover} host={imageHost} sizes="100vw" priority />
          </div>
        ) : (
          <div className="h-24 bg-[var(--c-brand)] sm:h-32" />
        )}
        <div className="mx-auto max-w-5xl px-4">
          {logo && (
            <div className="carta-logo relative -mt-12 grid h-24 w-24 place-items-center overflow-hidden rounded-3xl border-4 bg-white p-1.5">
              <img src={logo} alt={carta.title} className="h-full w-full object-contain" />
            </div>
          )}
          <h1 className="mt-4 text-balance text-3xl leading-tight sm:text-5xl">{carta.title}</h1>
          {carta.tagline && <p className={`mt-1.5 text-pretty sm:text-lg ${muted}`}>{carta.tagline}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
            {carta.hours && (
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className={`h-2 w-2 rounded-full ${open ? 'bg-[#16a34a]' : 'bg-[#dc2626]'}`} />
                {open ? 'Abierto ahora' : opening ? `Cerrado · Abre ${opening}` : 'Cerrado'}
              </span>
            )}
            {carta.address && <MapLink address={carta.address} />}
          </div>
        </div>
      </header>

      <div className="sticky top-0 z-20 mt-5 border-b bg-[var(--c-bg)]">
        <div className="mx-auto max-w-5xl px-4 py-3">
          <div className="relative">
            <Search size={18} className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} type="search" enterKeyHint="search"
              aria-label="Buscar en la carta" placeholder="Buscar en la carta" className="carta-input !pl-10" />
          </div>
          {categories.length > 1 && <CategoryTabs categories={categories} />}
        </div>
      </div>

      <main className="mx-auto max-w-5xl px-4 pb-32">
        {categories.length === 0 && (
          <p className={`py-20 text-center ${muted}`}>{query ? `No encontramos «${query}» en la carta.` : 'Pronto publicaremos nuestros productos.'}</p>
        )}
        {categories.map((c) => (
          <section key={c.id} id={c.id} className="scroll-mt-32 pt-8">
            <h2 className="text-2xl sm:text-3xl">{c.name}</h2>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {c.products.map((p) => <ProductCard key={p.id} product={p} host={imageHost} onOpen={() => setProduct(p)} />)}
            </ul>
          </section>
        ))}
        <StoreInfo carta={carta} clock={clock} />
      </main>

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button onClick={() => setCartOpen(true)}
            className={`mx-auto flex w-full max-w-xl items-center justify-between gap-3 rounded-2xl px-5 py-4 shadow-xl ${primary}`}>
            <span className="inline-flex items-center gap-2.5"><ShoppingBag size={20} /> Ver pedido ({count})</span>
            <span className="tabular">{totalText(cart)}</span>
          </button>
        </div>
      )}

      <Sheet open={!!product} onClose={() => setProduct(null)} label={product?.name ?? ''}>
        {product && <ProductSheet key={product.id} product={product} host={imageHost} onAdd={add} onClose={() => setProduct(null)} />}
      </Sheet>
      <Sheet open={cartOpen} onClose={() => setCartOpen(false)} label="Tu pedido">
        <CartSheet carta={carta} cart={cart} customer={customer} setCustomer={setCustomer} setQty={setQty}
          canOrder={canOrder} opening={opening} onClose={() => setCartOpen(false)} />
      </Sheet>
    </>
  );
}

/* ---------------- pieces ---------------- */

/** Resized by Next when it comes from our bucket; anything else is shown as it is. */
function Photo({ src, host, sizes, priority, alt = '' }: { src: string; host: string; sizes: string; priority?: boolean; alt?: string }) {
  const ours = host !== '' && src.startsWith(`https://${host}/`);
  return <Image src={src} alt={alt} fill sizes={sizes} priority={priority} unoptimized={!ours} className="object-cover" />;
}

function MapLink({ address }: { address: string }) {
  return (
    <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 underline-offset-2 hover:underline ${muted}`}>
      <MapPin size={15} className="shrink-0" /> {address}
    </a>
  );
}

function CategoryTabs({ categories }: { categories: { id: string; name: string }[] }) {
  const [active, setActive] = useState(categories[0].id);
  const strip = useRef<HTMLDivElement>(null);
  const ids = categories.map((c) => c.id).join();

  useEffect(() => {
    // Active = the last section whose heading passed under the sticky bar.
    const update = () => {
      let current = ids.split(',')[0];
      for (const id of ids.split(',')) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 160) current = id;
      }
      setActive(current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [ids]);

  useEffect(() => {
    // Scrolls the strip only: scrollIntoView would also move the page.
    const box = strip.current;
    const tab = box?.querySelector<HTMLElement>('[aria-current]');
    if (box && tab) box.scrollTo({ left: tab.offsetLeft - box.clientWidth / 2 + tab.clientWidth / 2, behavior: 'smooth' });
  }, [active]);

  return (
    <nav ref={strip} aria-label="Categorías" className="carta-tabs relative -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
      {categories.map((c) => (
        <a key={c.id} href={`#${c.id}`} aria-current={active === c.id || undefined}
          className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${active === c.id ? 'bg-[var(--c-brand)] text-[var(--c-on-brand)]' : surface}`}>
          {c.name}
        </a>
      ))}
    </nav>
  );
}

function ProductCard({ product: p, host, onOpen }: { product: Product; host: string; onOpen: () => void }) {
  return (
    <li>
      <button onClick={onOpen} disabled={p.soldOut}
        className={`flex h-full w-full items-stretch gap-3 rounded-2xl p-3 text-left transition enabled:active:scale-[0.99] disabled:opacity-60 ${surface}`}>
        <span className="flex min-w-0 flex-1 flex-col">
          <h3 className="text-base font-semibold leading-snug">{p.name}</h3>
          {p.description && <span className={`mt-1 line-clamp-2 text-sm leading-snug ${muted}`}>{p.description}</span>}
          <span className="mt-auto flex items-center justify-between gap-2 pt-3">
            <span className="tabular text-base font-bold text-[var(--c-brand-text)]">{money(p.price, p.currency)}</span>
            {p.soldOut
              ? <span className="text-sm font-semibold">Agotado</span>
              : <span className={`grid h-9 w-9 place-items-center rounded-full ${primary}`}><Plus size={18} aria-label="Agregar" /></span>}
          </span>
        </span>
        {p.image && (
          <span className={`relative h-28 w-28 shrink-0 overflow-hidden rounded-xl ${p.soldOut ? 'grayscale' : ''}`}>
            <Photo src={p.image} host={host} sizes="112px" />
          </span>
        )}
      </button>
    </li>
  );
}

/** showModal() brings the focus trap, Escape and an inert page for free. */
function Sheet({ open, onClose, label, children }: { open: boolean; onClose: () => void; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    document.documentElement.style.overflow = open ? 'hidden' : '';
    return () => { document.documentElement.style.overflow = ''; };
  }, [open]);
  return (
    <dialog ref={ref} className="carta-sheet" aria-label={label} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {open && children}
    </dialog>
  );
}

function Stepper({ qty, onChange, min = 1 }: { qty: number; onChange: (n: number) => void; min?: number }) {
  const btn = 'grid h-10 w-10 place-items-center rounded-full disabled:opacity-40';
  return (
    <span className="inline-flex items-center rounded-full border">
      <button type="button" className={btn} aria-label="Quitar uno" disabled={qty <= min} onClick={() => onChange(qty - 1)}>
        {min === 0 && qty === 1 ? <Trash2 size={16} /> : <Minus size={16} />}
      </button>
      <span className="tabular w-6 text-center font-semibold" aria-live="polite">{qty}</span>
      <button type="button" className={btn} aria-label="Agregar uno" disabled={qty >= 99} onClick={() => onChange(qty + 1)}><Plus size={16} /></button>
    </span>
  );
}

const groupHint = (g: OptionGroup) => [
  g.required ? 'Obligatorio' : 'Opcional',
  g.max === 1 ? 'elige 1' : g.max > 1 ? `hasta ${g.max}` : 'elige todas las que quieras',
].join(' · ');

function ProductSheet({ product: p, host, onAdd, onClose }: {
  product: Product; host: string; onAdd: (p: Product, picks: string[][], note: string, qty: number) => void; onClose: () => void;
}) {
  const [picks, setPicks] = useState<string[][]>(() => p.options.map(() => []));
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(1);
  const [tried, setTried] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  const toggle = useCallback((i: number, name: string) => setPicks((all) => all.map((chosen, j) => {
    if (j !== i) return chosen;
    const g = p.options[i];
    if (chosen.includes(name)) return g.max === 1 && g.required ? chosen : chosen.filter((n) => n !== name);
    if (g.max === 1) return [name];
    return g.max > 0 && chosen.length >= g.max ? chosen : [...chosen, name];
  })), [p]);

  function submit() {
    if (picksValid(p, picks)) { onAdd(p, picks, note.trim(), qty); return; }
    setTried(true);
    const missing = p.options.findIndex((g, i) => g.required && picks[i].length === 0);
    body.current?.querySelector(`[data-group="${missing}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  return (
    <>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {p.image && <div className="relative aspect-[4/3] w-full"><Photo src={p.image} host={host} sizes="(min-width: 640px) 544px, 100vw" /></div>}
        <button onClick={onClose} aria-label="Cerrar" className={`absolute right-3 top-3 z-10 grid h-10 w-10 place-items-center rounded-full ${surface}`}><X size={20} /></button>
        <div className="space-y-6 p-5">
          <div className={p.image ? '' : 'pr-12'}>
            <h2 className="text-2xl">{p.name}</h2>
            {p.description && <p className={`mt-2 whitespace-pre-line ${muted}`}>{p.description}</p>}
            <p className="tabular mt-2 text-xl font-bold text-[var(--c-brand-text)]">{money(p.price, p.currency)}</p>
          </div>

          {p.options.map((g, i) => {
            const missing = tried && g.required && picks[i].length === 0;
            const full = g.max > 1 && picks[i].length >= g.max;
            return (
              <fieldset key={i} data-group={i}>
                <legend className="font-semibold">{g.name}</legend>
                <p className={`mt-0.5 text-sm ${missing ? 'font-semibold text-[#dc2626]' : muted}`}>{missing ? 'Elige una opción para continuar' : groupHint(g)}</p>
                <div className="mt-2 divide-y rounded-2xl border">
                  {g.choices.map((c) => {
                    const on = picks[i].includes(c.name);
                    return (
                      <label key={c.name} className={`flex cursor-pointer items-center gap-3 px-4 py-3 ${full && !on ? 'opacity-50' : ''}`}>
                        <input type={g.max === 1 && g.required ? 'radio' : 'checkbox'} name={`g${i}`} checked={on} disabled={full && !on}
                          onChange={() => toggle(i, c.name)} className="h-5 w-5 shrink-0 accent-[var(--c-brand)]" />
                        <span className="flex-1">{c.name}</span>
                        {c.price > 0 && <span className={`tabular text-sm ${muted}`}>+{money(c.price, p.currency)}</span>}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}

          <label className="block">
            <span className="font-semibold">Nota (opcional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} rows={2} placeholder="Ej. sin cebolla" className="carta-input mt-2" />
          </label>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Stepper qty={qty} onChange={setQty} />
        <button onClick={submit} className={`flex flex-1 items-center justify-between gap-2 rounded-2xl px-5 py-3.5 ${primary}`}>
          <span>Agregar</span><span className="tabular">{money(unitPrice(p, picks) * qty, p.currency)}</span>
        </button>
      </div>
    </>
  );
}

function CartSheet({ carta, cart, customer, setCustomer, setQty, canOrder, opening, onClose }: {
  carta: Carta; cart: PricedLine[]; customer: Customer; setCustomer: (c: Customer) => void;
  setQty: (key: string, qty: number) => void; canOrder: boolean; opening: string | null; onClose: () => void;
}) {
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Customer>) => setCustomer({ ...customer, ...patch });
  const clean = { ...customer, name: customer.name.trim(), address: customer.address.trim(), reference: customer.reference.trim() };
  const noName = clean.name === '';
  const noAddress = clean.mode === 'delivery' && clean.address === '';
  const fee = feeFor(carta, clean);
  // A different order gets a different code, so going back to add a drink never
  // sends new contents under the old one.
  const lines: Line[] = cart.map(({ key, productId, picks, note, qty }) => ({ key, productId, picks, note, qty }));
  const contents = JSON.stringify([lines, clean]);
  const code = useMemo(newOrderCode, [contents]);
  const href = `https://wa.me/${carta.phone}?text=${encodeURIComponent(orderMessage(carta, cart, clean, code))}`;

  // Not awaited: iOS only lets the tap itself open WhatsApp. If this fails, the
  // message still carries the whole order and the store answers it by hand.
  function register() {
    const body: OrderRequest = { code, lines, customer: clean };
    const preview = new URLSearchParams(window.location.search).get('preview');
    void fetch(`/carta/${carta.slug}/order${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`, {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => {});
  }

  if (cart.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="font-semibold">Tu pedido está vacío</p>
        <button onClick={onClose} className={`mt-5 rounded-2xl px-6 py-3 ${primary}`}>Ver la carta</button>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-2 border-b p-3">
        <button onClick={onClose} aria-label="Volver a la carta" className="grid h-10 w-10 place-items-center rounded-full"><ArrowLeft size={20} /></button>
        <h2 className="text-xl">Tu pedido</h2>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-5">
        <ul className="space-y-4">
          {cart.map((l) => (
            <li key={l.key} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{l.product.name}</p>
                {l.product.options.map((g, i) => (l.picks[i]?.length ? <p key={i} className={`text-sm ${muted}`}>{g.name}: {l.picks[i].join(', ')}</p> : null))}
                {l.note && <p className={`text-sm ${muted}`}>Nota: {l.note}</p>}
                <p className="tabular mt-1 font-semibold">{money(l.total, l.product.currency)}</p>
              </div>
              <Stepper qty={l.qty} min={0} onChange={(n) => setQty(l.key, n)} />
            </li>
          ))}
        </ul>

        <div className="space-y-3">
          {carta.delivery && carta.pickup && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de entrega">
              {([['delivery', 'Delivery'], ['pickup', 'Recojo en tienda']] as const).map(([mode, label]) => (
                <button key={mode} type="button" role="radio" aria-checked={customer.mode === mode} onClick={() => set({ mode })}
                  className="rounded-2xl border-2 px-3 py-3 text-sm font-semibold">
                  {label}
                </button>
              ))}
            </div>
          )}
          {customer.mode === 'delivery' && carta.deliveryNote && <p className={`text-sm ${muted}`}>{carta.deliveryNote}</p>}
          {customer.mode === 'pickup' && carta.address && <p className="text-sm"><MapLink address={carta.address} /></p>}
          <Labeled label="Tu nombre" error={tried && noName ? 'Escribe tu nombre' : ''}>
            <input value={customer.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" maxLength={80} className="carta-input" />
          </Labeled>
          {customer.mode === 'delivery' && (
            <>
              <Labeled label="Dirección" error={tried && noAddress ? 'Escribe la dirección de entrega' : ''}>
                <input value={customer.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" maxLength={200} placeholder="Calle, número y distrito" className="carta-input" />
              </Labeled>
              <Labeled label="Referencia (opcional)">
                <input value={customer.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={200} placeholder="Ej. frente al parque, portón azul" className="carta-input" />
              </Labeled>
            </>
          )}
        </div>
      </div>
      <div className="border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {customer.mode === 'delivery' && (
          <p className={`mb-1 flex justify-between text-sm ${muted}`}><span>Delivery</span><span className="tabular">{fee === null ? 'Por confirmar' : fee ? money(fee, cart[0].product.currency) : 'Gratis'}</span></p>
        )}
        <p className="mb-3 flex justify-between font-semibold"><span>{fee === null ? 'Subtotal' : 'Total'}</span><span className="tabular text-lg">{totalText(cart, fee ?? 0)}</span></p>
        {canOrder ? (
          <a href={href} target="_blank" rel="noopener noreferrer"
            onClick={(e) => { if (noName || noAddress) { e.preventDefault(); setTried(true); } else register(); }}
            className={`flex items-center justify-center gap-2.5 rounded-2xl px-5 py-4 ${primary}`}>
            <MessageCircle size={20} /> Pedir por WhatsApp
          </a>
        ) : (
          <p className="rounded-2xl border px-4 py-3.5 text-center text-sm font-semibold">
            {carta.phone ? `Ahora está cerrado.${opening ? ` Abre ${opening}.` : ''} Tu pedido queda guardado.` : 'Esta tienda todavía no recibe pedidos por aquí.'}
          </p>
        )}
      </div>
    </>
  );
}

function Labeled({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {error && <span role="alert" className="mt-1 block text-sm font-semibold text-[#dc2626]">{error}</span>}
    </label>
  );
}

function StoreInfo({ carta, clock }: { carta: Carta; clock: number }) {
  const today = limaNow(clock).day;
  const social = [
    carta.instagram && { name: 'Instagram', url: `https://www.instagram.com/${carta.instagram}` },
    carta.facebook && { name: 'Facebook', url: `https://www.facebook.com/${carta.facebook}` },
    carta.tiktok && { name: 'TikTok', url: `https://www.tiktok.com/@${carta.tiktok}` },
  ].filter((s): s is { name: string; url: string } => !!s);

  return (
    <footer className="mt-14 border-t pt-8 text-sm">
      <div className="grid gap-8 sm:grid-cols-2">
        {carta.hours && (
          <div>
            <p className="flex items-center gap-2 font-semibold"><Clock size={16} /> Horario</p>
            <ul className="mt-3 max-w-xs space-y-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                const h = carta.hours![d];
                return (
                  <li key={d} className={`flex justify-between gap-4 ${d === today ? 'font-semibold' : muted}`}>
                    <span>{DAYS[d]}</span><span className="tabular">{h ? `${hour12(h.open)} – ${hour12(h.close)}` : 'Cerrado'}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="space-y-3">
          {carta.address && <p><MapLink address={carta.address} /></p>}
          {carta.phone && (
            <p><a href={`https://wa.me/${carta.phone}`} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 hover:underline ${muted}`}><MessageCircle size={15} /> Escríbenos por WhatsApp</a></p>
          )}
          {social.length > 0 && (
            <p className="flex flex-wrap gap-4">
              {social.map((s) => <a key={s.name} href={s.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--c-brand-text)] hover:underline">{s.name}</a>)}
            </p>
          )}
        </div>
      </div>
      <p className={`mt-10 text-center text-xs ${muted}`}>
        <a href={`${SITE_URL}/?utm_source=carta&utm_medium=referral&utm_campaign=${carta.slug}`} target="_blank" rel="noopener" className="hover:underline">Hecho con WABOS</a>
      </p>
    </footer>
  );
}
