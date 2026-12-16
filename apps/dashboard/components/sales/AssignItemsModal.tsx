'use client';

import { useEffect, useMemo, useState } from 'react';
import { Search, Plus, Minus } from 'lucide-react';
import { api } from '@/lib/api';
import { Input, Button } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { type Line, type PosProduct, money, round2 } from '@/components/pos/types';

// WhatsApp/AI charges become sales with no products attached: real money, but no
// stock moved and no cost recorded. Rather than guessing what was sold, this asks.
// `products` is optional: the register already holds the catalog, the history
// page fetches it only when someone actually opens this.
export default function AssignItemsModal({ sale, products: given, onClose, onSaved }: {
  sale: { id: number; total: number } | null;
  products?: PosProduct[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [picked, setPicked] = useState<Line[]>([]);
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [fetched, setFetched] = useState<PosProduct[] | null>(null);
  const toast = useToast();
  const products = given ?? fetched ?? [];

  useEffect(() => { setPicked([]); setQ(''); }, [sale?.id]);
  useEffect(() => {
    if (sale && !given && !fetched) api<PosProduct[]>('/api/products').then(setFetched).catch(() => {});
  }, [sale, given, fetched]);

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
