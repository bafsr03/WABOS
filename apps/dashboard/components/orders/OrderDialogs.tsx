'use client';

import { useState } from 'react';
import { Copy, MessageCircle } from 'lucide-react';
import { Button, Field, Input, Switch } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import MethodIcon from '@/components/pos/MethodIcon';
import type { PayMethod } from '@/components/pos/types';
import { firstName, money, total, waLink, type Order } from './types';

/** Only when there is something to decide: the delivery cost, or a message that was edited. */
export function AcceptDialog({ order: o, busy, onClose, onAccept }: {
  order: Order; busy: boolean; onClose: () => void; onAccept: (fee?: number) => void;
}) {
  const [fee, setFee] = useState(o.fee === null ? '' : String(o.fee));
  const delivery = o.mode === 'delivery';
  const cost = Number(fee.replace(',', '.'));
  const valid = !delivery || (fee.trim() !== '' && Number.isFinite(cost) && cost >= 0);
  return (
    <Modal open onClose={onClose} title={`Pedido de ${firstName(o)}`}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) onAccept(delivery ? cost : undefined); }}>
        {o.needs_confirm === 'edited' && (
          <p className="rounded-xl bg-warn/10 p-3 text-sm text-warn">El mensaje que envió no coincide con el pedido de la carta. Si pidió otra cosa, cancela este pedido y regístralo en Vender.</p>
        )}
        {delivery && (
          <Field label="¿Cuánto cuesta el delivery? (S/)" hint={o.address ? `Hasta ${o.address}. Pon 0 si es gratis.` : 'Pon 0 si es gratis.'}>
            <Input autoFocus inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Ej. 5" className="text-base" />
          </Field>
        )}
        <p className="flex items-baseline justify-between"><span className="text-sm text-muted">Total</span>
          <span className="tabular text-xl font-semibold text-fg">{money(o.subtotal + (delivery && valid ? cost : 0), o.currency)}</span></p>
        <Button className="w-full" disabled={busy || !valid}>{busy ? 'Guardando…' : o.contact_id ? 'Aceptar y enviar el total' : 'Aceptar pedido'}</Button>
      </form>
    </Modal>
  );
}

/** The store answers from its own phone: we write the message, they send it. */
export function ReplyDialog({ order: o, text, onClose, onCopied }: { order: Order; text: string; onClose: () => void; onCopied: (ok: boolean) => void }) {
  return (
    <Modal open onClose={onClose} title={`Avísale a ${firstName(o)}`}>
      <p className="whitespace-pre-line rounded-xl bg-surface-2 p-3.5 text-sm text-fg">{text.replace(/\*/g, '')}</p>
      <p className="mt-3 text-xs text-muted">{o.contact_phone ? 'Se abre su chat con el mensaje escrito.' : `Se abre WhatsApp con el mensaje escrito: elige el chat de ${firstName(o)} y envíalo.`}</p>
      <div className="mt-4 flex gap-2">
        <a href={waLink(o, text)} target="_blank" rel="noopener noreferrer" onClick={onClose} className="flex-1"><Button className="w-full"><MessageCircle size={16} /> Abrir WhatsApp</Button></a>
        <Button variant="secondary" aria-label="Copiar mensaje" onClick={() => navigator.clipboard.writeText(text).then(() => onCopied(true), () => onCopied(false))}><Copy size={16} /></Button>
      </div>
    </Modal>
  );
}

export function PayDialog({ order: o, methods, busy, onClose, onPay }: {
  order: Order; methods: PayMethod[]; busy: boolean; onClose: () => void; onPay: (method: PayMethod, done: boolean) => void;
}) {
  const [done, setDone] = useState(false);
  return (
    <Modal open onClose={onClose} title={`¿Cómo te pagó ${firstName(o)}?`}>
      <p className="tabular text-3xl font-semibold text-fg">{money(total(o), o.currency)}</p>
      <div className="mt-4 flex items-center justify-between gap-4 rounded-xl bg-surface-2 p-3.5">
        <span className="text-sm text-fg">También ya se lo entregué</span>
        <Switch label="También ya se lo entregué" checked={done} onChange={setDone} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {methods.map((m) => (
          <button key={m.id} type="button" disabled={busy} onClick={() => onPay(m, done)}
            className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3 text-left text-sm font-medium text-fg transition hover:border-brand/50 hover:bg-surface-2 disabled:opacity-50">
            <MethodIcon method={m} size="sm" /> <span className="min-w-0 truncate">{m.label}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Se registra la venta en tu caja y se descuenta el stock.</p>
    </Modal>
  );
}
