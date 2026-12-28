'use client';

import Link from 'next/link';
import { Bike, MapPin, MessageCircle, Send, ShieldCheck, Store } from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { ago, firstName, money, total, waLink, type Order } from './types';

const CLOSED: Partial<Record<Order['status'], string>> = { cancelled: 'Cancelado', expired: 'Venció sin atender' };

export default function OrderCard({ order: o, now, methodLabel, busy, onAccept, onPay, onDone, onCancel, onDelete }: {
  order: Order; now: number; methodLabel: (id: string) => string; busy: boolean;
  onAccept: () => void; onPay: () => void; onDone: () => void; onCancel: () => void; onDelete: () => void;
}) {
  const open = o.status === 'new' || o.status === 'accepted';
  const delivery = o.mode === 'delivery';
  const ready = delivery ? `Hola ${firstName(o)}, tu pedido #${o.code} ya va en camino 🛵` : `Hola ${firstName(o)}, tu pedido #${o.code} ya está listo para recoger ✅`;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-semibold text-fg">{o.customer_name}</h3>
          <p className="tabular text-xs text-muted">#{o.code} · {ago(open ? o.created_at : o.updated_at, now)}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={delivery ? 'info' : 'neutral'}>{delivery ? <Bike size={13} /> : <Store size={13} />} {delivery ? 'Delivery' : 'Recojo'}</Badge>
          {o.paid ? <Badge tone="success">Pagado · {methodLabel(o.payment_method ?? '')}</Badge>
            : CLOSED[o.status] ? <Badge tone="neutral">{CLOSED[o.status]}</Badge>
            : o.status === 'accepted' ? <Badge tone="warn">Por cobrar</Badge> : null}
        </div>
      </div>

      <ul className="space-y-1.5 border-y border-border py-3 text-sm">
        {o.items.map((i, n) => (
          <li key={n} className="flex gap-2.5">
            <span className="tabular shrink-0 font-semibold text-fg">{i.qty}×</span>
            <span className="min-w-0 flex-1 text-fg">{i.name}{i.detail && <span className="block text-xs text-muted">{i.detail}</span>}</span>
            <span className="tabular shrink-0 text-muted">{money(i.qty * i.unitPrice, o.currency)}</span>
          </li>
        ))}
        {delivery && (
          <li className="flex justify-between text-muted"><span>Delivery</span>
            <span className={o.fee === null ? 'font-medium text-warn' : 'tabular'}>{o.fee === null ? 'Por confirmar' : o.fee === 0 ? 'Gratis' : money(o.fee, o.currency)}</span></li>
        )}
      </ul>
      <div className="flex items-baseline justify-between">
        <span className="text-sm text-muted">{o.fee === null ? 'Subtotal' : 'Total'}</span>
        <span className="tabular text-xl font-semibold text-fg">{money(total(o), o.currency)}</span>
      </div>

      {delivery && o.address && (
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address)}`} target="_blank" rel="noopener noreferrer"
          className="flex items-start gap-2 text-sm text-fg hover:underline">
          <MapPin size={16} className="mt-0.5 shrink-0 text-brand" />
          <span className="min-w-0">{o.address}{o.reference && <span className="block text-xs text-muted">{o.reference}</span>}</span>
        </a>
      )}

      {o.status === 'new' && !o.unsent && !o.message_arrived && (
        <p className="text-xs text-muted">Revisa tu WhatsApp: ahí te llega el mensaje de {firstName(o)}. Si no está, no lo envió.</p>
      )}
      {o.needs_confirm === 'edited' && (
        <p className="text-xs text-warn">Cambió el mensaje antes de enviarlo, así que puede no coincidir con este pedido. Lee el chat antes de aceptar.</p>
      )}
      {o.receipt_in_review && !o.paid && (
        <Link href="/payments" className="flex items-center gap-2 text-sm font-medium text-warn hover:underline"><ShieldCheck size={16} /> Envió un comprobante: revísalo</Link>
      )}

      {open && (
        <div className="mt-auto space-y-2 pt-1">
          {o.status === 'new' && !o.paid
            ? <Button className="w-full" disabled={busy} onClick={onAccept}>Aceptar pedido</Button>
            : <Button className="w-full" disabled={busy} onClick={o.paid ? onDone : onPay}>{o.paid ? 'Ya se lo entregué' : `Cobrar ${money(total(o), o.currency)}`}</Button>}
          <div className="flex flex-wrap items-center gap-2">
            {o.reply && <WaButton href={waLink(o, o.reply)} icon={<MessageCircle size={14} />}>Enviar total</WaButton>}
            {(o.status === 'accepted' || o.paid) && <WaButton href={waLink(o, ready)} icon={<Send size={14} />}>{delivery ? 'Va en camino' : 'Está listo'}</WaButton>}
            {!o.paid && <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel} className="ml-auto">Cancelar</Button>}
          </div>
        </div>
      )}
      {!open && !o.paid && <Button variant="ghost" size="sm" disabled={busy} onClick={onDelete} className="self-end">Eliminar</Button>}
    </Card>
  );
}

function WaButton({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg transition hover:border-border-strong hover:bg-surface-2">
      {icon} {children}
    </a>
  );
}
