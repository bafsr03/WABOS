'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Plus, TrendingUp } from 'lucide-react';
import { api, setFlag } from '@/lib/api';
import { Button, Card, Field, Input } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { money } from '@/components/pos/types';
import type { Product } from '@/components/products/types';

const num = (v: string) => Number(v.replace(',', '.'));

// First steps for a shop that came to know what it earns: a product with its
// cost, then a sale. The profit shows while typing, before anything is saved.
export default function ShopStart() {
  const [products, setProducts] = useState<Product[]>([]);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [stock, setStock] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const load = () => api<Product[]>('/api/products').then(setProducts).catch(() => {});
  useEffect(() => { void load(); }, []);

  const p = num(price), c = num(cost);
  const gain = price.trim() && cost.trim() && p > 0 && c >= 0 ? p - c : null;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!(p > 0)) { toast('Escribe el precio', 'error'); return; }
    if (cost.trim() && !(c >= 0)) { toast('Revisa el costo', 'error'); return; }
    const units = stock.trim() ? num(stock) : null;
    if (units !== null && !(Number.isInteger(units) && units >= 0)) { toast('El stock va en unidades enteras', 'error'); return; }
    setBusy(true);
    try {
      await api('/api/products', { method: 'POST', body: JSON.stringify({
        name: name.trim(), price: p, cost: cost.trim() ? c : null, ...(units !== null ? { trackStock: true, stock: units } : {}),
      }) });
      setName(''); setPrice(''); setCost(''); setStock('');
      await load();
      nameRef.current?.focus();
    } catch (err: any) { toast(err.message ?? 'No se pudo guardar', 'error'); } finally { setBusy(false); }
  }

  const n = products.length;
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-6">
        <h1 className="text-balance font-display text-2xl font-semibold">{n === 0 ? 'Agrega un producto que vendas seguido' : 'Listo. Ahora registra una venta'}</h1>
        <p className="mt-1.5 text-sm text-muted">{n === 0 ? 'Con su precio y lo que te cuesta, WABOS calcula cuánto ganas en cada venta.' : 'Puede ser de prueba: después la anulas. O agrega más productos.'}</p>
      </div>
      <Card className="p-4">
        <form onSubmit={add} className="space-y-3.5">
          <Field label="Producto"><Input ref={nameRef} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Polo oversize" className="text-base" /></Field>
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="Precio S/"><Input required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="45" className="text-base" /></Field>
            <Field label="Te cuesta"><Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="22" className="text-base" /></Field>
            <Field label="Tienes"><Input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="12" className="text-base" /></Field>
          </div>
          {gain !== null && (
            <p aria-live="polite" className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium ${gain >= 0 ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>
              <TrendingUp size={16} className="shrink-0" /> {gain >= 0 ? `Ganas ${money(gain)} en cada uno` : `Pierdes ${money(-gain)} en cada uno`}
            </p>
          )}
          <Button variant={n === 0 ? 'primary' : 'secondary'} className="w-full" disabled={busy || !name.trim() || !price.trim()}><Plus size={16} /> {busy ? 'Guardando…' : 'Agregar producto'}</Button>
        </form>
      </Card>
      {n > 0 && (
        <ul className="mt-5 divide-y divide-border">
          {[...products].sort((a, b) => b.id - a.id).slice(0, 6).map((x) => (
            <li key={x.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>
              {x.cost !== null && <span className="tabular shrink-0 text-xs text-muted">ganas {money(x.price - x.cost)}</span>}
              <span className="tabular shrink-0">{money(x.price)}</span>
            </li>
          ))}
          {n > 6 && <li className="py-2.5 text-sm text-muted">y {n - 6} más</li>}
        </ul>
      )}
      <div className="mt-auto pt-8">
        {/* The welcome tour would cover the first sale. It stays in «Ver tutorial». */}
        {n > 0 && <Link href="/sales" onClick={() => setFlag('onboarding_done')}><Button className="w-full py-3.5 text-base">Registrar mi primera venta <ArrowRight size={18} /></Button></Link>}
        <p className="mt-3 text-center text-xs text-muted">¿Tienes tu lista en Excel? <Link href="/catalog" className="font-medium text-brand hover:underline">Impórtala en Productos</Link></p>
      </div>
    </div>
  );
}
