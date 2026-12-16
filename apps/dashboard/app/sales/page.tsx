'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Plus, Minus, Trash2, X, ShoppingCart, Lock, Tag, ArrowRight } from 'lucide-react';
import Shell from '@/components/Shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { PageHeader, PageBody, Card, Input, Button, Badge, EmptyState } from '@/components/ui/primitives';
import { Modal, useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import type { DaySummary } from '@/lib/types';
import { SearchBar, ProductResults, useProductMatches, pickOnEnter } from '@/components/pos/ProductSearch';
import CartList from '@/components/pos/CartList';
import Checkout from '@/components/pos/Checkout';
import CameraIdentify from '@/components/pos/CameraIdentify';
import { type Line, type PayMethod, type PosProduct, isOut, lineKey, money, round2, toLine } from '@/components/pos/types';

// The register, in the order the sketch draws it: find the product (search or
// camera), see the sale add up, Cobrar, say how they paid, celebrate. The day's
// numbers sit below the working area — you look at them a few times a day, but
// you sell all day.
//
// Phone: the cart is the page; opening search swaps it for the full product
// list, and a floating Cobrar bar stays above the nav bar throughout.
// Desktop: list on the left, cart on the right, both always visible.

interface Sale { id: number; total: number; net: number; fee_amount: number; payment_method: string; status: string; contact_name: string | null; channel: string; items: { name: string; qty: number; unit_price: number }[] }
interface SessionInfo { day: string; session: { status: 'open' | 'closed' } | null }

export default function SalesPage() {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [summary, setSummary] = useState<DaySummary | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [assigning, setAssigning] = useState<Sale | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const [lines, setLines] = useState<Line[]>([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const matches = useProductMatches(products, query);

  const loadSales = useCallback(() => {
    api<Sale[]>('/api/sales').then(setSales).catch(() => {});
    api<DaySummary>('/api/sales/day-summary').then(setSummary).catch(() => {});
  }, []);
  const loadProducts = useCallback(() => { api<PosProduct[]>('/api/products').then(setProducts).catch(() => {}); }, []);
  const loadSession = useCallback(() => { api<SessionInfo>('/api/cash/session').then(setSession).catch(() => {}); }, []);
  useEffect(() => {
    loadProducts();
    api<PayMethod[]>('/api/sales/payment-methods').then((m) => setMethods(m)).catch(() => {});
    loadSales();
    loadSession();
  }, [loadSales, loadProducts, loadSession]);

  // Refetch when the app returns to the foreground — a PWA frozen overnight and
  // reopened on a new day must re-resolve "hoy" instead of showing yesterday's list.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') { loadSales(); loadProducts(); loadSession(); } };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [loadSales, loadProducts, loadSession]);

  // Desktop: the cursor waits in the search box, which is also where a USB
  // barcode reader types. Not on a phone — that would pop the keyboard on arrival.
  useEffect(() => { if (window.matchMedia('(min-width: 64rem)').matches) searchRef.current?.focus(); }, []);

  // One cart, one way in: the list, the camera and Enter all add through here.
  const addLine = useCallback((l: Line) => setLines((prev) => {
    const key = lineKey(l);
    const idx = prev.findIndex((x) => lineKey(x) === key);
    if (idx < 0) return [...prev, l];
    const next = [...prev];
    next[idx] = { ...next[idx], qty: round2(next[idx].qty + l.qty) };
    return next;
  }), []);

  function onSearchEnter() {
    const p = pickOnEnter(products, matches, query);
    if (!p) return;
    if (isOut(p)) { toast(`${p.name} está agotado`, 'error'); return; }
    addLine(toLine(p));
    setQuery('');
  }

  function closeSearch() { setSearching(false); setQuery(''); searchRef.current?.blur(); }

  function openCheckout() {
    if (lines.length === 0) return;
    closeSearch();
    setCheckoutOpen(true);
  }

  async function clearCart() {
    if (!(await confirm({ title: 'Vaciar venta', message: 'Se quitarán todos los productos de la venta actual.', confirmLabel: 'Vaciar', danger: true }))) return;
    setLines([]);
  }

  const onRecorded = useCallback(() => { setLines([]); loadSales(); loadProducts(); }, [loadSales, loadProducts]);
  const closeCheckout = useCallback(() => setCheckoutOpen(false), []);

  async function voidSale(s: Sale) {
    if (!(await confirm({ title: 'Anular venta', message: `Se anulará la venta de ${money(s.total)} y se devolverá el stock.`, confirmLabel: 'Anular', danger: true }))) return;
    await api(`/api/sales/${s.id}/void`, { method: 'POST' });
    toast('Venta anulada', 'info');
    loadSales();
    loadProducts();
  }

  async function deleteSale(s: Sale) {
    try {
      await api(`/api/sales/${s.id}`, { method: 'DELETE' });
      toast('Venta eliminada', 'info');
      loadSales();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo eliminar', 'error');
    }
  }

  const cartCount = round2(lines.reduce((a, l) => a + l.qty, 0));
  const cartTotal = round2(lines.reduce((a, l) => a + l.qty * l.unitPrice, 0));
  // Below `lg`, search mode owns the screen; at `lg` everything shows at once.
  const offInSearch = searching && 'hidden lg:block';

  return (
    <Shell>
      {/* Bottom room for the floating Cobrar bar, which sits above the nav bar. */}
      <PageBody className={cn('max-w-6xl px-4 pt-5 sm:px-6 lg:p-8', cartCount > 0 ? 'pb-24' : 'pb-8')}>
        <div className={cn(offInSearch)}>
          <PageHeader title="Punto de venta" subtitle="Busca o escanea, cobra, y listo." />

          {session && !session.session && (
            <Link
              href="/cashflow?caja=abrir"
              className="mb-5 flex items-center gap-2 rounded-xl border border-brand/30 bg-brand/8 px-4 py-2.5 text-sm text-fg transition hover:bg-brand/12"
            >
              <Lock size={15} className="shrink-0 text-brand" />
              <span>Aún no abriste la caja de hoy.</span>
              <span className="ml-auto shrink-0 font-medium text-brand">Abrir caja</span>
            </Link>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5 lg:gap-6">
          <div className="lg:col-span-3">
            {/* Sticky on a phone so the search stays in reach while the list scrolls. */}
            <div className="sticky top-0 z-20 -mx-4 bg-bg/85 px-4 pb-3 pt-2 backdrop-blur-md sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:pt-0 lg:backdrop-blur-none">
              <SearchBar
                ref={searchRef}
                query={query}
                onQuery={(q) => { setQuery(q); setSearching(true); }}
                onFocus={() => setSearching(true)}
                onEnter={onSearchEnter}
                onCamera={() => { searchRef.current?.blur(); setCameraOpen(true); }}
              />
            </div>
            {/* Desktop: its own scroll box, so a long catalog doesn't push the day's sales off the page. */}
            <div className={cn(searching ? 'block' : 'hidden', 'lg:block lg:max-h-[calc(100svh-15rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1')}>
              <ProductResults matches={matches} query={query} lines={lines} onAdd={addLine} onDone={closeSearch} showDone={searching} />
            </div>
          </div>

          <div className={cn('lg:col-span-2', offInSearch)}>
            <div className="lg:sticky lg:top-6">
              <CartList lines={lines} setLines={setLines} onCobrar={openCheckout} onClear={clearCart} />
            </div>
          </div>
        </div>

        <div className={cn(offInSearch)}>
          <DayStrip summary={summary} methods={methods} />

          <div className="mt-8">
            <h2 className="mb-3 text-sm font-semibold text-fg">Ventas de hoy</h2>
            {sales.length === 0 ? (
              <EmptyState icon={<ShoppingCart size={24} />} title="Sin ventas todavía" desc="Tu primera venta del día aparecerá aquí." />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {sales.map((s) => {
                  const lineless = s.items.length === 0;
                  const inner = (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg">
                          {!lineless ? s.items.map((i) => `${i.qty}× ${i.name}`).join(', ') : (s.channel === 'whatsapp' ? 'Cobro WhatsApp' : 'Venta')}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">{s.contact_name ? `${s.contact_name} · ` : ''}{methods.find((m) => m.id === s.payment_method)?.label ?? s.payment_method}</p>
                      </div>
                      {s.channel === 'whatsapp' && <Badge tone="neutral">WhatsApp</Badge>}
                      {/* A lineless sale never touched stock. Offer the fix instead of guessing. */}
                      {lineless && s.status !== 'void' && (
                        <Button variant="ghost" size="sm" onClick={() => setAssigning(s)} title="Esta venta no descontó stock">
                          <Tag size={14} /> Asignar productos
                        </Button>
                      )}
                      {s.status === 'void' ? <Badge tone="danger">Anulada</Badge> : (
                        <button onClick={() => voidSale(s)} title="Anular" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-subtle transition hover:bg-danger/12 hover:text-danger"><X size={15} /></button>
                      )}
                      <div className="w-24 shrink-0 text-right">
                        <p className="tabular text-sm font-semibold text-fg">{money(s.total)}</p>
                        {s.fee_amount > 0 && <p className="tabular text-xs text-muted">neto {money(s.net)}</p>}
                      </div>
                    </>
                  );
                  if (s.status !== 'void') {
                    return <div key={s.id} className="flex items-center gap-4 px-4 py-3">{inner}</div>;
                  }
                  // Voided sales: swipe left to reveal a "Eliminar" button, then tap it to hard-delete.
                  return <VoidSaleRow key={s.id} onDelete={() => deleteSale(s)}>{inner}</VoidSaleRow>;
                })}
              </Card>
            )}
          </div>
        </div>
      </PageBody>

      <CobrarBar count={cartCount} total={cartTotal} hidden={checkoutOpen || cameraOpen} onOpen={openCheckout} />

      <Checkout
        open={checkoutOpen}
        lines={lines}
        methods={methods}
        onClose={closeCheckout}
        onRecorded={onRecorded}
        toast={toast}
      />

      <CameraIdentify
        open={cameraOpen}
        products={products}
        onClose={() => setCameraOpen(false)}
        onAdd={addLine}
        onSearch={(text) => { setCameraOpen(false); setQuery(text); setSearching(true); }}
        toast={toast}
      />

      <AssignItemsModal
        sale={assigning}
        products={products}
        onClose={() => setAssigning(null)}
        onSaved={() => { setAssigning(null); loadSales(); loadProducts(); }}
      />
    </Shell>
  );
}

/* --------------------------------------------------------------- Day KPI strip */

// Below the register on purpose: read a few times a day, not 200 times.
function DayStrip({ summary, methods }: { summary: DaySummary | null; methods: PayMethod[] }) {
  if (!summary) return null;
  const cells: { label: string; value: string; sub?: string }[] = [
    { label: 'Ventas de hoy', value: money(summary.gross), sub: `${summary.count} venta${summary.count === 1 ? '' : 's'}` },
    { label: 'Neto', value: money(summary.net), sub: summary.fees > 0 ? `comisiones ${money(summary.fees)}` : undefined },
    ...summary.byMethod.slice(0, 3).map((m) => ({
      label: methods.find((x) => x.id === m.method)?.label ?? m.method,
      value: money(m.total),
      sub: `${m.count} venta${m.count === 1 ? '' : 's'}`,
    })),
  ];
  return (
    <Card className="mt-6 overflow-x-auto">
      <div className="flex min-w-max items-stretch divide-x divide-border">
        {cells.map((c) => (
          <div key={c.label} className="min-w-[8.5rem] px-4 py-3">
            <p className="text-xs text-muted">{c.label}</p>
            <p className="tabular mt-0.5 text-lg font-semibold text-fg">{c.value}</p>
            {c.sub && <p className="mt-0.5 text-[11px] text-subtle">{c.sub}</p>}
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------- Mobile Cobrar bar */

// The phone's Cobrar button: always in reach above the nav bar, whether the
// cashier is looking at the cart or scrolling the product list.
function CobrarBar({ count, total, hidden, onOpen }: { count: number; total: number; hidden: boolean; onOpen: () => void }) {
  return (
    <AnimatePresence>
      {count > 0 && !hidden && (
        <motion.div
          initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          // Sits just above the floating nav pill — see --nav-* in globals.css.
          className="fixed inset-x-0 bottom-[calc(var(--nav-h)+var(--nav-inset)+0.5rem)] z-30 px-3 lg:hidden"
        >
          <button
            onClick={onOpen}
            className="flex h-14 w-full items-center gap-3 rounded-2xl bg-brand pl-2.5 pr-4 text-white shadow-[0_14px_32px_-12px_rgba(91,75,255,.85)] transition active:scale-[.99]"
          >
            <motion.span key={count} initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 22 }}
              className="tabular grid h-9 min-w-9 place-items-center rounded-xl bg-white/20 px-2 text-sm font-bold">{count}</motion.span>
            <span className="text-base font-semibold">Cobrar</span>
            <span className="tabular ml-auto text-lg font-semibold">{money(total)}</span>
            <ArrowRight size={18} className="shrink-0" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------ Void sale row */

// A voided sale row: swipe left to reveal the "Eliminar" button, tap it to delete.
// Deletion is deliberately a two-step (swipe → tap) so it never fires by accident.
const REVEAL = 104;
function VoidSaleRow({ children, onDelete }: { children: React.ReactNode; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative overflow-hidden">
      <button
        onClick={onDelete}
        aria-label="Eliminar"
        className="absolute inset-y-0 right-0 flex items-center gap-1.5 bg-danger px-5 text-sm font-medium text-white"
      >
        <Trash2 size={16} /> Eliminar
      </button>
      <motion.div
        drag="x"
        dragConstraints={{ left: -REVEAL, right: 0 }}
        dragElastic={0.06}
        animate={{ x: open ? -REVEAL : 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 42 }}
        onDragEnd={(_, info) => setOpen(info.offset.x < -REVEAL / 2)}
        className="relative flex cursor-grab items-center bg-surface px-4 py-3 active:cursor-grabbing"
      >
        {/* Dim only the content (bg stays opaque so the red button never bleeds through). */}
        <div className="flex flex-1 items-center gap-4 opacity-60">{children}</div>
      </motion.div>
    </div>
  );
}

/* ------------------------------------------------- Assign products to a sale */

// WhatsApp/AI charges become sales with no products attached: real money, but no
// stock moved and no cost recorded. Rather than guessing what was sold, this asks.
function AssignItemsModal({ sale, products, onClose, onSaved }: {
  sale: Sale | null;
  products: PosProduct[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [picked, setPicked] = useState<Line[]>([]);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  useEffect(() => { setPicked([]); setQ(''); }, [sale?.id]);

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    return products.filter((p) => p.active && `${p.name} ${p.sku ?? ''}`.toLowerCase().includes(needle)).slice(0, 6);
  }, [products, q]);

  const total = round2(picked.reduce((a, l) => a + l.qty * l.unitPrice, 0));

  async function save() {
    if (!sale || picked.length === 0 || saving) return;
    setSaving(true);
    try {
      await api(`/api/sales/${sale.id}/items`, {
        method: 'POST',
        body: JSON.stringify({ items: picked.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, unitCost: l.unitCost })) }),
      });
      toast('Productos asignados · stock descontado', 'success');
      onSaved();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo asignar', 'error');
    } finally { setSaving(false); }
  }

  return (
    <Modal open={sale !== null} onClose={onClose} title="Asignar productos a la venta">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Esta venta de <span className="tabular font-medium text-fg">{money(sale?.total ?? 0)}</span> se cobró por WhatsApp sin detalle.
          Indica qué se entregó para descontar el stock.
        </p>

        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto…" className="pl-10" />
          {matches.length > 0 && (
            <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
              {matches.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setQ('');
                    setPicked((prev) => prev.some((l) => l.productId === p.id)
                      ? prev
                      : [...prev, { productId: p.id, name: p.name, qty: 1, unitPrice: p.price, unitCost: p.cost }]);
                  }}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm hover:bg-surface-2"
                >
                  <span className="truncate text-fg">{p.name}</span>
                  <span className="tabular ml-3 shrink-0 text-xs text-muted">{money(p.price)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {picked.length > 0 && (
          <div className="space-y-2">
            {picked.map((l, i) => (
              <div key={l.productId ?? i} className="flex items-center gap-2 rounded-lg bg-surface-2 p-2">
                <p className="min-w-0 flex-1 truncate text-sm text-fg">{l.name}</p>
                <div className="flex items-center gap-1">
                  <button onClick={() => setPicked((prev) => prev.flatMap((x, idx) => idx === i ? (x.qty <= 1 ? [] : [{ ...x, qty: x.qty - 1 }]) : [x]))}
                    className="grid h-7 w-7 place-items-center rounded-md border border-border text-muted hover:text-fg"><Minus size={13} /></button>
                  <span className="tabular w-6 text-center text-sm">{l.qty}</span>
                  <button onClick={() => setPicked((prev) => prev.map((x, idx) => idx === i ? { ...x, qty: x.qty + 1 } : x))}
                    className="grid h-7 w-7 place-items-center rounded-md border border-border text-muted hover:text-fg"><Plus size={13} /></button>
                </div>
                <span className="tabular w-16 text-right text-sm font-medium text-fg">{money(l.qty * l.unitPrice)}</span>
              </div>
            ))}
            {sale && Math.abs(total - sale.total) > 0.01 && (
              <p className="text-xs text-muted">
                Los productos suman {money(total)} y la venta fue {money(sale.total)}. El monto cobrado no cambia — solo se registra qué salió del inventario.
              </p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={save} disabled={picked.length === 0 || saving}>{saving ? 'Guardando…' : 'Asignar y descontar'}</Button>
        </div>
      </div>
    </Modal>
  );
}
