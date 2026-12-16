'use client';

import { forwardRef, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Camera, X, Plus, PackageOpen } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/primitives';
import ProductThumb from './ProductThumb';
import { type Line, type PosProduct, isOut, lineKey, money, stockNote, toLine } from './types';

// The register's search. Opening it shows the whole catalog straight away — the
// cashier should be able to tap, not type — and typing only narrows it. There
// are no category chips here on purpose: categories organize the catalog in
// Productos, but at the counter they were one more row to read before the list.

const MAX_ROWS = 200;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const normCode = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export const SearchBar = forwardRef<HTMLInputElement, {
  query: string;
  onQuery: (q: string) => void;
  onFocus: () => void;
  onEnter: () => void;
  onCamera: () => void;
}>(({ query, onQuery, onFocus, onEnter, onCamera }, ref) => (
  <div className="flex items-center gap-2">
    <div className="relative min-w-0 flex-1">
      <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
      {/* text-base, not text-sm: iOS zooms the page into any input under 16px. */}
      <input
        ref={ref}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onFocus={onFocus}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } }}
        placeholder="Buscar producto o código…"
        enterKeyHint="search"
        autoComplete="off"
        className="h-12 w-full rounded-2xl border border-border bg-surface pl-11 pr-10 text-base text-fg shadow-[var(--shadow-card)] outline-none transition placeholder:text-subtle focus:border-brand/50 focus:ring-4 focus:ring-[var(--ring)]"
      />
      {query && (
        <button onClick={() => onQuery('')} aria-label="Borrar búsqueda"
          className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-subtle hover:bg-surface-2 hover:text-fg">
          <X size={16} />
        </button>
      )}
    </div>
    <button onClick={onCamera} aria-label="Identificar con la cámara" title="Identificar con la cámara"
      className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand text-white shadow-[var(--shadow-card)] transition hover:bg-brand-strong active:scale-95">
      <Camera size={20} />
    </button>
  </div>
));
SearchBar.displayName = 'SearchBar';

// Every word typed must appear somewhere in the name or code, in any order:
// "kola 500" finds "Inca Kola 500 ml".
export function useProductMatches(products: PosProduct[], query: string) {
  return useMemo(() => {
    const words = norm(query.trim()).split(/\s+/).filter(Boolean);
    const active = products.filter((p) => p.active);
    const hits = words.length === 0
      ? active
      : active.filter((p) => { const hay = norm(`${p.name} ${p.sku ?? ''}`); return words.every((w) => hay.includes(w)); });
    // Sellable first, then alphabetical — an "Agotado" row is information, not a choice.
    return hits.sort((a, b) => Number(isOut(a)) - Number(isOut(b)) || a.name.localeCompare(b.name, 'es'));
  }, [products, query]);
}

// Enter in the search box: a barcode gun types the code and presses Enter, so an
// exact SKU wins; otherwise a single remaining result is obviously the one.
export function pickOnEnter(products: PosProduct[], matches: PosProduct[], query: string): PosProduct | null {
  const code = normCode(query);
  const bySku = code ? products.find((p) => p.active && p.sku && normCode(p.sku) === code) : undefined;
  if (bySku) return bySku;
  return matches.length === 1 ? matches[0] : null;
}

