'use client';

import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Badge } from '@/components/ui/primitives';
import MethodIcon from '@/components/pos/MethodIcon';
import { money, type PayMethod } from '@/components/pos/types';
import { type HistorySale, fmtQty, methodOf } from './types';

// One sale in a list. What was sold comes first — the products, one per line —
// because that's the question the old amount-only rows couldn't answer. The
// amount sits on the right, and time · method · customer underneath.

const SHOWN = 3;

export default function SaleRow({ sale, methods, onOpen }: {
  sale: HistorySale;
  methods: PayMethod[];
  onOpen: (s: HistorySale) => void;
}) {
  const voided = sale.status === 'void';
  const lineless = sale.items.length === 0;
  const shown = sale.items.slice(0, SHOWN);
  const more = sale.items.length - shown.length;
  const method = methodOf(methods, sale.payment_method);

  const badges = voided || sale.discount > 0 || sale.channel !== 'pos' || lineless;

  // Header line: when · how · how much. Below it the products get the row's full
  // width — on a 320pt phone, sharing a line with the amount cut them to "Café…".
  return (
    <button
      onClick={() => onOpen(sale)}
      className="group flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-surface-2/60 active:bg-surface-2"
    >
      <span className={cn(voided && 'opacity-50 grayscale')}><MethodIcon method={method} size="sm" /></span>
      <span className="min-w-0 flex-1">
        <span className="flex h-8 items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <span className="tabular shrink-0 font-medium text-fg/80">{sale.time}</span>
            <span aria-hidden>·</span>
            <span className="shrink-0">{method.label}</span>
            {sale.contact_name && <><span aria-hidden>·</span><span className="truncate">{sale.contact_name}</span></>}
          </span>
          <span className="flex shrink-0 items-center gap-0.5">
            <span className={cn('tabular text-[15px] font-semibold', voided ? 'text-subtle line-through' : 'text-fg')}>{money(sale.total)}</span>
            <ChevronRight size={15} className="-mr-1 text-subtle transition group-hover:translate-x-0.5" />
          </span>
        </span>
        <span className={cn('block space-y-0.5', voided && 'opacity-55')}>
          {lineless ? (
            <span className="block text-[15px] font-medium leading-snug text-fg">
              {sale.channel === 'pos' ? 'Venta sin detalle' : 'Cobro por WhatsApp'}
            </span>
          ) : shown.map((it, i) => (
            <span key={i} className="flex gap-1.5 text-[15px] leading-snug text-fg">
              <span className="tabular shrink-0 font-semibold text-brand">{fmtQty(it.qty)}×</span>
              <span className="line-clamp-2 font-medium">{it.name}</span>
            </span>
          ))}
          {more > 0 && <span className="block text-xs text-subtle">+{more} producto{more === 1 ? '' : 's'} más</span>}
        </span>
        {badges && (
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {voided && <Badge tone="danger">Anulada</Badge>}
            {!voided && sale.discount > 0 && <Badge tone="brand">Descuento −{money(sale.discount)}</Badge>}
            {sale.channel !== 'pos' && <Badge tone="neutral">WhatsApp</Badge>}
            {lineless && !voided && <Badge tone="warn">Sin productos · toca para asignar</Badge>}
          </span>
        )}
      </span>
    </button>
  );
}

export function SaleRowSkeleton() {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="h-8 w-8 shrink-0 animate-pulse rounded-lg bg-surface-2" />
      <span className="flex-1 space-y-2 pt-0.5">
        <span className="block h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
        <span className="block h-3 w-1/3 animate-pulse rounded bg-surface-2" />
      </span>
      <span className="h-3.5 w-14 animate-pulse rounded bg-surface-2" />
    </div>
  );
}
