'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ShoppingCart, Lock, ArrowRight, History, ChevronRight } from 'lucide-react';
import Shell from '@/components/Shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { PageHeader, PageBody, Card, EmptyState } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import type { DaySummary } from '@/lib/types';
import { SearchBar, ProductResults, useProductMatches, pickOnEnter } from '@/components/pos/ProductSearch';
import CartList from '@/components/pos/CartList';
import Checkout from '@/components/pos/Checkout';
import CameraIdentify from '@/components/pos/CameraIdentify';
import { type Line, type PayMethod, type PosProduct, isOut, lineKey, money, round2, toLine } from '@/components/pos/types';
import SaleRow from '@/components/sales/SaleRow';
import SaleDetail from '@/components/sales/SaleDetail';
import AssignItemsModal from '@/components/sales/AssignItemsModal';
import DocumentSheet from '@/components/documents/DocumentSheet';
import type { HistoryPage, HistorySale } from '@/components/sales/types';

// The register, in the order the sketch draws it: find the product (search or
// camera), see the sale add up, Cobrar, say how they paid, celebrate. The day's
// numbers sit below the working area — you look at them a few times a day, but
// you sell all day.
//
// Phone: the cart is the page; opening search swaps it for the full product
// list, and a floating Cobrar bar stays above the nav bar throughout.
// Desktop: list on the left, cart on the right, both always visible.

interface SessionInfo { day: string; session: { status: 'open' | 'closed' } | null }

export default function SalesPage() {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [sales, setSales] = useState<HistorySale[]>([]);
  const [moreToday, setMoreToday] = useState(false);
  const [summary, setSummary] = useState<DaySummary | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [assigning, setAssigning] = useState<HistorySale | null>(null);
  const [documenting, setDocumenting] = useState<HistorySale | null>(null);
  const [openSale, setOpenSale] = useState<HistorySale | null>(null);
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
    api<HistoryPage>('/api/sales/history?range=today&limit=100')
      .then((r) => { setSales(r.sales); setMoreToday(r.nextCursor !== null); }).catch(() => {});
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

  const cartCount = round2(lines.reduce((a, l) => a + l.qty, 0));
  const cartTotal = round2(lines.reduce((a, l) => a + l.qty * l.unitPrice, 0));
  // Below `lg`, search mode owns the screen; at `lg` everything shows at once.
  const offInSearch = searching && 'hidden lg:block';

  return (
    <Shell>
      {/* Bottom room for the floating Cobrar bar, which sits above the nav bar. */}
      <PageBody className={cn('max-w-6xl px-4 pt-5 sm:px-6 lg:p-8', cartCount > 0 ? 'pb-24' : 'pb-8')}>
        <div className={cn(offInSearch)}>
          <PageHeader
            title="Vender"
            subtitle="Busca o escanea, cobra, y listo."
            actions={
              <Link href="/sales/history"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-sm font-medium text-fg shadow-[var(--shadow-card)] transition hover:border-border-strong">
                <History size={15} className="text-brand" /> Historial
              </Link>
            }
          />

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
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">Ventas de hoy</h2>
              <Link href="/sales/history" className="inline-flex items-center gap-0.5 text-sm font-medium text-brand hover:underline">
                Ver historial <ChevronRight size={15} />
              </Link>
            </div>
            {sales.length === 0 ? (
              <EmptyState icon={<ShoppingCart size={24} />} title="Sin ventas todavía" desc="Tu primera venta del día aparecerá aquí." />
            ) : (
              <>
                <Card className="divide-y divide-border overflow-hidden">
                  {sales.map((s) => <SaleRow key={s.id} sale={s} methods={methods} onOpen={setOpenSale} />)}
                </Card>
                {moreToday && (
                  <Link href="/sales/history?range=today" className="mt-2 block py-2 text-center text-sm font-medium text-brand hover:underline">
                    Ver todas las ventas de hoy
                  </Link>
                )}
              </>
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

      <SaleDetail
        sale={openSale}
        methods={methods}
        today={session?.day}
        onClose={() => setOpenSale(null)}
        onChanged={() => { loadSales(); loadProducts(); }}
        onAssign={(s) => { setOpenSale(null); setAssigning(s); }}
        onDocument={(s) => { setOpenSale(null); setDocumenting(s); }}
        toast={toast}
      />
      <DocumentSheet sale={documenting} methods={methods} onClose={() => setDocumenting(null)} onSaved={loadSales} toast={toast} />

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
    { label: 'Ganancia de hoy', value: money(summary.margin),
      sub: summary.uncostedCount > 0 ? `falta el costo en ${summary.uncostedCount} venta${summary.uncostedCount === 1 ? '' : 's'}` : 'antes de tus gastos' },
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
