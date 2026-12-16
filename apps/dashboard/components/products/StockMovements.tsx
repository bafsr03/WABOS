'use client';

import { useEffect, useState } from 'react';
import { History, Info } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Card, EmptyState, Chip } from '@/components/ui/primitives';
import { KindBadge, OriginBadge, KIND_LABEL, ORIGIN_LABEL, type StockKind, type StockOrigin } from '@/components/inventory/OriginBadge';
import { type Movement, when } from './types';

const KINDS: (StockKind | 'all')[] = ['all', 'entry', 'sale', 'void', 'adjustment', 'count', 'import'];
const ORIGINS: (StockOrigin | 'all')[] = ['all', 'dashboard', 'pos', 'ai', 'system'];

export default function StockMovements({ productFilter, filteredName, onClearProduct, onOpenKardex }: {
  productFilter: number | null;
  filteredName?: string;
  onClearProduct: () => void;
  onOpenKardex?: (productId: number) => void;
}) {
  const [movements, setMovements] = useState<Movement[]>([]);
  const [kind, setKind] = useState<StockKind | 'all'>('all');
  const [origin, setOrigin] = useState<StockOrigin | 'all'>('all');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams({ limit: '100' });
    if (kind !== 'all') params.set('kind', kind);
    if (origin !== 'all') params.set('origin', origin);
    if (productFilter) params.set('productId', String(productFilter));
    setLoaded(false);
    api<Movement[]>(`/api/stock/movements?${params}`)
      .then(setMovements).catch(() => setMovements([]))
      .finally(() => setLoaded(true));
  }, [kind, origin, productFilter]);

  const aiFilterEmpty = origin === 'ai' && loaded && movements.length === 0;

  return (
    <>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {KINDS.map((k) => (
          <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
            {k === 'all' ? 'Todos' : KIND_LABEL[k]}
          </Chip>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs text-muted">Origen:</span>
        {ORIGINS.map((o) => (
          <Chip key={o} active={origin === o} onClick={() => setOrigin(o)}>
            {o === 'all' ? 'Todos' : ORIGIN_LABEL[o]}
          </Chip>
        ))}
      </div>

      {productFilter && (
        <div className="mb-4 flex items-center gap-2 text-sm text-muted">
          <span>Mostrando solo <span className="font-medium text-fg">{filteredName ?? `producto #${productFilter}`}</span></span>
          <button onClick={onClearProduct} className="text-brand hover:underline">Ver todos</button>
        </div>
      )}

      {movements.length === 0 ? (
        aiFilterEmpty ? (
          <EmptyState
            icon={<Info size={24} />}
            title="Tu Empleado IA aún no mueve stock"
            desc="Cuando cobre por WhatsApp con productos del catálogo, los movimientos aparecerán aquí. A las ventas que se cobraron sin detalle puedes asignarles los productos desde Punto de venta."
            tall
          />
        ) : (
          <EmptyState icon={<History size={24} />} title="Sin movimientos" desc="El historial de movimientos empieza hoy: los cambios anteriores no quedaron registrados." tall />
        )
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {movements.map((m) => (
            <div key={m.id} className="flex items-center gap-3 px-4 py-3">
              <span className={cn('tabular w-14 shrink-0 text-sm font-semibold', m.qty_delta > 0 ? 'text-success' : 'text-danger')}>
                {m.qty_delta > 0 ? '+' : ''}{m.qty_delta}
              </span>
              <div className="min-w-0 flex-1">
                {m.product_id != null && onOpenKardex ? (
                  <button onClick={() => onOpenKardex(m.product_id!)} className="block max-w-full truncate text-left text-sm font-medium text-fg hover:text-brand hover:underline">
                    {m.product_name || 'Producto'}
                  </button>
                ) : (
                  <p className="truncate text-sm font-medium text-fg">{m.product_name || 'Producto eliminado'}</p>
                )}
                <p className="mt-0.5 text-xs text-muted">{when(m.moved_at)}{m.note ? ` · ${m.note}` : ''}</p>
              </div>
              <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                <KindBadge kind={m.kind} />
                <OriginBadge origin={m.origin} />
              </div>
              {m.stock_after !== null && (
                <span className="tabular w-16 shrink-0 text-right text-xs text-muted">quedan {m.stock_after}</span>
              )}
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
