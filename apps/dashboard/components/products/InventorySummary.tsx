'use client';

import { Boxes, AlertTriangle, Coins, Layers, Ban, Info } from 'lucide-react';
import { Card, Button, Badge, EmptyState, StatCard } from '@/components/ui/primitives';
import { type InventorySummaryData, type LowStockRow, money } from './types';

export default function InventorySummary({ summary, lowStock, onAdjust }: {
  summary: InventorySummaryData | null;
  lowStock: LowStockRow[];
  onAdjust: (row: LowStockRow) => void;
}) {
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Valorización" value={money(summary?.stockValue ?? 0)} icon={<Coins size={18} />} sub={`venta ${money(summary?.retailValue ?? 0)}`} />
        <StatCard label="Unidades" value={String(summary?.units ?? 0)} icon={<Layers size={18} />} sub={`${summary?.tracked ?? 0} productos con inventario`} />
        <StatCard label="Stock bajo" value={String(summary?.lowStock ?? 0)} icon={<AlertTriangle size={18} />} accent="accent" sub={`${summary?.threshold ?? 3} o menos`} />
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
              No descontaron stock ni cuentan para tu costo. Asígnales los productos desde Punto de venta
              para que el inventario cuadre.
            </p>
          </div>
        </Card>
      )}

      <h2 className="mb-3 text-sm font-semibold text-fg">Se está acabando</h2>
      {lowStock.length === 0 ? (
        <EmptyState icon={<Boxes size={24} />} title="Todo con stock" desc="Ningún producto está por debajo del mínimo." tall />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {lowStock.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-4 py-3">
              <p className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{p.name}</p>
              <Badge tone={p.stock <= 0 ? 'danger' : 'warn'}>{p.stock <= 0 ? 'Agotado' : `Quedan ${p.stock}`}</Badge>
              <Button variant="secondary" size="sm" onClick={() => onAdjust(p)}>Ajustar</Button>
            </div>
          ))}
        </Card>
      )}

      {summary && summary.untracked > 0 && (
        <p className="mt-4 text-xs text-muted">
          {summary.untracked} producto{summary.untracked === 1 ? '' : 's'} sin control de inventario. Actívalo en el catálogo si quieres seguir su stock.
        </p>
      )}
    </>
  );
}
