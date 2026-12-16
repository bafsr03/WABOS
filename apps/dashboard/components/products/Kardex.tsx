'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ScrollText, PackagePlus, ClipboardCheck, Download, AlertTriangle, CalendarDays, ArrowDownLeft, ArrowUpRight, Pencil, Check, X } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Card, Button, EmptyState } from '@/components/ui/primitives';
import ProductThumb from '@/components/pos/ProductThumb';
import {
  type KardexData, type KardexRow, type KLine, type Product, type RestockItem,
  money, qtyFmt, paceFmt, daysFmt, shortDate,
} from './types';

// Kardex valorizado: one product's card of existencias — every entrada and
// salida with its unit cost, and the running balance in units and soles —
// valued with costo promedio ponderado. Monthly by default, because that's how
// it's filed; downloadable as a spreadsheet for the accountant.

type Period = 'month' | 'prev' | '30d' | 'all';
const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'Este mes' },
  { id: 'prev', label: 'Mes anterior' },
  { id: '30d', label: '30 días' },
  { id: 'all', label: 'Todo' },
];

// SUNAT Tabla 12 (tipo de operación), for the exported sheet.
const OPERATION: Record<KardexRow['kind'], string> = {
  opening: '16', entry: '02', sale: '01', void: '05', adjustment: '99', count: '99', import: '99',
};

const dayFmt = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('es-PE', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(/\./g, '');
};
// Unit costs keep up to 4 decimals (2.198, not "2.20"), so qty × c.u. visibly
// equals the total — but never fewer than 2.
const cu = (n: number) => n.toFixed(4).replace(/(\.\d\d\d?)0+$/, '$1').replace(/(\.\d\d)0$/, '$1');
const periodLabel = (k: KardexData) =>
  !k.from ? 'Todo el historial' : k.from === k.to ? dayFmt(k.from) : `${dayFmt(k.from)} – ${dayFmt(k.to ?? k.today)}`;

