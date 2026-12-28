'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Ban, Trash2, Tag, Loader2, MessageCircle, FileText, ChevronRight } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Badge, Button } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import MethodIcon from '@/components/pos/MethodIcon';
import ProductThumb from '@/components/pos/ProductThumb';
import { money, type PayMethod } from '@/components/pos/types';
import { type HistorySale, dayLabel, fmtQty, methodOf } from './types';

// A sale's receipt: every line with its price, the discount, how it was paid,
// and what can still be done with it — anular (stock goes back), eliminar an
// anulada, or say which products a WhatsApp charge was.
//
// Confirmation happens inline rather than in a second dialog: two modals at the
// same z-index stack by mount order, and a confirm painted under the receipt
// would look like a dead button.

type Pending = null | 'void' | 'delete';

export default function SaleDetail({ sale, methods, today, onClose, onChanged, onAssign, onDocument, toast }: {
  sale: HistorySale | null;
  methods: PayMethod[];
  today?: string;
  onClose: () => void;
  onChanged: () => void;
  onAssign: (s: HistorySale) => void;
  /** Opens the nota de venta of this sale (create, edit, export). */
  onDocument?: (s: HistorySale) => void;
  toast: (msg: string, tone?: any) => void;
}) {
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setPending(null); setBusy(false); }, [sale?.id]);

  // Keep the last sale on screen while the modal animates out.
  const [shown, setShown] = useState<HistorySale | null>(sale);
  useEffect(() => { if (sale) setShown(sale); }, [sale]);
  const s = sale ?? shown;

  async function run(kind: 'void' | 'delete') {
    if (!s || busy) return;
    setBusy(true);
    try {
      if (kind === 'void') await api(`/api/sales/${s.id}/void`, { method: 'POST' });
      else await api(`/api/sales/${s.id}`, { method: 'DELETE' });
      toast(kind === 'void' ? 'Venta anulada · stock devuelto' : 'Venta eliminada', 'info');
      onChanged();
      onClose();
    } catch (err: any) {
      toast(err.message ?? 'No se pudo completar', 'error');
    } finally { setBusy(false); }
  }

  const voided = s?.status === 'void';
  const lineless = (s?.items.length ?? 0) === 0;
  const pastDay = !!(s && today && s.day !== today);
  const method = s ? methodOf(methods, s.payment_method) : null;
  // The checkout writes "Descuento 10%" as the note; shown on the discount row instead.
  const discountNote = s?.note.match(/^Descuento\s+[\d.,]+\s*%$/) ? s.note : null;
  const freeNote = s && s.note && !discountNote ? s.note : null;

  return (
    <Modal open={sale !== null} onClose={onClose} title={s ? `Venta #${s.id}` : ''} className="max-h-[calc(100svh-2rem)] overflow-y-auto">
      {s && method && (
        <div>
          <div className="-mt-2 mb-4 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="tabular">{dayLabel(s.day, today)} · {s.time}</span>
            {s.channel !== 'pos' && <Badge tone="neutral"><MessageCircle size={11} /> WhatsApp</Badge>}
            {voided && <Badge tone="danger">Anulada</Badge>}
          </div>

          {voided && (
            <p className="mb-4 rounded-xl bg-danger/8 px-3 py-2 text-xs text-danger">
              Esta venta fue anulada: no suma en la caja y el stock volvió al inventario.
            </p>
          )}

          {lineless ? (
            <div className="rounded-xl border border-dashed border-border p-4 text-center">
              <p className="text-sm text-fg">Cobrado sin detalle de productos.</p>
              <p className="mt-1 text-xs text-muted">Indica qué se entregó para que el stock y la ganancia sean exactos.</p>
              {!voided && (
                <Button size="sm" className="mt-3" onClick={() => onAssign(s)}><Tag size={14} /> Asignar productos</Button>
              )}
            </div>
          ) : (
            <ul className={cn('divide-y divide-border', voided && 'opacity-60')}>
              {s.items.map((it, i) => (
                <li key={i} className="flex items-center gap-3 py-2.5">
                  <ProductThumb name={it.name} src={it.image_path} className="h-10 w-10 text-sm" rounded="rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-sm font-medium leading-snug text-fg">{it.name}</p>
                    <p className="tabular mt-0.5 text-xs text-muted">{fmtQty(it.qty)} × {money(it.unit_price)}</p>
                  </div>
                  <span className="tabular shrink-0 text-sm font-semibold text-fg">{money(it.line_total)}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 space-y-1.5 border-t-2 border-dashed border-border pt-3 text-sm">
            {s.discount > 0 && (
              <>
                <Row label="Subtotal" value={money(s.subtotal)} />
                <Row label={discountNote ?? 'Descuento'} value={`−${money(s.discount)}`} tone="text-brand" />
              </>
            )}
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-sm font-semibold uppercase tracking-wide text-muted">Total</span>
              <span className={cn('tabular text-2xl font-semibold tracking-tight', voided ? 'text-subtle line-through' : 'text-fg')}>{money(s.total)}</span>
            </div>
          </div>

          <div className="mt-4 space-y-2 rounded-xl bg-surface-2/70 p-3 text-sm">
            <div className="flex items-center gap-2.5">
              <MethodIcon method={method} size="xs" />
              <span className="text-muted">Pagado con</span>
              <span className="ml-auto font-medium text-fg">{method.label}</span>
            </div>
            {s.fee_amount > 0 && (
              <>
                <Row label="Comisión" value={`−${money(s.fee_amount)}`} />
                <Row label="Neto recibido" value={money(s.net)} strong />
              </>
            )}
            {s.contact_name && <Row label="Cliente" value={s.contact_name} />}
            {freeNote && <p className="text-xs text-muted">“{freeNote}”</p>}
          </div>

          {/* The customer's document: issued from here, sent as image or PDF. */}
          {onDocument && (!voided || s.document_code) && (
            <button onClick={() => onDocument(s)}
              className="mt-3 flex w-full items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-3 text-left transition hover:border-border-strong hover:bg-surface-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><FileText size={17} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg">{s.sunat_type === 'factura' ? 'Factura' : s.sunat_type === 'boleta' ? 'Boleta' : s.document_code ? 'Nota de venta' : 'Emitir comprobante'}</span>
                <span className="tabular block truncate text-xs text-muted">{s.document_code ?? 'Con tu logo · para enviar como imagen o PDF'}</span>
              </span>
              <ChevronRight size={16} className="shrink-0 text-subtle" />
            </button>
          )}

          {/* Actions */}
          <div className="mt-5">
            <AnimatePresence mode="wait" initial={false}>
              {pending ? (
                <motion.div key="confirm" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
                  className="rounded-xl border border-danger/25 bg-danger/6 p-3">
                  <p className="text-sm font-medium text-fg">
                    {pending === 'void' ? '¿Anular esta venta?' : '¿Eliminar esta venta para siempre?'}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {pending === 'void'
                      ? `Los productos vuelven al stock y deja de sumar en la caja.${pastDay ? ` Es del ${dayLabel(s.day, today).toLowerCase()}: cambia el cierre de ese día.` : ''}`
                      : 'Se borra del historial. No se puede deshacer.'}
                  </p>
                  <div className="mt-3 flex gap-2">
                    <Button variant="secondary" className="flex-1" onClick={() => setPending(null)} disabled={busy}>Cancelar</Button>
                    <button onClick={() => run(pending)} disabled={busy}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-danger px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-60">
                      {busy ? <Loader2 size={15} className="animate-spin" /> : pending === 'void' ? <Ban size={15} /> : <Trash2 size={15} />}
                      {pending === 'void' ? 'Anular' : 'Eliminar'}
                    </button>
                  </div>
                </motion.div>
              ) : (
                <motion.div key="actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={onClose}>Cerrar</Button>
                  {voided ? (
                    <Button variant="danger" onClick={() => setPending('delete')}><Trash2 size={15} /> Eliminar</Button>
                  ) : (
                    <Button variant="danger" onClick={() => setPending('void')}><Ban size={15} /> Anular venta</Button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted">{label}</span>
      <span className={cn('tabular text-right', strong && 'font-semibold', tone ?? 'text-fg')}>{value}</span>
    </div>
  );
}
