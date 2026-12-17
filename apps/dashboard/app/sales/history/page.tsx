'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Search, X, CalendarDays, Receipt, Package, Loader2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { PageHeader, PageBody, Card, Segmented, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import MethodIcon from '@/components/pos/MethodIcon';
import ProductThumb from '@/components/pos/ProductThumb';
import { money, type PayMethod } from '@/components/pos/types';
import SaleRow, { SaleRowSkeleton } from '@/components/sales/SaleRow';
import SaleDetail from '@/components/sales/SaleDetail';
import AssignItemsModal from '@/components/sales/AssignItemsModal';
import DocumentSheet from '@/components/documents/DocumentSheet';
import {
  type HistoryPage, type HistoryRange, type HistorySale, type HistorySummary,
  dayLabel, longDayLabel, daysBetween, fmtQty, methodOf, weekdayInitial,
} from '@/components/sales/types';

// Historial de ventas: what was sold, when, and how it was paid — for any day,
// not only today. Two readings of the same period:
//   Ventas    every ticket, newest first, grouped by day, tap for the receipt;
//   Productos what left the shelves, summed per product.
// The period, payment method and search apply to both, and to the totals.

const RANGES: { id: HistoryRange; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'yesterday', label: 'Ayer' },
  { id: '7d', label: '7 días' },
  { id: '30d', label: '30 días' },
  { id: 'all', label: 'Todo' },
];
const PERIOD_TITLE: Record<HistoryRange, string> = {
  today: 'Hoy', yesterday: 'Ayer', '7d': 'Últimos 7 días', '30d': 'Últimos 30 días', all: 'Todo el historial',
};

type Tab = 'sales' | 'products';

