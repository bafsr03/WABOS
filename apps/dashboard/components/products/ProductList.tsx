'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Plus, Trash2, Search, ArrowUpDown, ImageIcon, ChevronRight, ShoppingBag,
  Download, Upload, Loader2,
} from 'lucide-react';
import { apiDownload, importProductsCsv } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Card, Input, Button, Badge, EmptyState, Segmented, Chip } from '@/components/ui/primitives';
import { type Product, isOutOfStock, isLowStock } from './types';

type FilterId = 'all' | 'active' | 'draft';
type SortId = 'recent' | 'name' | 'price';

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'active', label: 'Activos' },
  { id: 'draft', label: 'Borradores' },
];
const SORTS: { id: SortId; label: string }[] = [
  { id: 'recent', label: 'Recientes' },
  { id: 'name', label: 'Nombre' },
  { id: 'price', label: 'Precio' },
];

const money = (p: Product) => `${p.currency === 'PEN' ? 'S/' : p.currency} ${p.price.toFixed(2)}`;

export default function ProductList({ products, lowStockAt, onNew, onOpen, onDelete, onChanged, toast }: {
  products: Product[];
  lowStockAt: number;
  onNew: () => void;
  onOpen: (p: Product) => void;
  onDelete: (p: Product) => void;
  onChanged: () => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [cat, setCat] = useState<string>('all');
  const [sort, setSort] = useState<SortId>('recent');
  const [importing, setImporting] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);

  async function onExport() {
    try { await apiDownload('/api/products/export.csv', 'inventario.csv'); }
    catch (err: any) { toast(err.message ?? 'No se pudo exportar', 'error'); }
  }
  async function onTemplate() {
    try { await apiDownload('/api/products/template.csv', 'plantilla-inventario.csv'); }
    catch (err: any) { toast(err.message ?? 'No se pudo descargar la plantilla', 'error'); }
  }
  async function onImportFile(file: File) {
    setImporting(true);
    try {
      const csv = await file.text();
      const res = await importProductsCsv(csv);
      const parts = [];
      if (res.created) parts.push(`${res.created} nuevos`);
      if (res.updated) parts.push(`${res.updated} actualizados`);
      const summary = parts.length ? parts.join(', ') : 'Sin cambios';
      if (res.errors.length) {
        toast(`${summary}. ${res.errors.length} fila(s) con error (ej. fila ${res.errors[0].row}: ${res.errors[0].message})`, 'error');
      } else {
        toast(`Inventario importado: ${summary}`, 'success');
      }
      onChanged();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo importar el archivo', 'error');
    } finally {
      setImporting(false);
      if (importInput.current) importInput.current.value = '';
    }
  }

  const counts = useMemo(() => ({
    all: products.length,
    active: products.filter((p) => p.active).length,
    draft: products.filter((p) => !p.active).length,
  }), [products]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [products],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = products.filter((p) => {
      if (filter === 'active' && !p.active) return false;
      if (filter === 'draft' && p.active) return false;
      if (cat !== 'all' && p.category !== cat) return false;
      if (needle && !(`${p.name} ${p.description} ${p.category}`.toLowerCase().includes(needle))) return false;
      return true;
    });
    list = [...list];
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'price') list.sort((a, b) => b.price - a.price);
    return list;
  }, [products, q, filter, cat, sort]);

  const cycleSort = () => setSort((s) => SORTS[(SORTS.findIndex((x) => x.id === s) + 1) % SORTS.length].id);

  return (
    <>
      {/* Bulk import / export */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          ref={importInput}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImportFile(f); }}
        />
        <Button variant="secondary" size="sm" onClick={() => importInput.current?.click()} disabled={importing}>
          {importing ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
          {importing ? 'Importando…' : 'Importar CSV'}
        </Button>
        <Button variant="ghost" size="sm" onClick={onTemplate}><Download size={15} /> Descargar plantilla</Button>
        <Button variant="ghost" size="sm" onClick={onExport} disabled={products.length === 0}><Download size={15} /> Exportar</Button>
      </div>

      {/* Search + sort */}
      <div className="mb-4 flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar productos…" className="pl-10" />
        </div>
        <button
          onClick={cycleSort}
          title={`Ordenar: ${SORTS.find((s) => s.id === sort)!.label}`}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm font-medium text-muted transition hover:border-border-strong hover:text-fg"
        >
          <ArrowUpDown size={15} />
          <span className="hidden sm:inline">{SORTS.find((s) => s.id === sort)!.label}</span>
        </button>
      </div>

      <Segmented
        className="mb-4"
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((f) => ({ ...f, count: counts[f.id] }))}
      />

      {categories.length > 0 && (
        <div className="-mx-1 mb-4 flex flex-wrap gap-1.5 px-1">
          {['all', ...categories].map((c) => (
            <Chip key={c} active={cat === c} onClick={() => setCat(c)}>
              {c === 'all' ? 'Todas las categorías' : c}
            </Chip>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag size={24} />}
          title={products.length === 0 ? 'Catálogo vacío' : 'Sin resultados'}
          desc={products.length === 0 ? 'Agrega tu primer producto para empezar.' : 'Prueba con otra búsqueda o filtro.'}
          action={products.length === 0 ? <Button onClick={onNew}><Plus size={15} /> Nuevo producto</Button> : undefined}
          tall
        />
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {shown.map((p) => (
            <div
              key={p.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpen(p)}
              onKeyDown={(e) => { if (e.key === 'Enter') onOpen(p); }}
              className="group flex cursor-pointer items-center gap-4 px-4 py-3.5 transition hover:bg-surface-2"
            >
              <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-surface-2 text-subtle">
                {p.image_path
                  ? <img src={p.image_path} alt={p.name} className="h-full w-full object-cover" loading="lazy" />
                  : <ImageIcon size={20} />}
              </div>
              <div className="min-w-0 flex-1">
                <p className={cn('line-clamp-2 text-sm font-medium text-fg', !p.active && 'opacity-60')}>{p.name}</p>
                {/* Price always shows — it used to give way to the description, and
                    on a phone (where the stock badges are hidden) a row could end up
                    with neither price nor stock. */}
                <p className="mt-0.5 truncate text-xs text-muted">
                  {p.category && <span className="mr-1.5 rounded bg-surface-3 px-1.5 py-0.5 text-[11px] font-medium text-subtle">{p.category}</span>}
                  <span className="tabular font-medium text-fg/80">{money(p)}</span>
                  <span className="sm:hidden">
                    {isOutOfStock(p) ? <span className="text-danger"> · Agotado</span>
                      : p.track_stock === 1 ? ` · ${p.stock} en stock` : null}
                  </span>
                  {p.description && <span> · {p.description}</span>}
                </p>
              </div>
              <div className="hidden shrink-0 items-center gap-2 sm:flex">
                {isOutOfStock(p) ? <Badge tone="danger">Agotado</Badge>
                  : isLowStock(p, lowStockAt) ? <Badge tone="warn">Quedan {p.stock}</Badge>
                  : p.track_stock === 1 ? <Badge tone="neutral">{p.stock} en stock</Badge> : null}
                <Badge tone={p.active ? 'success' : 'neutral'}>{p.active ? 'Activo' : 'Borrador'}</Badge>
              </div>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(p); }}
                title="Eliminar"
                className="hidden h-8 w-8 shrink-0 place-items-center rounded-lg text-subtle opacity-0 transition hover:bg-danger/12 hover:text-danger group-hover:opacity-100 sm:grid"
              >
                <Trash2 size={15} />
              </button>
              <ChevronRight size={16} className="shrink-0 text-subtle" />
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
