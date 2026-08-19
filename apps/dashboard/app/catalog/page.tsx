'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, ShoppingBag, Boxes, PackagePlus, History } from 'lucide-react';
import Shell from '@/components/Shell';
import { api } from '@/lib/api';
import { PageHeader, PageBody, Button, Segmented } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import StockAdjustSheet, { type AdjustTarget } from '@/components/inventory/StockAdjustSheet';
import type { PickableProduct } from '@/components/inventory/EntryEditor';
import ProductList from '@/components/products/ProductList';
import ProductEditor from '@/components/products/ProductEditor';
import InventorySummary from '@/components/products/InventorySummary';
import StockEntries from '@/components/products/StockEntries';
import StockMovements from '@/components/products/StockMovements';
import type { InventorySummaryData, LowStockRow, Product } from '@/components/products/types';

// Productos is one surface with two altitudes: what the customer and the AI see
// (name, photo, price) and what the shopkeeper counts (quantities, what came in,
// who moved it). They used to be two pages, which meant two nav entries, two
// ideas of "stock bajo", and a link between them that only worked one way.

type Tab = 'productos' | 'inventario' | 'entradas' | 'movimientos';
const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'productos', label: 'Productos', icon: <ShoppingBag size={15} /> },
  { id: 'inventario', label: 'Inventario', icon: <Boxes size={15} /> },
  { id: 'entradas', label: 'Entradas', icon: <PackagePlus size={15} /> },
  { id: 'movimientos', label: 'Movimientos', icon: <History size={15} /> },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);

type View = { mode: 'list' } | { mode: 'edit'; product: Product | null };

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<InventorySummaryData | null>(null);
  const [lowStock, setLowStock] = useState<LowStockRow[]>([]);
  const [tab, setTab] = useState<Tab>('productos');
  const [view, setView] = useState<View>({ mode: 'list' });
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);
  const [productFilter, setProductFilter] = useState<number | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const load = useCallback(() => {
    api<Product[]>('/api/products').then(setProducts).catch(() => {});
    api<InventorySummaryData>('/api/inventory/summary').then(setSummary).catch(() => {});
    api<LowStockRow[]>('/api/inventory/low-stock').then(setLowStock).catch(() => {});
  }, []);
  useEffect(load, [load]);

  // Read once on mount rather than with useSearchParams, which would force a
  // Suspense boundary around the whole page. ?product= comes from bookmarks and
  // from /inventory, which redirects here.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('product');
    const wanted = params.get('tab');
    if (id) { setProductFilter(Number(id)); setTab('movimientos'); }
    else if (isTab(wanted)) setTab(wanted);
  }, []);

  // replaceState, not router.replace: the latter remounts the page and refetches.
  const openTab = (next: Tab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    if (next !== 'movimientos') url.searchParams.delete('product');
    window.history.replaceState(null, '', url);
  };

  async function remove(p: Product, back = false) {
    if (!(await confirm({ title: 'Eliminar producto', message: `Se quitará "${p.name}" del catálogo.`, confirmLabel: 'Eliminar', danger: true }))) return;
    await api(`/api/products/${p.id}`, { method: 'DELETE' });
    toast('Producto eliminado', 'info');
    load();
    if (back) setView({ mode: 'list' });
  }

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [products],
  );

  // The editor is a full-screen mode with its own save bar; showing the tab strip
  // above it would leave three tabs that lead away from unsaved work.
  if (view.mode === 'edit') {
    return (
      <Shell>
        <ProductEditor
          product={view.product}
          categories={categories}
          onClose={() => setView({ mode: 'list' })}
          onSaved={() => { load(); setView({ mode: 'list' }); }}
          onDelete={(p) => remove(p, true)}
          onViewMovements={(id) => { setView({ mode: 'list' }); setProductFilter(id); setTab('movimientos'); }}
          toast={toast}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <PageBody className="max-w-5xl p-6 lg:p-8">
        <PageHeader
          title="Productos"
          subtitle="Lo que vendes, lo que te queda y quién lo movió."
          actions={tab === 'productos'
            ? <Button onClick={() => setView({ mode: 'edit', product: null })}><Plus size={15} /> Nuevo producto</Button>
            : undefined}
        />

        <Segmented className="mb-6" value={tab} onChange={openTab} options={TABS} />

        {tab === 'productos' && (
          <ProductList
            products={products}
            lowStockAt={summary?.threshold ?? 3}
            onNew={() => setView({ mode: 'edit', product: null })}
            onOpen={(p) => setView({ mode: 'edit', product: p })}
            onDelete={(p) => remove(p)}
            onChanged={load}
            toast={toast}
          />
        )}
        {tab === 'inventario' && (
          <InventorySummary
            summary={summary}
            lowStock={lowStock}
            onAdjust={(row) => setAdjusting({ id: row.id, name: row.name, stock: row.stock })}
          />
        )}
        {tab === 'entradas' && (
          <StockEntries products={products as PickableProduct[]} onChanged={load} />
        )}
        {tab === 'movimientos' && (
          <StockMovements
            productFilter={productFilter}
            filteredName={products.find((p) => p.id === productFilter)?.name}
            onClearProduct={() => setProductFilter(null)}
          />
        )}

        <StockAdjustSheet product={adjusting} onClose={() => setAdjusting(null)} onSaved={load} />
      </PageBody>
    </Shell>
  );
}