export default function SalesHistoryPage() {
  const toast = useToast();
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [range, setRange] = useState<HistoryRange>('7d');
  const [day, setDay] = useState('');
  const [method, setMethod] = useState('');
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [tab, setTab] = useState<Tab>('sales');
  const [ready, setReady] = useState(false);

  const [sales, setSales] = useState<HistorySale[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [open, setOpen] = useState<HistorySale | null>(null);
  const [assigning, setAssigning] = useState<HistorySale | null>(null);
  const [documenting, setDocumenting] = useState<HistorySale | null>(null);
  const reqId = useRef(0);

  // ?day=YYYY-MM-DD is how Caja links "ver qué se vendió" for the day it shows.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const d = p.get('day');
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) setDay(d);
    const r = p.get('range') as HistoryRange | null;
    if (r && RANGES.some((x) => x.id === r)) setRange(r);
    setReady(true);
    api<PayMethod[]>('/api/sales/payment-methods').then(setMethods).catch(() => {});
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const filterQs = useMemo(() => {
    const p = new URLSearchParams();
    if (day) p.set('day', day); else p.set('range', range);
    if (method) p.set('method', method);
    if (debouncedQ) p.set('q', debouncedQ);
    return p.toString();
  }, [day, range, method, debouncedQ]);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setLoading(true);
    api<HistoryPage>(`/api/sales/history?${filterQs}&limit=40`)
      .then((r) => { if (id === reqId.current) { setSales(r.sales); setCursor(r.nextCursor); } })
      .catch(() => { if (id === reqId.current) toast('No se pudo cargar el historial', 'error'); })
      .finally(() => { if (id === reqId.current) setLoading(false); });
    api<HistorySummary>(`/api/sales/history/summary?${filterQs}`)
      .then((s) => { if (id === reqId.current) setSummary(s); })
      .catch(() => {});
  }, [filterQs, toast]);

  useEffect(() => { if (ready) load(); }, [ready, load]);

  const loadMore = useCallback(() => {
    if (!cursor || loadingMore || loading) return;
    const id = reqId.current;
    setLoadingMore(true);
    api<HistoryPage>(`/api/sales/history?${filterQs}&limit=40&cursor=${encodeURIComponent(cursor)}`)
      .then((r) => {
        if (id !== reqId.current) return;
        setSales((prev) => [...prev, ...r.sales.filter((s) => !prev.some((p) => p.id === s.id))]);
        setCursor(r.nextCursor);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }, [cursor, loadingMore, loading, filterQs]);

  // Infinite scroll, with the button below as the fallback.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !cursor || tab !== 'sales') return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) loadMore(); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, loadMore, tab]);

  const groups = useMemo(() => {
    const out: { day: string; sales: HistorySale[] }[] = [];
    for (const s of sales) {
      const last = out[out.length - 1];
      if (last && last.day === s.day) last.sales.push(s);
      else out.push({ day: s.day, sales: [s] });
    }
    return out;
  }, [sales]);
  const dayTotals = useMemo(() => new Map(summary?.byDay.map((d) => [d.day, d]) ?? []), [summary]);

  const today = summary?.today;
  const relDay = day && today ? dayLabel(day, today) : '';
  const periodTitle = day ? (relDay === 'Hoy' || relDay === 'Ayer' ? relDay : longDayLabel(day)) : PERIOD_TITLE[range];
  const listed = summary ? summary.count + summary.voidCount : 0;

  function pickRange(r: HistoryRange) { setDay(''); setRange(r); }
  function showProductSales(name: string) { setQ(name); setTab('sales'); }

  return (
    <Shell>
      <PageBody className="max-w-3xl px-4 pb-10 pt-4 sm:px-6 lg:p-8">
        <Link href="/sales" className="mb-2 inline-flex items-center gap-0.5 rounded-lg py-1 pr-2 text-sm text-muted transition hover:text-fg">
          <ChevronLeft size={16} /> Punto de venta
        </Link>
        <PageHeader title="Historial de ventas" subtitle="Qué se vendió, cuándo y cómo se pagó." />

        {/* Search — looks inside the sale: products, customer, note, #número. */}
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Producto, cliente o #venta"
            enterKeyHint="search"
            autoComplete="off"
            className="h-12 w-full rounded-2xl border border-border bg-surface pl-11 pr-10 text-base text-fg shadow-[var(--shadow-card)] outline-none transition placeholder:text-subtle focus:border-brand/50 focus:ring-4 focus:ring-[var(--ring)]"
          />
          {q && (
            <button onClick={() => setQ('')} aria-label="Borrar búsqueda"
              className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-subtle hover:bg-surface-2 hover:text-fg">
              <X size={16} />
            </button>
          )}
        </div>

        {/* Period */}
        <div className="-mx-4 mt-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div className="flex w-max items-center gap-2">
            {RANGES.map((r) => (
              <Pill key={r.id} active={!day && range === r.id} onClick={() => pickRange(r.id)}>{r.label}</Pill>
            ))}
            <DayPicker value={day} max={today} onChange={setDay} />
          </div>
        </div>

        {/* Payment method */}
        {methods.length > 1 && (
          <div className="-mx-4 mt-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
            <div className="flex w-max items-center gap-1.5">
              <MiniChip active={!method} onClick={() => setMethod('')}>Todos los pagos</MiniChip>
              {methods.map((m) => (
                <MiniChip key={m.id} active={method === m.id} onClick={() => setMethod(method === m.id ? '' : m.id)}>
                  <MethodIcon method={m} size="xs" /> {m.label}
                </MiniChip>
              ))}
            </div>
          </div>
        )}

        <SummaryCard
          summary={summary}
          title={periodTitle}
          range={day ? null : range}
          methods={methods}
          selectedDay={day}
          onPickDay={(d) => setDay(d === day ? '' : d)}
        />

        <Segmented<Tab>
          className="mt-5"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'sales', label: 'Ventas', icon: <Receipt size={15} />, count: summary ? listed : undefined },
            { id: 'products', label: 'Productos vendidos', icon: <Package size={15} />, count: summary ? summary.products.length : undefined },
          ]}
        />

        <div className="mt-3">
          {tab === 'sales' ? (
            loading && sales.length === 0 ? (
              <Card className="divide-y divide-border overflow-hidden">{[0, 1, 2, 3].map((i) => <SaleRowSkeleton key={i} />)}</Card>
            ) : sales.length === 0 ? (
              <EmptyState
                icon={<Receipt size={24} />}
                title={debouncedQ ? `Nada coincide con “${debouncedQ}”` : 'Sin ventas en este periodo'}
                desc={debouncedQ ? 'Prueba con otra palabra o amplía el periodo.' : 'Elige otro rango de fechas.'}
              />
            ) : (
              <div className={cn('space-y-5 transition-opacity', loading && 'opacity-60')}>
                {groups.map((g) => {
                  const t = dayTotals.get(g.day);
                  return (
                    <section key={g.day}>
                      <div className="sticky top-0 z-10 -mx-4 flex items-baseline justify-between bg-bg/90 px-5 py-2 backdrop-blur-md sm:mx-0 sm:px-1">
                        <h3 className="text-sm font-semibold text-fg">{dayLabel(g.day, today)}</h3>
                        {t && (
                          <p className="tabular text-xs text-muted">
                            {t.count} venta{t.count === 1 ? '' : 's'} · <span className="font-semibold text-fg">{money(t.gross)}</span>
                          </p>
                        )}
                      </div>
                      <Card className="divide-y divide-border overflow-hidden">
                        {g.sales.map((s) => <SaleRow key={s.id} sale={s} methods={methods} onOpen={setOpen} />)}
                      </Card>
                    </section>
                  );
                })}
                <div ref={sentinel} />
                {cursor ? (
                  <button onClick={loadMore} disabled={loadingMore}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-3 text-sm font-medium text-muted transition hover:text-fg">
                    {loadingMore ? <><Loader2 size={15} className="animate-spin" /> Cargando…</> : 'Cargar más ventas'}
                  </button>
                ) : (
                  <p className="py-2 text-center text-xs text-subtle">Eso es todo en este periodo.</p>
                )}
              </div>
            )
          ) : (
            <ProductsSold summary={summary} onPick={showProductSales} />
          )}
        </div>
      </PageBody>

      <SaleDetail
        sale={open}
        methods={methods}
        today={today}
        onClose={() => setOpen(null)}
        onChanged={load}
        onAssign={(s) => { setOpen(null); setAssigning(s); }}
        onDocument={(s) => { setOpen(null); setDocumenting(s); }}
        toast={toast}
      />
      <DocumentSheet sale={documenting} methods={methods} onClose={() => setDocumenting(null)} onSaved={load} toast={toast} />
      <AssignItemsModal
        sale={assigning}
        onClose={() => setAssigning(null)}
        onSaved={() => { setAssigning(null); load(); }}
      />
    </Shell>
  );
}