export function ProductResults({ matches, query, lines, onAdd, onDone, showDone }: {
  matches: PosProduct[];
  query: string;
  lines: Line[];
  onAdd: (l: Line) => void;
  onDone: () => void;
  showDone: boolean;
}) {
  const [flashId, setFlashId] = useState<number | null>(null);
  const inCart = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of lines) if (l.productId != null) m.set(l.productId, (m.get(l.productId) ?? 0) + l.qty);
    return m;
  }, [lines]);

  function pick(p: PosProduct) {
    onAdd(toLine(p));
    setFlashId(p.id);
    window.setTimeout(() => setFlashId((cur) => (cur === p.id ? null : cur)), 450);
  }

  const shown = matches.slice(0, MAX_ROWS);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-1">
        <p className="text-xs font-medium text-muted">
          {query.trim()
            ? `${matches.length} resultado${matches.length === 1 ? '' : 's'}`
            : `${matches.length} producto${matches.length === 1 ? '' : 's'}`}
        </p>
        {showDone && (
          <button onClick={onDone} className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand transition hover:bg-brand/10 lg:hidden">
            Listo
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-10 text-center">
          <PackageOpen size={26} className="text-subtle" />
          <p className="text-sm text-muted">{query.trim() ? `Nada coincide con “${query.trim()}”.` : 'Aún no tienes productos. Agrégalos en Productos.'}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {shown.map((p) => {
            const qty = inCart.get(p.id) ?? 0;
            const out = isOut(p);
            const note = stockNote(p);
            const flashing = flashId === p.id;
            // Sold out: not a dead row — the way to restock it is one tap away.
            if (out) {
              return (
                <div key={p.id} className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-2.5">
                  <ProductThumb name={p.name} src={p.image_path} className="h-14 w-14 text-lg opacity-50" />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[15px] font-medium leading-snug text-muted">{p.name}</span>
                    <span className="mt-0.5 block text-xs font-medium text-danger">Agotado{p.sku ? <span className="font-normal text-subtle"> · {p.sku}</span> : null}</span>
                  </span>
                  <span className="tabular shrink-0 text-[15px] font-semibold text-subtle">{money(p.price)}</span>
                  <Link href={`/catalog?reponer=${p.id}`}
                    className="shrink-0 rounded-full border border-brand/40 px-3 py-2 text-xs font-semibold text-brand transition hover:bg-brand/10">
                    Reponer
                  </Link>
                </div>
              );
            }
            return (
              <button
                key={p.id}
                disabled={out}
                onClick={() => pick(p)}
                className={cn(
                  'relative flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition duration-150 disabled:cursor-not-allowed disabled:opacity-50',
                  flashing ? 'scale-[.985] border-brand bg-brand/8 ring-2 ring-brand/50'
                    : qty > 0 ? 'border-brand/30 bg-surface' : 'border-border bg-surface hover:border-border-strong',
                )}
              >
                <ProductThumb name={p.name} src={p.image_path} className="h-14 w-14 text-lg" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] font-medium leading-snug text-fg">{p.name}</span>
                  <span className="mt-0.5 block text-xs text-subtle">
                    {[note, p.sku].filter(Boolean).join(' · ') || ' '}
                  </span>
                </span>
                <span className="tabular shrink-0 text-[15px] font-semibold text-fg">{money(p.price)}</span>
                <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-semibold transition',
                  qty > 0 ? 'bg-brand text-white' : 'border border-border text-brand')}>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span key={qty} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 600, damping: 30 }} className="tabular">
                      {qty > 0 ? qty : <Plus size={16} />}
                    </motion.span>
                  </AnimatePresence>
                </span>
              </button>
            );
          })}
          {matches.length > MAX_ROWS && (
            <p className="py-2 text-center text-xs text-subtle">Mostrando {MAX_ROWS} de {matches.length}. Escribe para filtrar.</p>
          )}
        </div>
      )}

      <FreeLineAdder initialName={matches.length === 0 ? query.trim() : ''} onAdd={onAdd} />
    </div>
  );
}

// A service, or an item not in the catalog — keeps the register usable for any
// business. Opens prefilled with whatever was searched when nothing matched.
function FreeLineAdder({ initialName, onAdd }: { initialName: string; onAdd: (l: Line) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const valid = name.trim() && Number(price) > 0;

  function add() {
    if (!valid) return;
    onAdd({ productId: null, name: name.trim(), qty: 1, unitPrice: Number(price), unitCost: null });
    setName(''); setPrice(''); setOpen(false);
  }

  if (!open) {
    return (
      <button onClick={() => { setName(initialName); setOpen(true); }}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-3 text-sm text-muted transition hover:border-brand/40 hover:text-fg">
        <Plus size={15} /> ¿No está en el catálogo? <span className="font-medium text-brand">Añadir concepto libre</span>
      </button>
    );
  }
  return (
    <div className="mt-3 rounded-2xl border border-border bg-surface p-3">
      <p className="mb-2 text-xs font-medium text-muted">Concepto libre</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Servicio, envío…" autoFocus
          className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface-2 px-3 text-base text-fg outline-none focus:border-brand/50" />
        <div className="flex gap-2">
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="Precio S/"
            onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
            className="tabular h-11 w-full rounded-xl border border-border bg-surface-2 px-3 text-base text-fg outline-none focus:border-brand/50 sm:w-28" />
          <Button onClick={add} disabled={!valid} className="h-11 shrink-0"><Plus size={15} /> Añadir</Button>
        </div>
      </div>
      <button onClick={() => setOpen(false)} className="mt-2 text-xs text-subtle hover:text-fg">Cancelar</button>
    </div>
  );
}
