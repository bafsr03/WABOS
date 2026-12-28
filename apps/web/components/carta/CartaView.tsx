'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowLeft, Check, ChevronDown, Clock, Copy, MapPin, MessageCircle, Minus, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import {
  DAYS, feeFor, fold, hour12, isOpen, limaNow, money, newOrderCode, nextOpening, orderMessage, picksValid, priceLines, totalText, unitPrice,
  type Carta, type Customer, type Line, type OptionGroup, type OrderRequest, type PricedLine, type Product,
} from '@/lib/carta';
import { SITE_URL } from '@/lib/site';

const muted = 'text-[var(--c-muted)]';
const surface = 'bg-[var(--c-surface)] border';
const primary = 'bg-[var(--c-brand)] text-[var(--c-on-brand)] font-semibold transition active:scale-[0.98] disabled:opacity-50';

/** The order they left for WhatsApp with. `contents` tells if the cart changed since. */
interface Sent { code: string; contents: string; href: string; total: string; feePending: boolean; at: number }
const SENT_MS = 3 * 3600_000;

const EMPTY: Customer = { name: '', mode: 'delivery', address: '', reference: '' };
const GRID = {
  fotos: 'gap-4 sm:grid-cols-2 lg:grid-cols-3',
  cuadricula: 'grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4',
  lista: 'gap-3 sm:grid-cols-2 lg:grid-cols-3',
};
// How wide a card's photo really is. On phones it says a bit less than the truth
// on purpose: 3x screens would fetch almost twice the bytes for no visible gain.
const CARD_SIZES = {
  big: '(min-width: 1024px) 300px, (min-width: 640px) 45vw, 70vw',
  small: '(min-width: 1024px) 250px, (min-width: 640px) 30vw, 40vw',
};
const catId = (i: number) => `cat-${i}`;
/** Beyond this a strip of tabs hides most of the carta: list them on the side, or fold them on a phone. */
const MAX_TABS = 6;

