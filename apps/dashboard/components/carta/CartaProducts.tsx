'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, ShoppingBag } from 'lucide-react';
import { api } from '@/lib/api';
import { Badge, Button, Card, EmptyState, Switch } from '@/components/ui/primitives';
import type { Product } from '@/components/products/types';
import OptionsEditor from './OptionsEditor';
import type { Toast } from './types';

/** Same order the public page uses: chosen first, the rest A–Z, uncategorised last. */
function sortCategories(names: string[], order: string[]): string[] {
  const rank = (n: string) => { const i = order.indexOf(n); return n === '' ? Infinity : i < 0 ? order.length : i; };
  return [...names].sort((a, b) => (rank(a) === rank(b) ? a.localeCompare(b, 'es') : rank(a) - rank(b)));
}

export default function CartaProducts({ products, order, onOrder, onChanged, toast }: {
  products: Product[]; order: string[]; onOrder: (order: string[]) => void; onChanged: () => void; toast: Toast;
}) {
  const [editing, setEditing] = useState<Product | null>(null);
  const [pending, setPending] = useState<Record<number, boolean>>({}); // shown at once, before the reload
  const categories = useMemo(() => sortCategories([...new Set(products.map((p) => p.category.trim()))], order), [products, order]);
  const movable = categories.filter(Boolean);

  function move(name: string, by: number) {
    const next = [...movable];
    const i = next.indexOf(name);
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onOrder(next);
  }

  async function setVisible(p: Product, visible: boolean) {
    setPending((s) => ({ ...s, [p.id]: visible }));
    try {
      await api(`/api/carta/products/${p.id}`, { method: 'PUT', body: JSON.stringify({ visible }) });
      onChanged();
    } catch (err: any) {
      setPending((s) => ({ ...s, [p.id]: !visible }));
      toast(err.message ?? 'No se pudo guardar', 'error');
    }
  }

  if (products.length === 0) {
    return <EmptyState icon={<ShoppingBag size={24} />} title="Aún no tienes productos" desc="Tu carta se arma con los productos de tu catálogo."
      action={<Link href="/catalog"><Button variant="secondary">Agregar productos</Button></Link>} />;
  }

  return (
    <div className="space-y-6">
      {categories.map((name) => (
        <section key={name}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-fg">{name || 'Sin categoría'}</h3>
            {name && movable.length > 1 && (
              <span className="flex">
                <Button variant="ghost" size="sm" aria-label={`Subir ${name}`} disabled={movable[0] === name} onClick={() => move(name, -1)}><ArrowUp size={16} /></Button>
                <Button variant="ghost" size="sm" aria-label={`Bajar ${name}`} disabled={movable.at(-1) === name} onClick={() => move(name, 1)}><ArrowDown size={16} /></Button>
              </span>
            )}
          </div>
          <Card className="divide-y divide-border">
            {products.filter((p) => p.category.trim() === name).map((p) => (
              <div key={p.id} className="flex items-center gap-3 p-3">
                {p.image_path && <img src={p.image_path} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-fg">{p.name}</p>
                  <p className="tabular text-xs text-muted">S/ {p.price.toFixed(2)}{p.track_stock === 1 && (p.stock ?? 0) <= 0 ? ' · Agotado' : ''}</p>
                </div>
                {p.active ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>{p.carta_options.length ? `Opciones (${p.carta_options.length})` : 'Opciones'}</Button>
                    <Switch label={`Mostrar ${p.name} en la carta`} checked={pending[p.id] ?? p.carta_visible} onChange={(v) => setVisible(p, v)} />
                  </>
                ) : <Badge>Borrador</Badge>}
              </div>
            ))}
          </Card>
        </section>
      ))}
      {editing && <OptionsEditor product={editing} onClose={() => setEditing(null)} onSaved={onChanged} toast={toast} />}
    </div>
  );
}