/* ------------------------------------------------------------------ pieces */

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition active:scale-95',
        active ? 'border-brand bg-brand text-white shadow-[var(--shadow-card)]' : 'border-border bg-surface text-muted hover:text-fg')}>
      {children}
    </button>
  );
}

function MiniChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={cn('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border pl-1.5 pr-3 text-xs font-medium transition first:pl-3',
        active ? 'border-brand/50 bg-brand/10 text-brand' : 'border-border text-muted hover:text-fg')}>
      {children}
    </button>
  );
}

// A pill that opens the native date picker — the phone's own wheel on iOS.
function DayPicker({ value, max, onChange }: { value: string; max?: string; onChange: (d: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <label className={cn('relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition',
      value ? 'border-brand bg-brand text-white shadow-[var(--shadow-card)]' : 'border-border bg-surface text-muted hover:text-fg')}>
      <CalendarDays size={15} />
      {value ? dayLabel(value, max) : 'Elegir día'}
      <input
        ref={ref}
        type="date"
        value={value}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        onClick={() => { try { ref.current?.showPicker?.(); } catch { /* older browsers open it themselves */ } }}
        aria-label="Elegir día"
        className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0"
      />
    </label>
  );
}

function SummaryCard({ summary, title, range, methods, selectedDay, onPickDay }: {
  summary: HistorySummary | null;
  title: string;
  range: HistoryRange | null;
  methods: PayMethod[];
  selectedDay: string;
  onPickDay: (d: string) => void;
}) {
  if (!summary) {
    return <Card className="mt-4 h-40 animate-pulse p-5"><span className="sr-only">Cargando…</span></Card>;
  }
  const avg = summary.count > 0 ? summary.gross / summary.count : 0;
  // The day bars only make sense for a bounded week or month.
  const bars = (range === '7d' || range === '30d') && summary.from && summary.to ? daysBetween(summary.from, summary.to) : null;
  const byDay = new Map(summary.byDay.map((d) => [d.day, d]));
  const peak = Math.max(1, ...summary.byDay.map((d) => d.gross));
  const extras = [
    summary.discount > 0 && `descuentos ${money(summary.discount)}`,
    summary.voidCount > 0 && `${summary.voidCount} anulada${summary.voidCount === 1 ? '' : 's'}`,
  ].filter(Boolean);

  return (
    <Card className="mt-4 p-5">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">Vendido · {title}</p>
      <p className="tabular mt-1 text-3xl font-semibold tracking-tight text-fg">{money(summary.gross)}</p>
      <p className="mt-1 text-sm text-muted">
        <span className="tabular">{summary.count}</span> venta{summary.count === 1 ? '' : 's'}
        {summary.count > 0 && <> · ticket promedio <span className="tabular">{money(avg)}</span></>}
        {extras.length > 0 && <span className="text-subtle"> · {extras.join(' · ')}</span>}
      </p>

      {bars && (
        <div className="mt-4">
          <div className="flex h-20 items-end gap-[3px]">
            {bars.map((d) => {
              const v = byDay.get(d)?.gross ?? 0;
              const isSel = selectedDay === d;
              const isToday = d === summary.today;
              return (
                <button key={d} onClick={() => onPickDay(d)} title={`${dayLabel(d, summary.today)} · ${money(v)}`}
                  aria-label={`${dayLabel(d, summary.today)}: ${money(v)}`}
                  className="group flex h-full min-w-0 flex-1 items-end">
                  <span
                    className={cn('block w-full rounded-t-[4px] transition',
                      v === 0 ? 'bg-border' : isSel || isToday ? 'bg-brand' : 'bg-brand/35 group-hover:bg-brand/60')}
                    style={{ height: v === 0 ? 3 : `${Math.max(8, (v / peak) * 100)}%` }}
                  />
                </button>
              );
            })}
          </div>
          {bars.length <= 7 ? (
            <div className="mt-1.5 flex gap-[3px]">
              {bars.map((d) => (
                <span key={d} className={cn('flex-1 text-center text-[10px] font-medium', d === summary.today ? 'text-brand' : 'text-subtle')}>
                  {d === summary.today ? 'Hoy' : weekdayInitial(d)}
                </span>
              ))}
            </div>
          ) : (
            <div className="mt-1.5 flex justify-between text-[10px] text-subtle">
              <span>{dayLabel(bars[0], summary.today)}</span><span>Hoy</span>
            </div>
          )}
        </div>
      )}

      {summary.byMethod.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {summary.byMethod.map((m) => {
            const meta = methodOf(methods, m.method);
            return (
              <span key={m.method} className="inline-flex items-center gap-2 rounded-xl bg-surface-2 py-1.5 pl-1.5 pr-3 text-xs">
                <MethodIcon method={meta} size="xs" />
                <span className="text-muted">{meta.label}</span>
                <span className="tabular font-semibold text-fg">{money(m.total)}</span>
              </span>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function ProductsSold({ summary, onPick }: { summary: HistorySummary | null; onPick: (name: string) => void }) {
  if (!summary) return <Card className="h-48 animate-pulse" />;
  if (summary.products.length === 0) {
    return <EmptyState icon={<Package size={24} />} title="Ningún producto vendido" desc="En este periodo no hay ventas con productos." />;
  }
  const top = summary.products[0]?.qty ?? 1;
  return (
    <div>
      <Card className="divide-y divide-border overflow-hidden">
        {summary.products.map((p, i) => (
          <button key={`${p.product_id ?? 'n'}-${p.name}`} onClick={() => onPick(p.name)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-surface-2/60 active:bg-surface-2">
            <span className="tabular w-5 shrink-0 text-center text-xs font-semibold text-subtle">{i + 1}</span>
            <ProductThumb name={p.name} src={p.image_path} className="h-11 w-11 text-base" rounded="rounded-lg" />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[15px] font-medium leading-snug text-fg">{p.name}</span>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-surface-2">
                <span className="block h-full rounded-full bg-brand/60" style={{ width: `${Math.max(4, (p.qty / top) * 100)}%` }} />
              </span>
              <span className="mt-1 block text-xs text-muted">
                en {p.sales} venta{p.sales === 1 ? '' : 's'} · <span className="tabular">{money(p.total)}</span>
              </span>
            </span>
            <span className="tabular shrink-0 text-right">
              <span className="block text-lg font-semibold leading-none text-fg">{fmtQty(p.qty)}</span>
              <span className="text-[11px] text-subtle">vendidos</span>
            </span>
          </button>
        ))}
      </Card>
      <div className="mt-2 space-y-1 px-1 text-xs text-subtle">
        {summary.linelessCount > 0 && (
          <p>{summary.linelessCount} cobro{summary.linelessCount === 1 ? '' : 's'} por WhatsApp sin productos asignados no suma{summary.linelessCount === 1 ? '' : 'n'} aquí. Ábrelos en Ventas para asignarlos.</p>
        )}
        {summary.discount > 0 && <p>Montos por producto antes de descuentos.</p>}
      </div>
    </div>
  );
}