export default function CartaView({ carta, logo, now, imageHost }: { carta: Carta; logo: string | null; now: number; imageHost: string }) {
  const [clock, setClock] = useState(now); // the server's, so the first render matches
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [openCat, setOpenCat] = useState<string | null>(null); // phones, when the carta is long
  const [lines, setLines] = useState<Line[]>([]);
  const [customer, setCustomer] = useState<Customer>({ ...EMPTY, mode: carta.delivery ? 'delivery' : 'pickup' });
  const [sent, setSent] = useState<Sent | null>(null);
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
      const s = saved.sent;
      const old = typeof s?.at === 'number' && Date.now() - s.at > SENT_MS; // yesterday's order isn't today's cart
      if (s && !old && [s.code, s.contents, s.href, s.total].every((v) => typeof v === 'string') && s.href.startsWith('https://wa.me/')) setSent(s);
      if (!old && Array.isArray(saved.lines)) {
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
    try { localStorage.setItem(storeKey, JSON.stringify({ lines, customer, sent })); } catch { /* private mode */ }
  }, [loaded, storeKey, lines, customer, sent]);

  const cart = useMemo(() => priceLines(lines, carta), [lines, carta]);
  const count = cart.reduce((n, l) => n + l.qty, 0);
  const total = carta.categories.reduce((n, c) => n + c.products.length, 0);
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

  const long = carta.categories.length > MAX_TABS;
  const searching = query.trim() !== '';

  // A shared link to a category (#cat-5) opens it.
  useEffect(() => {
    const fromHash = () => { if (/^#cat-\d+$/.test(location.hash)) setOpenCat(location.hash.slice(1)); };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  function toggleCat(id: string) {
    const next = openCat === id ? null : id;
    setOpenCat(next);
    // Folding the one above moves this one: bring its heading back to the top.
    if (next) requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'instant' })));
  }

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
      {carta.notice && <Ticker text={carta.notice} moving={carta.noticeMoving} />}
      <div className="carta-backdrop" data-photo={carta.backgroundPhoto ? '' : undefined} aria-hidden>
        {carta.backgroundPhoto && <Photo src={carta.backgroundPhoto} host={imageHost} sizes="100vw" />}
      </div>

      <header className={`mx-auto px-4 pt-5 ${long ? 'max-w-6xl' : 'max-w-5xl'}`}>
        <div className="flex items-center gap-3.5">
          {logo && (
            <span className="carta-logo grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl border-2 bg-white p-1 sm:h-20 sm:w-20">
              <img src={logo} alt="" className="h-full w-full object-contain" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-balance break-words text-3xl leading-[1.05] text-[var(--c-brand-text)] sm:text-5xl">
              {carta.title}
              {carta.badge && <span className="ml-2 inline-block rounded-lg bg-[var(--c-accent)] px-2 py-1 align-middle text-xs leading-none text-[var(--c-on-accent)] sm:text-sm">{carta.badge}</span>}
            </h1>
            {carta.tagline && <p className={`mt-1 text-pretty text-sm leading-snug sm:text-base ${muted}`}>{carta.tagline}</p>}
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
            {carta.hours && (
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className={`h-2 w-2 shrink-0 rounded-full ${open ? 'bg-[#16a34a]' : 'bg-[#dc2626]'}`} />
                {open ? 'Abierto ahora' : opening ? `Cerrado · Abre ${opening}` : 'Cerrado'}
              </span>
            )}
            {carta.address && <MapLink address={carta.address} />}
          </div>
          <Socials carta={carta} />
        </div>
        <Banner carta={carta} host={imageHost} />
        {total > 8 && (
          <div className="relative mt-5">
            <Search size={18} className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 ${muted}`} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} type="search" enterKeyHint="search"
              aria-label="Buscar en la carta" placeholder="Buscar en la carta" className="carta-input !bg-[var(--c-surface)] !pl-10" />
          </div>
        )}
      </header>

      {!long && categories.length > 1 && (
        <div className="sticky top-0 z-20 mt-4 border-b bg-[var(--c-bg)]">
          <div className="mx-auto max-w-5xl px-4 py-3"><CategoryTabs categories={categories} /></div>
        </div>
      )}

      <main className={`mx-auto px-4 pb-32 ${long ? 'max-w-6xl lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)] lg:gap-x-8' : 'max-w-5xl'}`}>
        {long && categories.length > 0 && <CategoryList categories={categories} />}
        <div className={long ? 'mt-6 lg:mt-0' : ''}>
          {categories.length === 0 && (
            <p className={`py-20 text-center ${muted}`}>{query ? `No encontramos «${query}» en la carta.` : 'Pronto publicaremos nuestros productos.'}</p>
          )}
          {categories.map((c) => {
            const shown = !long || searching || openCat === c.id;
            return (
              <section key={c.id} id={c.id} className={long ? 'border-b lg:scroll-mt-4 lg:border-0 lg:pt-9' : 'scroll-mt-16 pt-9'}>
                <h2 className={long ? `carta-fold text-xl lg:static lg:pb-2.5 lg:text-3xl ${shown ? 'sticky top-0 z-10 bg-[var(--c-bg)] lg:bg-transparent' : ''}` : 'carta-heading pb-2.5 text-2xl sm:text-3xl'}>
                  {long && (
                    <button onClick={() => toggleCat(c.id)} disabled={searching} aria-expanded={shown} aria-controls={`${c.id}-items`}
                      className="flex min-h-14 w-full items-center gap-3 py-3 text-left lg:hidden">
                      <span className="min-w-0 flex-1 break-words">{c.name}</span>
                      <span className={`tabular font-sans text-sm font-medium ${muted}`}>{c.products.length}</span>
                      {!searching && <ChevronDown size={20} aria-hidden className={`shrink-0 transition-transform motion-reduce:transition-none ${shown ? 'rotate-180' : ''}`} />}
                    </button>
                  )}
                  <span className={long ? 'hidden lg:inline' : ''}>{c.name}</span>
                </h2>
                <ul id={`${c.id}-items`} className={`${long ? `pb-6 pt-2 lg:mt-4 lg:grid lg:p-0 ${shown ? 'grid' : 'hidden'}` : 'mt-4 grid'} ${GRID[carta.layout]}`}>
                  {c.products.map((p) => <ProductCard key={p.id} product={p} layout={carta.layout} host={imageHost} onOpen={() => setProduct(p)} />)}
                </ul>
              </section>
            );
          })}
          <StoreInfo carta={carta} clock={clock} />
        </div>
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
          sent={sent} setSent={setSent} onAgain={() => { setSent(null); setLines([]); setCartOpen(false); }}
          canOrder={canOrder} opening={opening} onClose={() => setCartOpen(false)} />
      </Sheet>
    </>
  );
}

/* ---------------- pieces ---------------- */

/** Resized by Next when it comes from our bucket; anything else is shown as it is. */
function Photo({ src, host, sizes, priority, alt = '' }: { src: string; host: string; sizes: string; priority?: boolean; alt?: string }) {
  return <Image src={src} alt={alt} fill sizes={sizes} priority={priority} unoptimized={!isOurs(src, host)} className="object-cover" />;
}
const isOurs = (src: string, host: string) => host !== '' && src.startsWith(`https://${host}/`);

function MapLink({ address }: { address: string }) {
  return (
    <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 underline-offset-2 hover:underline ${muted}`}>
      <MapPin size={15} className="shrink-0" /> {address}
    </a>
  );
}

/** The last section whose heading passed under the top of the screen. */
function useActiveCategory(categories: { id: string }[]): string {
  const [active, setActive] = useState(categories[0].id);
  const ids = categories.map((c) => c.id).join();
  useEffect(() => {
    const update = () => {
      let current = ids.split(',')[0];
      for (const id of ids.split(',')) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= 100) current = id;
      }
      setActive(current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [ids]);
  return active;
}

/** Keeps the current entry in view. Moves the box only: scrollIntoView would also move the page. */
function useFollow(active: string, axis: 'x' | 'y') {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = ref.current;
    const el = box?.querySelector<HTMLElement>('[aria-current]');
    if (!box || !el) return;
    box.scrollTo(axis === 'x'
      ? { left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' }
      : { top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' });
  }, [active, axis]);
  return ref;
}

/** Computers: every category at once, beside the products. */
function CategoryList({ categories }: { categories: { id: string; name: string; products: Product[] }[] }) {
  const active = useActiveCategory(categories);
  const box = useFollow(active, 'y');
  return (
    <nav ref={box} aria-label="Categorías" className="sticky top-4 mt-9 hidden max-h-[calc(100vh-2rem)] self-start overflow-y-auto pb-24 lg:block">
      {categories.map((c) => (
        <a key={c.id} href={`#${c.id}`} aria-current={active === c.id || undefined}
          className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition ${active === c.id ? 'bg-[var(--c-brand)] text-[var(--c-on-brand)]' : 'hover:bg-[var(--c-surface)]'}`}>
          <span className="min-w-0 break-words">{c.name}</span>
          <span className={`tabular text-xs font-medium ${active === c.id ? 'opacity-80' : muted}`}>{c.products.length}</span>
        </a>
      ))}
    </nav>
  );
}

function CategoryTabs({ categories }: { categories: { id: string; name: string }[] }) {
  const active = useActiveCategory(categories);
  const strip = useFollow(active, 'x');

  return (
    <nav ref={strip} aria-label="Categorías" className="carta-tabs relative -mx-4 flex gap-2 overflow-x-auto px-4">
      {categories.map((c) => (
        <a key={c.id} href={`#${c.id}`} aria-current={active === c.id || undefined}
          className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${active === c.id ? 'bg-[var(--c-brand)] text-[var(--c-on-brand)]' : surface}`}>
          {c.name}
        </a>
      ))}
    </nav>
  );
}

function ProductCard({ product: p, layout, host, onOpen }: { product: Product; layout: Carta['layout']; host: string; onOpen: () => void }) {
  const small = layout === 'cuadricula';
  if (layout !== 'lista') {
    return (
      <li>
        <button onClick={onOpen} disabled={p.soldOut}
          className={`flex h-full w-full flex-col overflow-hidden rounded-3xl text-left transition enabled:active:scale-[0.99] disabled:opacity-60 ${surface}`}>
          {p.image && (
            <span className={`relative block w-full bg-white ${small ? 'aspect-square' : 'aspect-[4/3]'} ${p.soldOut ? 'grayscale' : ''}`}>
              <Photo src={p.image} host={host} sizes={CARD_SIZES[small ? 'small' : 'big']} />
            </span>
          )}
          <span className={`flex w-full flex-1 flex-col ${small ? 'p-3' : 'p-4'}`}>
            <span className="flex items-start justify-between gap-3">
              <h3 className={`min-w-0 font-bold leading-snug [overflow-wrap:anywhere] ${small ? 'line-clamp-2 text-[0.95rem]' : 'text-lg'}`}>{p.name}</h3>
              {!small && <Price product={p} />}
            </span>
            {p.description && !small && <span className={`mt-1.5 line-clamp-2 text-sm leading-relaxed ${muted}`}>{p.description}</span>}
            <span className="mt-auto flex items-center justify-between gap-2 pt-3">
              {small ? <Price product={p} /> : <span className={`text-sm ${muted}`}>{p.options.length ? 'Elige tus opciones' : ''}</span>}
              {p.soldOut ? <span className="text-sm font-semibold">Agotado</span>
                : small ? <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${primary}`}><Plus size={18} aria-label="Agregar" /></span>
                : <span className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm ${primary}`}><Plus size={16} /> Agregar</span>}
            </span>
          </span>
        </button>
      </li>
    );
  }
  return (
    <li>
      <button onClick={onOpen} disabled={p.soldOut}
        className={`flex h-full w-full items-stretch gap-3 rounded-2xl p-3 text-left transition enabled:active:scale-[0.99] disabled:opacity-60 ${surface}`}>
        <span className="flex min-w-0 flex-1 flex-col">
          <h3 className="text-base font-bold leading-snug">{p.name}</h3>
          {p.description && <span className={`mt-1 line-clamp-2 text-sm leading-snug ${muted}`}>{p.description}</span>}
          <span className="mt-auto flex items-center justify-between gap-2 pt-3">
            <Price product={p} />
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

const Price = ({ product: p }: { product: Product }) => (
  <span className="carta-price tabular shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 font-bold">{money(p.price, p.currency)}</span>
);

/** Moves like a shop-window sign; one readable copy for screen readers and reduced motion. */
function Ticker({ text, moving }: { text: string; moving: boolean }) {
  if (!moving) return <p className="bg-[var(--c-brand)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--c-on-brand)]">{text}</p>;
  // Enough repeats to cover a wide screen; the speed stays the same for any length.
  const repeat = Math.max(2, Math.ceil(260 / (text.length + 6)));
  const copy = (hidden: boolean) => (
    <span className="flex shrink-0" aria-hidden={hidden || undefined}>
      {Array.from({ length: repeat }, (_, i) => (
        <span key={i} aria-hidden={i > 0 || undefined} className="flex shrink-0 items-center whitespace-nowrap px-5 text-sm font-semibold">{text}</span>
      ))}
    </span>
  );
  return (
    <div className="carta-ticker py-2.5" style={{ '--ticker': `${Math.round(repeat * (text.length + 6) * 0.16)}s` } as React.CSSProperties}>
      <div className="carta-ticker-track">{copy(false)}{copy(true)}</div>
    </div>
  );
}

function Banner({ carta, host }: { carta: Carta; host: string }) {
  if (!carta.promoTitle && !carta.promoText && !carta.cover) return null;
  const words = !!(carta.promoTitle || carta.promoText);
  // A photo without words is usually a finished flyer: show it whole, not cropped.
  if (carta.cover && !words) {
    return (
      <Image src={carta.cover} alt="Promoción" width={1600} height={900} priority unoptimized={!isOurs(carta.cover, host)}
        sizes="(min-width: 1024px) 1024px, 100vw" className="mx-auto mt-5 h-auto max-h-[85svh] w-auto max-w-full rounded-3xl" />
    );
  }
  return (
    <div className={`carta-banner relative mt-5 flex overflow-hidden rounded-3xl ${carta.cover ? 'min-h-52 items-end sm:min-h-72' : ''}`} data-photo={carta.cover ? '' : undefined}>
      {carta.cover && <Photo src={carta.cover} host={host} sizes="(min-width: 1024px) 1024px, 100vw" priority />}
      {carta.cover && words && <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/5" />}
      {words && (
        <div className="relative p-6 sm:p-9">
          {carta.promoTitle && <h2 className="max-w-2xl text-balance text-3xl leading-[1.12] sm:text-5xl sm:leading-[1.1]">{carta.promoTitle}</h2>}
          {carta.promoText && <p className="mt-2.5 max-w-xl text-pretty text-sm leading-relaxed opacity-95 sm:text-base">{carta.promoText}</p>}
        </div>
      )}
    </div>
  );
}

const SOCIAL = [
  { key: 'instagram', name: 'Instagram', url: 'https://www.instagram.com/', d: 'M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7Zm5 3.2a4.8 4.8 0 1 1 0 9.6 4.8 4.8 0 0 1 0-9.6Zm0 2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Zm5.1-3.5a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Z' },
  { key: 'facebook', name: 'Facebook', url: 'https://www.facebook.com/', d: 'M13.6 22v-8.2h2.8l.5-3.4h-3.3V8.2c0-1 .4-1.7 1.8-1.7h1.7V3.4c-.4 0-1.400-.2-2.600-.2-2.700 0-4.400 1.600-4.400 4.500v2.700H7.200v3.400h2.900V22h3.500Z' },
  { key: 'tiktok', name: 'TikTok', url: 'https://www.tiktok.com/@', d: 'M16.500 2h-3.300v13.300a2.700 2.700 0 1 1-2.700-2.700c.3 0 .5 0 .8.1V9.300a6 6 0 1 0 5.200 6V8.500a7.600 7.600 0 0 0 4.300 1.400V6.600a4.400 4.400 0 0 1-4.300-4.600Z' },
] as const;

function Socials({ carta }: { carta: Carta }) {
  const mine = SOCIAL.filter((s) => carta[s.key]);
  if (mine.length === 0) return null;
  return (
    <span className="flex shrink-0 gap-2">
      {mine.map((s) => (
        <a key={s.key} href={s.url + carta[s.key]} target="_blank" rel="noopener noreferrer" aria-label={s.name}
          className={`grid h-10 w-10 place-items-center rounded-full text-[var(--c-brand-text)] ${surface}`}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden><path d={s.d} /></svg>
        </a>
      ))}
    </span>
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

function CartSheet({ carta, cart, customer, setCustomer, setQty, sent, setSent, onAgain, canOrder, opening, onClose }: {
  carta: Carta; cart: PricedLine[]; customer: Customer; setCustomer: (c: Customer) => void;
  setQty: (key: string, qty: number) => void; sent: Sent | null; setSent: (s: Sent) => void; onAgain: () => void; canOrder: boolean; opening: string | null; onClose: () => void;
}) {
  const [tried, setTried] = useState(false);
  const [editing, setEditing] = useState(false);
  const set = (patch: Partial<Customer>) => setCustomer({ ...customer, ...patch });
  const clean = { ...customer, name: customer.name.trim(), address: customer.address.trim(), reference: customer.reference.trim() };
  const noName = clean.name === '';
  const noAddress = clean.mode === 'delivery' && clean.address === '';
  const fee = feeFor(carta, clean);
  // A different order gets a different code, so going back to add a drink never
  // sends new contents under the old one.
  const lines: Line[] = cart.map(({ key, productId, picks, note, qty }) => ({ key, productId, picks, note, qty }));
  const contents = JSON.stringify([lines, clean.name, clean.mode, clean.address, clean.reference]);
  const fresh = useMemo(newOrderCode, [contents]);
  const code = sent?.contents === contents ? sent.code : fresh;
  const href = `https://wa.me/${carta.phone}?text=${encodeURIComponent(orderMessage(carta, cart, clean, code))}`;

  // Not awaited: iOS only lets the tap itself open WhatsApp. If this fails, the
  // message still carries the whole order and the store answers it by hand.
  function register() {
    const body: OrderRequest = { code, lines, customer: clean, ...(sent && sent.code !== code ? { replaces: sent.code } : {}) };
    const preview = new URLSearchParams(window.location.search).get('preview');
    void fetch(`/carta/${carta.slug}/order${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`, {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => {});
    setSent({ code, contents, href, total: totalText(cart, fee ?? 0), feePending: fee === null, at: Date.now() });
    setEditing(false);
  }

  if (cart.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="font-semibold">Tu pedido está vacío</p>
        <button onClick={onClose} className={`mt-5 rounded-2xl px-6 py-3 ${primary}`}>Ver la carta</button>
      </div>
    );
  }

  if (sent?.contents === contents && !editing) {
    return <SentPanel carta={carta} sent={sent} onClose={onClose} onEdit={() => setEditing(true)} onAgain={onAgain} />;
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

/** They're back from WhatsApp: did it go out, and how to pay. */
function SentPanel({ carta, sent, onClose, onEdit, onAgain }: { carta: Carta; sent: Sent; onClose: () => void; onEdit: () => void; onAgain: () => void }) {
  return (
    <>
      <div className="flex items-center gap-2 border-b p-3">
        <button onClick={onClose} aria-label="Volver a la carta" className="grid h-10 w-10 place-items-center rounded-full"><ArrowLeft size={20} /></button>
        <h2 className="text-xl">Pedido #{sent.code}</h2>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-5">
        <div>
          <p className="text-lg font-semibold">¿Ya enviaste el mensaje?</p>
          <p className={`mt-1 text-sm ${muted}`}>{carta.title} recibe tu pedido cuando lo envías en WhatsApp.</p>
          <a href={sent.href} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-2xl border-2 px-4 py-2.5 text-sm font-semibold">
            <MessageCircle size={17} /> Abrir WhatsApp otra vez
          </a>
        </div>
        <div className="border-t pt-5">
          <p className="flex items-baseline justify-between font-semibold"><span>{sent.feePending ? 'Subtotal' : 'Total'}</span><span className="tabular text-2xl">{sent.total}</span></p>
          {sent.feePending ? (
            <p className={`mt-2 text-sm ${muted}`}>{carta.title} te confirma el total con el delivery por WhatsApp.</p>
          ) : carta.payments.length > 0 && (
            <>
              <p className={`mt-2 text-sm ${muted}`}>Cuando te confirmen el pedido, paga aquí y envía la captura por el mismo chat.</p>
              <ul className="mt-3 space-y-2">{carta.payments.map((p) => <PayRow key={p.label} pay={p} />)}</ul>
            </>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button onClick={onEdit} className="rounded-2xl border-2 px-3 py-3.5 text-sm font-semibold">Cambiar mi pedido</button>
        <button onClick={onAgain} className="rounded-2xl border-2 px-3 py-3.5 text-sm font-semibold">Hacer otro pedido</button>
      </div>
    </>
  );
}

function PayRow({ pay }: { pay: Carta['payments'][number] }) {
  const [copied, setCopied] = useState(false);
  const digits = pay.phone.replace(/\D/g, '').replace(/^51(?=9\d{8}$)/, '');
  return (
    <li className="flex items-center gap-3 rounded-2xl border p-3.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-base font-bold text-white" style={{ background: pay.label === 'Yape' ? '#742284' : '#00857f' }} aria-hidden>{pay.label[0]}</span>
      <span className="min-w-0 flex-1">
        <span className="tabular block font-semibold">{pay.label} · {digits.length === 9 ? digits.replace(/(\d{3})(?=\d)/g, '$1 ') : pay.phone}</span>
        {pay.name && <span className={`block text-sm ${muted}`}>A nombre de {pay.name}</span>}
      </span>
      <button onClick={() => navigator.clipboard?.writeText(digits).then(() => setCopied(true), () => {})} aria-label={`Copiar número de ${pay.label}`}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-sm font-semibold">
        {copied ? <><Check size={15} /> Copiado</> : <><Copy size={15} /> Copiar</>}
      </button>
    </li>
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
        </div>
      </div>
      {carta.madeWith && <p className={`mt-10 text-center text-xs ${muted}`}>
        <a href={`${SITE_URL}/?utm_source=carta&utm_medium=referral&utm_campaign=${carta.slug}`} target="_blank" rel="noopener" className="hover:underline">Hecho con WABOS</a>
      </p>}
    </footer>
  );
}