export default function Kardex({ products, productId, insight, onPick, onRestock, onCount, reloadKey, toast }: {
  products: Product[];
  productId: number | null;
  insight?: RestockItem;
  onPick: (id: number | null) => void;
  onRestock: (id: number) => void;
  onCount: (p: { id: number; name: string; stock: number | null }) => void;
  reloadKey: number;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [period, setPeriod] = useState<Period>('month');
  const [month, setMonth] = useState('');
  const [data, setData] = useState<KardexData | null>(null);
  const [loading, setLoading] = useState(false);
  const req = useRef(0);

  useEffect(() => {
    if (!productId) { setData(null); return; }
    const id = ++req.current;
    setLoading(true);
    const qs = month ? `month=${month}` : `period=${period}`;
    api<KardexData>(`/api/inventory/kardex/${productId}?${qs}`)
      .then((d) => { if (id === req.current) setData(d); })
      .catch((err) => { if (id === req.current) { setData(null); toast(err.message ?? 'No se pudo cargar el kardex', 'error'); } })
      .finally(() => { if (id === req.current) setLoading(false); });
  }, [productId, period, month, reloadKey, toast]);

  if (!productId) return <ProductPicker products={products} onPick={onPick} />;

  const k = data && data.product.id === productId ? data : null;
  const p = k?.product ?? products.find((x) => x.id === productId);

  return (
    <div>
      {/* Product header */}
      <Card className="mb-4 p-4">
        <div className="flex items-start gap-3">
          <ProductThumb name={p?.name ?? '·'} src={p?.image_path} className="h-14 w-14 text-lg" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Kardex valorizado</p>
            <p className="text-base font-semibold leading-snug text-fg">{p?.name ?? 'Producto'}</p>
            <p className="mt-0.5 text-xs text-muted">{[p?.sku, p?.category].filter(Boolean).join(' · ') || 'Costo promedio ponderado'}</p>
          </div>
          <button onClick={() => onPick(null)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand hover:bg-brand/10">Cambiar</button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact label="Stock actual" value={`${qtyFmt(p?.stock ?? 0)} u`} />
          <Fact label="Costo promedio" value={k ? `S/ ${cu(k.closing.unitCost)}` : '—'} />
          <Fact label="Valor del stock" value={k ? money(k.closing.total) : '—'} />
          <MinStockFact productId={productId} current={k?.product.min_stock ?? (p as Product | undefined)?.min_stock ?? null} fallback={insight?.min} toast={toast} />
        </div>

        {insight && (
          <p className="mt-3 rounded-xl bg-surface-2/70 px-3 py-2 text-xs text-muted">
            {paceFmt(insight.perDay)}
            {insight.status !== 'out' && daysFmt(insight.daysLeft) ? ` · ${daysFmt(insight.daysLeft)}` : ''}
            {insight.last_received_at ? ` · última compra ${shortDate(insight.last_received_at)}${insight.last_supplier ? ` (${insight.last_supplier})` : ''}` : ''}
            {insight.status !== 'ok' && <> · <span className="font-medium text-fg">sugerido pedir {insight.suggestedQty}</span></>}
          </p>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onRestock(productId)}><PackagePlus size={14} /> Reponer</Button>
          <Button variant="secondary" size="sm" onClick={() => p && onCount({ id: productId, name: p.name, stock: p.stock ?? 0 })}><ClipboardCheck size={14} /> Conteo físico</Button>
          <Button variant="secondary" size="sm" disabled={!k || k.rows.length === 0} onClick={() => k && downloadCsv(k)}><Download size={14} /> Descargar Excel</Button>
        </div>
      </Card>

      {/* Period */}
      <div className="-mx-1 mb-4 overflow-x-auto px-1">
        <div className="flex w-max items-center gap-2">
          {PERIODS.map((o) => (
            <Pill key={o.id} active={!month && period === o.id} onClick={() => { setMonth(''); setPeriod(o.id); }}>{o.label}</Pill>
          ))}
          <MonthPicker value={month} max={k?.today.slice(0, 7)} onChange={setMonth} />
        </div>
      </div>

      {k && k.mismatch !== 0 && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-warn/40 bg-warn/5 p-4">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warn" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-fg">El kardex no cuadra con el stock</p>
            <p className="mt-0.5 text-muted">
              El registro suma {qtyFmt(k.closing.qty)} u, pero el sistema tiene {qtyFmt(k.shelfStock ?? 0)} u.
              Algo se movió sin quedar registrado. Cuenta lo que hay en la tienda y regístralo para cuadrar.
            </p>
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => p && onCount({ id: productId, name: p.name, stock: p.stock ?? 0 })}>
              <ClipboardCheck size={14} /> Hacer conteo
            </Button>
          </div>
        </div>
      )}

      {!k ? (
        <Card className="h-64 animate-pulse" />
      ) : (
        <div className={cn('transition-opacity', loading && 'opacity-60')}>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Box label="Saldo inicial" line={k.opening} />
            <Box label="Entradas" qty={k.totals.inQty} total={k.totals.inTotal} tone="in" />
            <Box label="Salidas (costo de ventas)" qty={k.totals.outQty} total={k.totals.outTotal} tone="out" />
            <Box label="Saldo final" line={k.closing} strong />
          </div>

          <p className="mb-2 text-xs text-muted">{periodLabel(k)} · {k.rows.length} movimiento{k.rows.length === 1 ? '' : 's'}</p>

          {k.rows.length === 0 ? (
            <EmptyState icon={<ScrollText size={24} />} title="Sin movimientos en este periodo" desc="Prueba con otro mes o con Todo." />
          ) : (
            <>
              {/* Phone: one card per movement */}
              <Card className="divide-y divide-border overflow-hidden lg:hidden">
                <OpeningCard line={k.opening} />
                {k.rows.map((r, i) => <RowCard key={r.id ?? `o${i}`} row={r} />)}
              </Card>
              {/* Desktop: the classic three-block kardex table */}
              <Card className="hidden overflow-x-auto lg:block">
                <KardexTable k={k} />
              </Card>
            </>
          )}
          <p className="mt-3 text-xs text-subtle">
            Método: costo promedio ponderado. Las compras entran a su costo; cada salida se valoriza al costo promedio del momento.
          </p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ pieces */

function ProductPicker({ products, onPick }: { products: Product[]; onPick: (id: number) => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return products
      .filter((p) => p.track_stock === 1 && (!n || `${p.name} ${p.sku ?? ''}`.toLowerCase().includes(n)))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      .slice(0, 100);
  }, [products, q]);
  return (
    <div>
      <p className="mb-3 text-sm text-muted">Elige un producto para ver su kardex: cada entrada y salida, con su costo y el saldo.</p>
      <div className="relative mb-3">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto…"
          className="h-12 w-full rounded-2xl border border-border bg-surface pl-11 pr-4 text-base text-fg outline-none transition placeholder:text-subtle focus:border-brand/50 focus:ring-4 focus:ring-[var(--ring)]" />
      </div>
      {list.length === 0 ? (
        <EmptyState icon={<ScrollText size={24} />} title="Sin productos con inventario" desc="Activa “Controlar inventario” en un producto para llevar su kardex." />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {list.map((p) => (
            <button key={p.id} onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-surface-2/60">
              <ProductThumb name={p.name} src={p.image_path} className="h-9 w-9 text-sm" rounded="rounded-lg" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{p.name}</span>
              <span className="tabular shrink-0 text-sm text-muted">{qtyFmt(p.stock ?? 0)} u</span>
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-2/70 px-3 py-2">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="tabular mt-0.5 text-sm font-semibold text-fg">{value}</p>
    </div>
  );
}

// Stock mínimo, editable in place: the line under which this product shows up
// in "Por reponer" and raises an alert.
function MinStockFact({ productId, current, fallback, toast }: {
  productId: number; current: number | null; fallback?: number;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [saved, setSaved] = useState<number | null | undefined>(undefined);
  useEffect(() => { setSaved(undefined); setEditing(false); }, [productId]);
  const own = saved !== undefined ? saved : current;

  async function save() {
    const v = value.trim() === '' ? null : Math.max(0, Math.floor(Number(value)));
    if (v !== null && !Number.isFinite(v)) return;
    try {
      await api(`/api/products/${productId}/min-stock`, { method: 'POST', body: JSON.stringify({ minStock: v }) });
      setSaved(v); setEditing(false);
      toast(v === null ? 'Stock mínimo: el general de la tienda' : `Stock mínimo: ${v}`, 'success');
    } catch (err: any) { toast(err.message ?? 'No se pudo guardar', 'error'); }
  }

  if (editing) {
    return (
      <div className="rounded-xl bg-surface-2/70 px-3 py-2">
        <p className="text-[11px] text-muted">Stock mínimo</p>
        <div className="mt-0.5 flex items-center gap-1">
          <input value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEditing(false); }}
            placeholder={String(fallback ?? 3)}
            className="tabular h-7 w-full min-w-0 rounded-md border border-border bg-surface px-2 text-base text-fg outline-none focus:border-brand/50" />
          <button onClick={() => void save()} aria-label="Guardar" className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand text-white"><Check size={14} /></button>
          <button onClick={() => setEditing(false)} aria-label="Cancelar" className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:text-fg"><X size={14} /></button>
        </div>
      </div>
    );
  }
  return (
    <button onClick={() => { setValue(own != null ? String(own) : ''); setEditing(true); }}
      className="group rounded-xl bg-surface-2/70 px-3 py-2 text-left transition hover:bg-surface-2">
      <p className="flex items-center gap-1 text-[11px] text-muted">Stock mínimo <Pencil size={10} className="opacity-60 group-hover:opacity-100" /></p>
      <p className="tabular mt-0.5 text-sm font-semibold text-fg">
        {own ?? fallback ?? 3} u{own == null && <span className="ml-1 text-[11px] font-normal text-subtle">(general)</span>}
      </p>
    </button>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition active:scale-95',
        active ? 'border-brand bg-brand text-white shadow-[var(--shadow-card)]' : 'border-border bg-surface text-muted hover:text-fg')}>
      {children}
    </button>
  );
}

function MonthPicker({ value, max, onChange }: { value: string; max?: string; onChange: (m: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const raw = value
    ? new Date(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, 15)).toLocaleDateString('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : 'Elegir mes';
  const label = raw.charAt(0).toUpperCase() + raw.slice(1);
  return (
    <label className={cn('relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition',
      value ? 'border-brand bg-brand text-white shadow-[var(--shadow-card)]' : 'border-border bg-surface text-muted hover:text-fg')}>
      <CalendarDays size={15} /> {label}
      <input ref={ref} type="month" value={value} max={max} onChange={(e) => onChange(e.target.value)}
        onClick={() => { try { ref.current?.showPicker?.(); } catch { /* opens natively */ } }}
        aria-label="Elegir mes" className="absolute inset-0 h-full w-full cursor-pointer text-base opacity-0" />
    </label>
  );
}

function Box({ label, line, qty, total, tone, strong }: { label: string; line?: KLine; qty?: number; total?: number; tone?: 'in' | 'out'; strong?: boolean }) {
  const q = line ? line.qty : qty ?? 0;
  const t = line ? line.total : total ?? 0;
  return (
    <Card className={cn('p-3', strong && 'ring-1 ring-brand/30')}>
      <p className="text-[11px] text-muted">{label}</p>
      <p className={cn('tabular mt-1 text-lg font-semibold leading-none',
        tone === 'in' ? 'text-success' : tone === 'out' ? 'text-danger' : 'text-fg')}>
        {tone === 'in' ? '+' : tone === 'out' ? '−' : ''}{qtyFmt(q)} <span className="text-xs font-normal text-muted">u</span>
      </p>
      <p className="tabular mt-1 text-xs text-muted">{money(t)}{line && line.qty > 0 ? ` · S/ ${cu(line.unitCost)} c/u` : ''}</p>
    </Card>
  );
}

function OpeningCard({ line }: { line: KLine }) {
  return (
    <div className="flex items-center justify-between bg-surface-2/50 px-4 py-2.5 text-xs">
      <span className="font-medium text-muted">Saldo inicial</span>
      <span className="tabular text-fg">{qtyFmt(line.qty)} u · {money(line.total)}</span>
    </div>
  );
}

function RowCard({ row: r }: { row: KardexRow }) {
  const io = r.in ?? r.out!;
  const isIn = !!r.in;
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className={cn('mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg', isIn ? 'bg-success/12 text-success' : 'bg-danger/10 text-danger')}>
        {isIn ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 text-sm font-medium leading-snug text-fg">{r.detail}</p>
          <p className="tabular shrink-0 text-sm font-semibold text-fg">{qtyFmt(r.balance.qty)} u</p>
        </div>
        <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs">
          <p className={cn('tabular', isIn ? 'text-success' : 'text-danger')}>
            {isIn ? '+' : '−'}{qtyFmt(io.qty)} × S/ {cu(io.unitCost)} = {money(io.total)}
          </p>
          <p className="tabular shrink-0 text-muted">{money(r.balance.total)}</p>
        </div>
        <p className="mt-0.5 text-[11px] text-subtle">
          {r.day ? `${dayFmt(r.day)} · ${r.time}` : ''}
          {r.drift !== 0 && <span className="text-warn"> · stock corregido {r.drift > 0 ? '+' : ''}{qtyFmt(r.drift)}</span>}
        </p>
      </div>
    </div>
  );
}

function KardexTable({ k }: { k: KardexData }) {
  const num = 'tabular px-2 py-2 text-right';
  const cell = (l: KLine | null, tone?: string) => l
    ? <><td className={cn(num, tone)}>{qtyFmt(l.qty)}</td><td className={num}>{cu(l.unitCost)}</td><td className={cn(num, 'border-r border-border')}>{l.total.toFixed(2)}</td></>
    : <><td className={num} /><td className={num} /><td className={cn(num, 'border-r border-border')} /></>;
  return (
    <table className="w-full min-w-[56rem] text-[13px]">
      <thead className="text-[11px] uppercase tracking-wide text-muted">
        <tr className="border-b border-border">
          <th className="px-3 py-2 text-left font-medium" rowSpan={2}>Fecha</th>
          <th className="border-r border-border px-3 py-2 text-left font-medium" rowSpan={2}>Detalle</th>
          <th className="border-r border-border px-2 py-2 text-center font-semibold text-success" colSpan={3}>Entradas</th>
          <th className="border-r border-border px-2 py-2 text-center font-semibold text-danger" colSpan={3}>Salidas</th>
          <th className="px-2 py-2 text-center font-semibold text-fg" colSpan={3}>Saldo</th>
        </tr>
        <tr className="border-b border-border">
          {['Cant.', 'C.U.', 'Total', 'Cant.', 'C.U.', 'Total', 'Cant.', 'C.U.', 'Total'].map((h, i) => (
            <th key={i} className={cn('px-2 py-1.5 text-right font-medium', (i === 2 || i === 5) && 'border-r border-border')}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-border text-fg">
        <tr className="bg-surface-2/50 text-muted">
          <td className="px-3 py-2" />
          <td className="border-r border-border px-3 py-2 font-medium">Saldo inicial</td>
          {cell(null)}{cell(null)}
          <td className={num}>{qtyFmt(k.opening.qty)}</td><td className={num}>{k.opening.qty > 0 ? cu(k.opening.unitCost) : ''}</td><td className={num}>{k.opening.total.toFixed(2)}</td>
        </tr>
        {k.rows.map((r, i) => (
          <tr key={r.id ?? `o${i}`} className="hover:bg-surface-2/40">
            <td className="tabular whitespace-nowrap px-3 py-2 text-muted">{r.day ? `${dayFmt(r.day)} ${r.time}` : '—'}</td>
            <td className="border-r border-border px-3 py-2">
              {r.detail}
              {r.drift !== 0 && <span className="ml-1 text-[11px] text-warn">(stock corregido {r.drift > 0 ? '+' : ''}{qtyFmt(r.drift)})</span>}
            </td>
            {cell(r.in, 'text-success')}
            {cell(r.out, 'text-danger')}
            <td className={cn(num, 'font-medium')}>{qtyFmt(r.balance.qty)}</td>
            <td className={num}>{r.balance.qty > 0 ? cu(r.balance.unitCost) : ''}</td>
            <td className={cn(num, 'font-medium')}>{r.balance.total.toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot className="border-t-2 border-border font-semibold text-fg">
        <tr>
          <td className="px-3 py-2" />
          <td className="border-r border-border px-3 py-2">Totales del periodo</td>
          <td className={cn(num, 'text-success')}>{qtyFmt(k.totals.inQty)}</td><td className={num} /><td className={cn(num, 'border-r border-border')}>{k.totals.inTotal.toFixed(2)}</td>
          <td className={cn(num, 'text-danger')}>{qtyFmt(k.totals.outQty)}</td><td className={num} /><td className={cn(num, 'border-r border-border')}>{k.totals.outTotal.toFixed(2)}</td>
          <td className={num}>{qtyFmt(k.closing.qty)}</td><td className={num}>{k.closing.qty > 0 ? cu(k.closing.unitCost) : ''}</td><td className={num}>{k.closing.total.toFixed(2)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

// A CSV Excel opens directly (UTF-8 BOM so "ñ" survives), laid out like the
// registro de inventario permanente valorizado: three blocks, one row per movement.
function downloadCsv(k: KardexData) {
  const q = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const n = (x: number | undefined | null, d = 2) => (x == null ? '' : x.toFixed(d));
  const lines: string[] = [
    q(`Kardex valorizado — ${k.product.name}`),
    q(`Código: ${k.product.sku ?? '—'}`),
    q(`Periodo: ${periodLabel(k)}`),
    q('Método de valuación: Costo promedio ponderado'),
    '',
    ['Fecha', 'Hora', 'Tipo de operación (Tabla 12)', 'Detalle',
      'Entrada cantidad', 'Entrada costo unitario', 'Entrada costo total',
      'Salida cantidad', 'Salida costo unitario', 'Salida costo total',
      'Saldo cantidad', 'Saldo costo unitario', 'Saldo costo total'].map(q).join(','),
    ['', '', '16', 'Saldo inicial', '', '', '', '', '', '', n(k.opening.qty, 2), n(k.opening.unitCost, 4), n(k.opening.total)].map(q).join(','),
    ...k.rows.map((r) => [
      r.day, r.time, r.ref_type === 'product' ? '16' : OPERATION[r.kind], r.detail,
      n(r.in?.qty), n(r.in?.unitCost, 4), n(r.in?.total),
      n(r.out?.qty), n(r.out?.unitCost, 4), n(r.out?.total),
      n(r.balance.qty), n(r.balance.unitCost, 4), n(r.balance.total),
    ].map(q).join(',')),
    ['', '', '', 'Totales', n(k.totals.inQty), '', n(k.totals.inTotal), n(k.totals.outQty), '', n(k.totals.outTotal), n(k.closing.qty), n(k.closing.unitCost, 4), n(k.closing.total)].map(q).join(','),
  ];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = k.product.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  a.href = url;
  a.download = `kardex-${slug || k.product.id}-${k.from ?? 'todo'}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
