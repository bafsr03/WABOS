'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, ShoppingBag, Boxes, PackagePlus, History, ScrollText } from 'lucide-react';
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
import Kardex from '@/components/products/Kardex';
import type { EntryDraft, InventorySummaryData, Product, RestockData, RestockItem } from '@/components/products/types';

// Productos is one surface with two altitudes: what the customer and the AI see
// (name, photo, price) and what the shopkeeper counts (quantities, what came in,
// who moved it). They used to be two pages, which meant two nav entries, two
// ideas of "stock bajo", and a link between them that only worked one way.

type Tab = 'productos' | 'inventario' | 'entradas' | 'kardex' | 'movimientos';
const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'productos', label: 'Productos', icon: <ShoppingBag size={15} /> },
  { id: 'inventario', label: 'Inventario', icon: <Boxes size={15} /> },
  { id: 'entradas', label: 'Entradas', icon: <PackagePlus size={15} /> },
  { id: 'kardex', label: 'Kardex', icon: <ScrollText size={15} /> },
  { id: 'movimientos', label: 'Movimientos', icon: <History size={15} /> },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);

type View = { mode: 'list' } | { mode: 'edit'; product: Product | null };

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<InventorySummaryData | null>(null);
  const [restock, setRestock] = useState<RestockData | null>(null);
  const [kardexId, setKardexId] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // "Reponer" = a recepción prefilled with what ran out; we return to where it started.
  const [draft, setDraft] = useState<{ entry: EntryDraft; back: Tab } | null>(null);
  const [pendingRestock, setPendingRestock] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('productos');
  const [view, setView] = useState<View>({ mode: 'list' });
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);
  const [productFilter, setProductFilter] = useState<number | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  const load = useCallback(() => {
    api<Product[]>('/api/products').then(setProducts).catch(() => {});
    api<InventorySummaryData>('/api/inventory/summary').then(setSummary).catch(() => {});
    api<RestockData>('/api/inventory/restock').then(setRestock).catch(() => {});
    setReloadKey((k) => k + 1);
  }, []);
  useEffect(load, [load]);

  // Read once on mount rather than with useSearchParams, which would force a
  // Suspense boundary around the whole page. ?product= comes from bookmarks and
  // from /inventory, which redirects here.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('product');
    const wanted = params.get('tab');
    const kardex = Number(params.get('kardex'));
    const reponer = Number(params.get('reponer')); // from the stock-out push and the register
    if (reponer > 0) { setPendingRestock(reponer); setTab('inventario'); }
    else if (kardex > 0) { setKardexId(kardex); setTab('kardex'); }
    else if (id) { setProductFilter(Number(id)); setTab('movimientos'); }
    else if (isTab(wanted)) setTab(wanted);
  }, []);

  // replaceState, not router.replace: the latter remounts the page and refetches.
  const openTab = (next: Tab) => {
    setTab(next);
    if (next !== 'entradas') setDraft(null);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    if (next !== 'movimientos') url.searchParams.delete('product');
    if (next !== 'kardex') url.searchParams.delete('kardex');
    url.searchParams.delete('reponer');
    window.history.replaceState(null, '', url);
  };

  const openKardex = (id: number | null) => {
    setKardexId(id);
    openTab('kardex');
    if (id) {
      const url = new URL(window.location.href);
      url.searchParams.set('kardex', String(id));
      window.history.replaceState(null, '', url);
    }
  };

  // One line per product: the suggested quantity (at least enough to get back
  // over the minimum), the last price paid, and — when they agree — the supplier.
  const startRestock = useCallback((items: RestockItem[], back: Tab) => {
    if (items.length === 0) return;
    const suppliers = new Set(items.map((i) => i.last_supplier ?? ''));
    setDraft({
      back,
      entry: {
        supplier: suppliers.size === 1 ? [...suppliers][0] : '',
        lines: items.map((i) => ({
          productId: i.id, name: i.name,
          qty: i.suggestedQty > 0 ? i.suggestedQty : Math.max(1, i.min * 2 - i.stock),
          unitCost: i.last_cost ?? i.cost,
        })),
      },
    });
    setTab('entradas');
  }, []);

  const restockProduct = useCallback((id: number, back: Tab) => {
    const insight = restock?.items.find((i) => i.id === id);
    if (insight) { startRestock([insight], back); return; }
    const p = products.find((x) => x.id === id);
    if (!p) return;
    startRestock([{
      id: p.id, name: p.name, sku: p.sku, category: p.category, image_path: p.image_path, price: p.price, cost: p.cost,
      stock: p.stock ?? 0, min_stock: p.min_stock ?? null, min: p.min_stock ?? summary?.threshold ?? 3,
      sold_window: 0, window_days: 30, perDay: 0, daysLeft: null, status: 'out', suggestedQty: 0,
      last_supplier: null, last_cost: null, last_qty: null, last_received_at: null, out_since: null,
    }], back);
  }, [restock, products, summary, startRestock]);

  // ?reponer=<id> waits for the data it needs, then opens the prefilled recepción.
  useEffect(() => {
    if (pendingRestock == null || !restock || products.length === 0) return;
    restockProduct(pendingRestock, 'inventario');
    setPendingRestock(null);
  }, [pendingRestock, restock, products, restockProduct]);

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
          products={products}
          categories={categories}
          onClose={() => setView({ mode: 'list' })}
          onSaved={() => { load(); setView({ mode: 'list' }); }}
          onDelete={(p) => remove(p, true)}
          onViewKardex={(id) => { setView({ mode: 'list' }); openKardex(id); }}
          onRestock={(id) => { setView({ mode: 'list' }); restockProduct(id, 'productos'); }}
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
            restock={restock}
            onRestock={(items) => startRestock(items, 'inventario')}
            onKardex={openKardex}
            toast={toast}
          />
        )}
        {tab === 'entradas' && (
          <StockEntries
            products={products as PickableProduct[]}
            draft={draft?.entry}
            onDraftDone={() => {
              const back = draft?.back ?? 'entradas';
              setDraft(null);
              openTab(back);
            }}
            onChanged={load}
          />
        )}
        {tab === 'kardex' && (
          <Kardex
            products={products}
            productId={kardexId}
            insight={restock?.items.find((i) => i.id === kardexId)}
            onPick={openKardex}
            onRestock={(id) => restockProduct(id, 'kardex')}
            onCount={(p) => setAdjusting(p)}
            reloadKey={reloadKey}
            toast={toast}
          />
        )}
        {tab === 'movimientos' && (
          <StockMovements
            productFilter={productFilter}
            filteredName={products.find((p) => p.id === productFilter)?.name}
            onClearProduct={() => setProductFilter(null)}
            onOpenKardex={openKardex}
          />
        )}

        <StockAdjustSheet product={adjusting} onClose={() => setAdjusting(null)} onSaved={load} />
      </PageBody>
    </Shell>
  );
}
