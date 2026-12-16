'use client';

import { useState } from 'react';
import { Boxes, AlertTriangle, Coins, Layers, Ban, Info, PackagePlus, Share2, ScrollText, ChevronDown, CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card, Button, Badge, EmptyState, StatCard } from '@/components/ui/primitives';
import ProductThumb from '@/components/pos/ProductThumb';
import {
  type InventorySummaryData, type RestockData, type RestockItem,
  money, qtyFmt, paceFmt, daysFmt, shortDate,
} from './types';

// Inventario answers three questions, in this order: what ran out or is about
// to (and how much to order), what the shelf is worth, and how long everything
// else will last. "Reponer" opens a recepción already filled in with the
// suggested quantities, the last cost and the last supplier.

const STATUS: Record<RestockItem['status'], { label: (i: RestockItem) => string; tone: 'danger' | 'warn' | 'info' | 'neutral' }> = {
  out: { label: () => 'Agotado', tone: 'danger' },
  low: { label: (i) => `Quedan ${qtyFmt(i.stock)} · mín. ${i.min}`, tone: 'warn' },
  soon: { label: (i) => (i.daysLeft != null && i.daysLeft < 1 ? 'Se acaba hoy' : `Se acaba en ~${Math.round(i.daysLeft ?? 0)} días`), tone: 'info' },
  ok: { label: () => 'Con stock', tone: 'neutral' },
};

export default function InventorySummary({ summary, restock, onRestock, onKardex, toast }: {
  summary: InventorySummaryData | null;
  restock: RestockData | null;
  onRestock: (items: RestockItem[]) => void;
  onKardex: (productId: number) => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const items = restock?.items ?? [];
  const urgent = items.filter((i) => i.status !== 'ok');
  const fine = items.filter((i) => i.status === 'ok');

  // The order, as text the supplier can read on WhatsApp — grouped by who sold
  // it to us last, because that's who gets the message.
  async function shareOrder() {
    const bySupplier = new Map<string, RestockItem[]>();
    for (const i of urgent) {
      const k = i.last_supplier ?? '';
      bySupplier.set(k, [...(bySupplier.get(k) ?? []), i]);
    }
    const day = new Date().toLocaleDateString('es-PE', { day: 'numeric', month: 'long' });
    const blocks = [...bySupplier.entries()].map(([sup, list]) =>
      `${sup ? `*${sup}*` : '*Pedido*'}\n${list.map((i) => `• ${i.suggestedQty} × ${i.name}${i.sku ? ` (${i.sku})` : ''}`).join('\n')}`);
    const text = `Pedido · ${day}\n\n${blocks.join('\n\n')}`;
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast('Pedido copiado: pégalo en WhatsApp', 'success');
    } catch { /* share sheet dismissed */ }
  }

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Valorización" value={money(summary?.stockValue ?? 0)} icon={<Coins size={18} />} sub={`a precio de venta ${money(summary?.retailValue ?? 0)}`} />
        <StatCard label="Unidades" value={String(summary?.units ?? 0)} icon={<Layers size={18} />} sub={`${summary?.tracked ?? 0} productos con inventario`} />
        <StatCard label="Stock bajo" value={String(summary?.lowStock ?? 0)} icon={<AlertTriangle size={18} />} accent="accent" sub="en su mínimo o menos" />
        <StatCard label="Agotados" value={String(summary?.outOfStock ?? 0)} icon={<Ban size={18} />} />
      </div>

      {/* A charge raised without product detail still becomes a sale that moves
          no stock. Said out loud rather than quietly guessed at. */}
      {summary && summary.linelessSales30d > 0 && (
        <Card className="mb-6 flex items-start gap-3 p-4">
          <Info size={18} className="mt-0.5 shrink-0 text-info" />
          <div className="text-sm">
            <p className="font-medium text-fg">{summary.linelessSales30d} venta{summary.linelessSales30d === 1 ? '' : 's'} por WhatsApp sin productos asignados</p>
            <p className="mt-0.5 text-muted">
              No descontaron stock ni cuentan para tu costo. Asígnales los productos desde el historial de ventas
              para que el inventario cuadre.
            </p>
          </div>
        </Card>
      )}

      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-fg">Por reponer{urgent.length > 0 && <span className="ml-1.5 font-normal text-muted">· {urgent.length}</span>}</h2>
          <p className="mt-0.5 text-xs text-muted">Cantidades sugeridas para ~{restock?.coverDays ?? 14} días de ventas, según tu ritmo reciente.</p>
        </div>
        {urgent.length > 0 && (
          <div className="flex w-full gap-2 sm:w-auto">
            <Button variant="secondary" size="sm" className="flex-1 whitespace-nowrap sm:flex-none" onClick={shareOrder}>
              <Share2 size={14} /> Compartir<span className="hidden sm:inline"> pedido</span>
            </Button>
            <Button size="sm" className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => onRestock(urgent)}><PackagePlus size={14} /> Reponer todo</Button>
          </div>
        )}
      </div>

      {!restock ? (
        <Card className="h-40 animate-pulse" />
      ) : urgent.length === 0 ? (
        <EmptyState icon={<CheckCircle2 size={24} />} title="Nada por reponer" desc="Ningún producto está agotado, en su mínimo, ni por acabarse esta semana." />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {urgent.map((i) => <RestockRow key={i.id} item={i} onRestock={() => onRestock([i])} onKardex={() => onKardex(i.id)} />)}
        </Card>
      )}

      {fine.length > 0 && (
        <div className="mt-6">
          <button onClick={() => setShowAll((v) => !v)} className="mb-3 flex w-full items-center justify-between text-left">
            <span className="text-sm font-semibold text-fg">Con stock <span className="font-normal text-muted">· {fine.length}</span></span>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-brand">
              {showAll ? 'Ocultar' : 'Ver cuánto les alcanza'} <ChevronDown size={14} className={cn('transition', showAll && 'rotate-180')} />
            </span>
          </button>
          {showAll && (
            <Card className="divide-y divide-border overflow-hidden">
              {fine.map((i) => (
                <button key={i.id} onClick={() => onKardex(i.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-surface-2/60">
                  <ProductThumb name={i.name} src={i.image_path} className="h-9 w-9 text-sm" rounded="rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">{i.name}</span>
                    <span className="block text-xs text-muted">{paceFmt(i.perDay)}{daysFmt(i.daysLeft) ? ` · ${daysFmt(i.daysLeft)}` : ''}</span>
                  </span>
                  <span className="tabular shrink-0 text-right text-sm font-semibold text-fg">{qtyFmt(i.stock)}<span className="ml-1 text-xs font-normal text-subtle">u</span></span>
                </button>
              ))}
            </Card>
          )}
        </div>
      )}

      {summary && summary.untracked > 0 && (
        <p className="mt-4 text-xs text-muted">
          {summary.untracked} producto{summary.untracked === 1 ? '' : 's'} sin control de inventario. Actívalo en el producto si quieres seguir su stock.
        </p>
      )}
    </>
  );
}

