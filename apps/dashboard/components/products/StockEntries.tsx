'use client';

import { useCallback, useEffect, useState } from 'react';
import { PackagePlus } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Card, Button, Badge, EmptyState } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import EntryEditor, { type PickableProduct } from '@/components/inventory/EntryEditor';
import { type Entry, type EntryDraft, money, when } from './types';

export default function StockEntries({ products, draft, onDraftDone, onChanged }: {
  products: PickableProduct[];
  draft?: EntryDraft | null;          // "Reponer" opens the editor prefilled
  onDraftDone?: (saved: boolean) => void;
  onChanged: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [creating, setCreating] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();

  const load = useCallback(() => { api<Entry[]>('/api/stock/entries').then(setEntries).catch(() => {}); }, []);
  useEffect(load, [load]);

  async function voidEntry(e: Entry) {
    const ok = await confirm({
      title: 'Anular recepción',
      message: `Se descontará el stock que agregó esta recepción de ${money(e.total)}${e.post_expense ? ' y se devolverá el gasto a la caja' : ''}.`,
      confirmLabel: 'Anular', danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/stock/entries/${e.id}/void`, { method: 'POST' });
      toast('Recepción anulada', 'info');
      load(); onChanged();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo anular', 'error');
    }
  }

  if (draft) {
    return (
      <EntryEditor
        key={draft.lines.map((l) => l.productId).join(',')}
        products={products}
        initial={draft}
        onCancel={() => onDraftDone?.(false)}
        onSaved={() => { load(); onChanged(); onDraftDone?.(true); }}
      />
    );
  }

  if (creating) {
    return (
      <EntryEditor
        products={products}
        onCancel={() => setCreating(false)}
        onSaved={() => { setCreating(false); load(); onChanged(); }}
      />
    );
  }

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button onClick={() => setCreating(true)}><PackagePlus size={15} /> Nueva recepción</Button>
      </div>
      {entries.length === 0 ? (
        <EmptyState icon={<PackagePlus size={24} />} title="Sin recepciones" desc="Registra la mercadería que te llega para llevar el costo real." tall />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {entries.map((e) => (
            <div key={e.id} className={cn('flex items-center gap-3 px-4 py-3', e.status === 'void' && 'opacity-60')}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg">{e.supplier || 'Sin proveedor'}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {when(e.received_at)} · {e.item_count} producto{e.item_count === 1 ? '' : 's'}{e.note ? ` · ${e.note}` : ''}
                </p>
              </div>
              {e.post_expense === 1 && <Badge tone="neutral">Gasto en caja</Badge>}
              {e.status === 'void'
                ? <Badge tone="danger">Anulada</Badge>
                : <Button variant="ghost" size="sm" onClick={() => voidEntry(e)}>Anular</Button>}
              <span className="tabular w-24 shrink-0 text-right text-sm font-semibold text-fg">{money(e.total)}</span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
