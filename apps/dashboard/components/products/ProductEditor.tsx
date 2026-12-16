'use client';

import { useEffect, useRef, useState } from 'react';
import { Trash2, ImagePlus, Check, Loader2, ScrollText, PackagePlus } from 'lucide-react';
import { api, uploadProductImage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Card, Input, Textarea, Field, Button, Switch } from '@/components/ui/primitives';
import StockAdjustSheet, { type AdjustTarget } from '@/components/inventory/StockAdjustSheet';
import { type Product } from './types';

export default function ProductEditor({ product, categories, onClose, onSaved, onDelete, onViewKardex, onRestock, toast }: {
  product: Product | null;
  categories: string[];
  onClose: () => void;
  onSaved: () => void;
  onDelete: (p: Product) => void;
  onViewKardex: (productId: number) => void;
  onRestock: (productId: number) => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [price, setPrice] = useState(product ? String(product.price) : '');
  const [cost, setCost] = useState(product?.cost != null ? String(product.cost) : '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [category, setCategory] = useState(product?.category ?? '');
  const [active, setActive] = useState(product ? !!product.active : true);
  const [trackStock, setTrackStock] = useState(product ? product.track_stock === 1 : false);
  const [stock, setStock] = useState(product?.stock != null ? String(product.stock) : '');
  // Empty = use the store-wide threshold (Ajustes). Saved through its own route.
  const [minStock, setMinStock] = useState(product?.min_stock != null ? String(product.min_stock) : '');
  const [image, setImage] = useState<string | null>(product?.image_path ?? null);
  // A new product has no id to upload against yet: keep the picked file and a
  // local preview, and upload it right after the product is created.
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  useEffect(() => () => { if (image?.startsWith('blob:')) URL.revokeObjectURL(image); }, [image]);
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);
  const [uploading, setUploading] = useState(false);
  const imgInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const isNew = !product;

  async function onPickImage(file: File) {
    if (file.size > 5 * 1024 * 1024) { toast('La imagen supera 5 MB', 'error'); if (imgInput.current) imgInput.current.value = ''; return; }
    if (isNew || !product) {
      setPendingImage(file);
      setImage(URL.createObjectURL(file));
      if (imgInput.current) imgInput.current.value = '';
      return;
    }
    setUploading(true);
    try {
      const res = await uploadProductImage(product.id, file);
      setImage(res.imagePath);
      toast('Imagen actualizada', 'success');
    } catch (err: any) {
      toast(err.message ?? 'No se pudo subir la imagen', 'error');
    } finally {
      setUploading(false);
      if (imgInput.current) imgInput.current.value = '';
    }
  }

  async function save() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      // Only a brand-new product sets stock from here; for an existing one the
      // quantity moves through Ajustar stock so the history stays complete.
      const stockPayload = isNew
        ? { trackStock, stock: trackStock ? Math.max(0, Math.floor(Number(stock) || 0)) : null }
        : { trackStock };
      const costPayload = { cost: cost.trim() === '' ? null : Math.max(0, Number(cost) || 0), sku: sku.trim() || null, category: category.trim() };
      const min = minStock.trim() === '' ? null : Math.max(0, Math.floor(Number(minStock) || 0));
      if (isNew) {
        const created = await api<{ id: number }>('/api/products', {
          method: 'POST',
          body: JSON.stringify({ name: name.trim(), description: description.trim(), price: Number(price) || 0, ...costPayload, ...stockPayload }),
        });
        if (trackStock && min !== null && created?.id) {
          await api(`/api/products/${created.id}/min-stock`, { method: 'POST', body: JSON.stringify({ minStock: min }) });
        }
        if (pendingImage && created?.id) {
          try {
            await uploadProductImage(created.id, pendingImage);
          } catch (err: any) {
            // The product exists either way; only the photo needs another try.
            toast(`Producto agregado, pero la foto no se subió: ${err.message ?? 'inténtalo de nuevo'}`, 'error');
            onSaved();
            return;
          }
        }
        toast('Producto agregado', 'success');
      } else {
        await api(`/api/products/${product!.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: name.trim(), description: description.trim(), price: Number(price) || 0, active, ...costPayload, ...stockPayload }),
        });
        if (trackStock && min !== (product!.min_stock ?? null)) {
          await api(`/api/products/${product!.id}/min-stock`, { method: 'POST', body: JSON.stringify({ minStock: min }) });
        }
        toast('Cambios guardados', 'success');
      }
      onSaved();
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      {/* Sticky Cancel / Save bar */}
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-surface/80 px-6 py-3 backdrop-blur lg:px-8">
        <Button variant="ghost" size="sm" onClick={onClose}>Cancelar</Button>
        <span className="truncate text-sm font-medium text-fg">{isNew ? 'Nuevo producto' : 'Editar producto'}</span>
        <Button size="sm" onClick={save} disabled={!name.trim() || saving}>
          <Check size={15} /> {saving ? 'Guardando…' : 'Guardar'}
        </Button>
      </div>

      <div className="space-y-5 p-6 lg:p-8">
        {/* Estado */}
        <Card className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-sm font-medium text-fg">Estado del producto</p>
            <p className="mt-0.5 text-xs text-muted">Los borradores no se muestran a tus clientes.</p>
          </div>
          <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-surface-2 p-1">
            {[{ v: true, l: 'Activo' }, { v: false, l: 'Borrador' }].map((o) => (
              <button
                key={o.l}
                onClick={() => setActive(o.v)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium transition',
                  active === o.v ? 'bg-surface text-fg shadow-[var(--shadow-card)]' : 'text-muted hover:text-fg',
                )}
              >
                {o.l}
              </button>
            ))}
          </div>
        </Card>

        {/* Media */}
        <Card className="p-4">
          <p className="mb-2 text-sm font-medium text-fg">Foto del producto</p>
          <input
            ref={imgInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void onPickImage(f); }}
          />
          {image ? (
            <div className="flex items-center gap-4">
              <img src={image} alt={name || 'Producto'} className="h-24 w-24 shrink-0 rounded-xl border border-border object-cover" />
              <div className="flex flex-col gap-2">
                <Button variant="secondary" size="sm" onClick={() => imgInput.current?.click()} disabled={uploading}>
                  {uploading ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />}
                  {uploading ? 'Subiendo…' : 'Cambiar foto'}
                </Button>
                <p className="text-xs text-subtle">PNG, JPG o WEBP · máx. 5 MB</p>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => imgInput.current?.click()}
              disabled={uploading}
              className="grid w-full place-items-center gap-2 rounded-xl border border-dashed border-border-strong px-6 py-10 text-center transition hover:border-brand disabled:opacity-60"
            >
              {uploading ? <Loader2 size={26} className="animate-spin text-subtle" /> : <ImagePlus size={26} className="text-subtle" />}
              <span className="text-sm font-medium text-brand">{uploading ? 'Subiendo…' : 'Agregar foto'}</span>
              <span className="text-xs text-subtle">PNG, JPG o WEBP · máx. 5 MB</span>
            </button>
          )}
        </Card>

        {/* Detalles */}
        <Card className="space-y-4 p-4">
          <Field label="Título del producto">
            {/* Only for a new product, and only with a mouse: on a phone, opening a
                product to look at it or add stock must not throw the keyboard up. */}
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Polo oversize algodón"
              autoFocus={isNew && typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches} />
          </Field>
          <Field label="Descripción" hint="Tallas, colores, materiales…">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="Describe tu producto para que el Empleado IA lo recomiende mejor." />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Precio">
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-subtle">S/</span>
                <Input value={price} onChange={(e) => setPrice(e.target.value)} type="number" step="0.1" min="0" placeholder="0.00" className="pl-9" />
              </div>
            </Field>
            <Field label="Costo">
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-subtle">S/</span>
                <Input value={cost} onChange={(e) => setCost(e.target.value)} type="number" step="0.1" min="0" placeholder="0.00" className="pl-9" />
              </div>
              <p className="mt-1 text-xs text-subtle">Para calcular tu ganancia.</p>
            </Field>
          </div>
          {Number(price) > 0 && Number(cost) > 0 && (
            <p className="text-xs text-muted">Ganancia por unidad: <span className="font-medium text-success">S/ {(Number(price) - Number(cost)).toFixed(2)}</span> ({Math.round(((Number(price) - Number(cost)) / Number(price)) * 100)}% margen)</p>
          )}
          <div className="grid grid-cols-2 gap-4">
            <Field label="Categoría" hint="Opcional — agrupa y filtra en catálogo y venta.">
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Ej. Polos" list="catalog-categories" />
              <datalist id="catalog-categories">
                {categories.map((c) => <option key={c} value={c} />)}
              </datalist>
            </Field>
            <Field label="SKU / código" hint="Opcional — para buscar rápido en el punto de venta.">
              <Input value={sku} onChange={(e) => setSku(e.target.value)} placeholder="Ej. POL-001" />
            </Field>
          </div>
        </Card>

        {/* Inventario */}
        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-fg">Controlar inventario</p>
              <p className="mt-0.5 text-xs text-muted">Cuando el stock llega a 0, el Empleado IA deja de ofrecer este producto.</p>
            </div>
            <Switch checked={trackStock} onChange={setTrackStock} label="Inventario" />
          </div>
          {trackStock && (isNew ? (
            <Field label="Stock inicial" hint="Unidades con las que empiezas.">
              <Input value={stock} onChange={(e) => setStock(e.target.value)} type="number" step="1" min="0" placeholder="0" />
            </Field>
          ) : (
            // Quantities are owned by Inventario, so every change lands in the
            // movement history instead of being silently overwritten here.
            <div className="space-y-3 rounded-xl bg-surface-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-fg">Stock actual: <span className="tabular font-semibold">{product!.stock ?? 0}</span></p>
                <Button variant="secondary" size="sm" onClick={() => setAdjusting({ id: product!.id, name: product!.name, stock: product!.stock })}>
                  Ajustar stock
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => onRestock(product!.id)}><PackagePlus size={14} /> Reponer</Button>
                <Button variant="secondary" size="sm" onClick={() => onViewKardex(product!.id)}><ScrollText size={14} /> Ver kardex</Button>
              </div>
            </div>
          ))}
          {trackStock && (
            <Field label="Stock mínimo" hint="Cuando quede esto o menos, aparece en “Por reponer” y te avisamos. Vacío = el general de la tienda.">
              <Input value={minStock} onChange={(e) => setMinStock(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" placeholder="Ej. 5" />
            </Field>
          )}
        </Card>

        <StockAdjustSheet product={adjusting} onClose={() => setAdjusting(null)} onSaved={onSaved} />

        {error && <p className="text-sm text-danger">{error}</p>}

        {!isNew && (
          <Button variant="danger" className="w-full" onClick={() => onDelete(product!)}>
            <Trash2 size={15} /> Eliminar producto
          </Button>
        )}
      </div>
    </div>
  );
}