function RestockRow({ item: i, onRestock, onKardex }: { item: RestockItem; onRestock: () => void; onKardex: () => void }) {
  const st = STATUS[i.status];
  const facts = [
    paceFmt(i.perDay),
    i.status === 'out' && i.out_since ? `agotado desde el ${shortDate(i.out_since)}` : i.status !== 'out' ? daysFmt(i.daysLeft) : null,
  ].filter(Boolean).join(' · ');
  const last = i.last_received_at
    ? `Última compra ${shortDate(i.last_received_at)}${i.last_supplier ? ` · ${i.last_supplier}` : ''}${i.last_cost != null ? ` · ${money(i.last_cost)} c/u` : ''}`
    : i.cost != null ? `Costo de catálogo ${money(i.cost)}` : 'Sin compras registradas';

  return (
    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <ProductThumb name={i.name} src={i.image_path} className="h-11 w-11 text-base" rounded="rounded-lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-[15px] font-medium leading-snug text-fg">{i.name}</p>
            <Badge tone={st.tone}>{st.label(i)}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted">{facts}</p>
          <p className="mt-0.5 text-xs text-subtle">{last}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:pl-0">
        <span className="mr-auto whitespace-nowrap text-sm text-muted sm:mr-2">
          Pedir <span className="tabular font-semibold text-fg">{i.suggestedQty}</span>
        </span>
        <Button variant="secondary" size="sm" onClick={onKardex} aria-label="Ver kardex" title="Ver kardex">
          <ScrollText size={14} /><span className="hidden sm:inline">Kardex</span>
        </Button>
        <Button size="sm" className="whitespace-nowrap" onClick={onRestock}><PackagePlus size={14} /> Reponer</Button>
      </div>
    </div>
  );
}
