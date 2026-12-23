'use client';

import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui/Modal';
import { Button, Input, Select, Switch } from '@/components/ui/primitives';
import type { OptionGroup, Product } from '@/components/products/types';
import type { Toast } from './types';

// Prices stay as typed until saving, so "1." or "" don't jump while editing.
interface Draft { name: string; required: boolean; max: number; choices: { name: string; price: string }[] }
const toDraft = (g: OptionGroup): Draft => ({ ...g, choices: g.choices.map((c) => ({ name: c.name, price: c.price ? String(c.price) : '' })) });
const emptyGroup = (): Draft => ({ name: '', required: false, max: 0, choices: [{ name: '', price: '' }] });

/** What the customer picks for a product: presa, cremas, tallas, adicionales. */
export default function OptionsEditor({ product, onClose, onSaved, toast }: {
  product: Product; onClose: () => void; onSaved: () => void; toast: Toast;
}) {
  const [groups, setGroups] = useState<Draft[]>(product.carta_options.length ? product.carta_options.map(toDraft) : [emptyGroup()]);
  const [toCategory, setToCategory] = useState(false);
  const [saving, setSaving] = useState(false);
  const patch = (i: number, p: Partial<Draft>) => setGroups((gs) => gs.map((g, j) => (j === i ? { ...g, ...p } : g)));

  async function save() {
    // A row left completely blank was never meant to be an option.
    const options = groups
      .map((g) => ({ ...g, name: g.name.trim(), choices: g.choices.filter((c) => c.name.trim() || c.price.trim()).map((c) => ({ name: c.name.trim(), price: Number(c.price.replace(',', '.')) || 0 })) }))
      .filter((g) => g.name || g.choices.length);
    const repeated = options.find((g) => new Set(g.choices.map((c) => c.name)).size !== g.choices.length);
    if (repeated) { toast(`Hay opciones repetidas en «${repeated.name}»`, 'error'); return; }
    setSaving(true);
    try {
      const { updated } = await api<{ updated: number }>(`/api/carta/products/${product.id}`, { method: 'PUT', body: JSON.stringify({ options, applyToCategory: toCategory }) });
      toast(updated > 1 ? `Opciones guardadas en ${updated} productos` : 'Opciones guardadas', 'success');
      onSaved();
      onClose();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo guardar', 'error');
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`Opciones de ${product.name}`} className="max-w-lg">
      <div className="-mx-1 max-h-[60svh] space-y-4 overflow-y-auto px-1">
        {groups.map((g, i) => (
          <div key={i} className="space-y-3 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <Input aria-label="Nombre del grupo" value={g.name} maxLength={60} onChange={(e) => patch(i, { name: e.target.value })} placeholder="Ej. Elige tus cremas" />
              <Button type="button" variant="ghost" size="sm" aria-label="Eliminar grupo" onClick={() => setGroups((gs) => gs.filter((_, j) => j !== i))}><Trash2 size={16} /></Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Select aria-label="Cuántas puede elegir" value={g.max} onChange={(e) => patch(i, { max: Number(e.target.value) })} className="!w-auto">
                <option value={0}>Elige las que quiera</option>
                <option value={1}>Elige solo una</option>
                {[...new Set([2, 3, 4, 5, g.max])].filter((n) => n > 1).sort((a, b) => a - b).map((n) => <option key={n} value={n}>Elige hasta {n}</option>)}
              </Select>
              <span className="flex items-center gap-2 text-sm text-fg">Obligatorio <Switch label="Obligatorio" checked={g.required} onChange={(required) => patch(i, { required })} /></span>
            </div>
            {g.choices.map((c, k) => {
              const setChoice = (p: Partial<typeof c>) => patch(i, { choices: g.choices.map((x, j) => (j === k ? { ...x, ...p } : x)) });
              return (
                <div key={k} className="flex items-center gap-2">
                  <Input aria-label="Opción" value={c.name} maxLength={60} onChange={(e) => setChoice({ name: e.target.value })} placeholder="Ej. Ají" />
                  <Input aria-label="Precio adicional" value={c.price} inputMode="decimal" onChange={(e) => setChoice({ price: e.target.value.replace(/[^\d.,]/g, '') })} placeholder="+ S/ 0" className="!w-24 shrink-0" />
                  <button type="button" aria-label="Quitar opción" onClick={() => patch(i, { choices: g.choices.filter((_, j) => j !== k) })} className="shrink-0 p-1 text-subtle hover:text-fg"><X size={16} /></button>
                </div>
              );
            })}
            <Button type="button" variant="ghost" size="sm" onClick={() => patch(i, { choices: [...g.choices, { name: '', price: '' }] })}><Plus size={14} /> Agregar opción</Button>
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" disabled={groups.length >= 12} onClick={() => setGroups((gs) => [...gs, emptyGroup()])}><Plus size={14} /> Agregar grupo</Button>
      </div>
      {product.category && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm text-fg">
          <span>Usar en todos los productos de «{product.category}»<span className="block text-xs text-muted">Reemplaza las opciones que ya tengan.</span></span>
          <Switch label="Usar en toda la categoría" checked={toCategory} onChange={setToCategory} />
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button onClick={save} disabled={saving}>{saving ? 'Guardando…' : 'Guardar opciones'}</Button>
      </div>
    </Modal>
  );
}
