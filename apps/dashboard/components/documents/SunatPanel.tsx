'use client';

import { useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Clock, FileText, RefreshCw, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button, Field, Input } from '@/components/ui/primitives';
import { money } from '@/components/pos/types';
import { DOC_TYPE_LABEL, type SunatDocument } from './types';

// A boleta or factura already sent: where it stands with SUNAT, its PDF, and the
// way to annul it. It says only what Nubefact and SUNAT have said.

const look = (d: SunatDocument): { icon: typeof Clock; tone: string; title: string; text: string } => {
  const la = `La ${d.doc_type}`;
  switch (d.status) {
    case 'sending': return { icon: Clock, tone: 'text-warn', title: 'Aún no sabemos si se emitió', text: d.message || 'Nubefact no respondió. Volvemos a preguntar solos cada 15 minutos. No la emitas por otro lado.' };
    case 'issued': return d.accepted
      ? { icon: CheckCircle2, tone: 'text-success', title: 'Aceptada por SUNAT', text: d.message }
      : { icon: Clock, tone: 'text-warn', title: 'Emitida, falta la respuesta de SUNAT', text: d.message || 'Ya tiene número y PDF. Actualizamos el estado solos.' };
    case 'voiding': return { icon: Clock, tone: 'text-warn', title: 'Anulación en camino', text: d.message || 'SUNAT todavía no la confirma.' };
    case 'voided': return { icon: Ban, tone: 'text-muted', title: 'Anulada', text: `${la} ya no vale. Puedes emitir otra o anular la venta.` };
    default: return { icon: AlertTriangle, tone: 'text-danger', title: 'SUNAT no la aceptó', text: `${d.message ? `${d.message} ` : ''}Corrige los datos y emite otra.` };
  }
};

export default function SunatPanel({ doc, onChange, onAgain, onNota, toast }: {
  doc: SunatDocument;
  onChange: (d: SunatDocument) => void;
  /** Only when this one no longer counts and the sale can have another. */
  onAgain?: () => void;
  onNota?: () => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const { icon: Icon, tone, title, text } = look(doc);
  const waiting = doc.status === 'sending' || doc.status === 'voiding' || (doc.status === 'issued' && !doc.accepted);
  const live = doc.status === 'issued' || doc.status === 'voiding';

  async function run(path: string, body: object, done?: string) {
    if (busy) return;
    setBusy(true);
    try {
      onChange(await api<SunatDocument>(`/api/sunat/documents/${doc.id}/${path}`, { method: 'POST', body: JSON.stringify(body) }));
      setAsking(false);
      if (done) toast(done, 'success');
    } catch (err: any) { toast(err.message ?? 'No se pudo', 'error'); } finally { setBusy(false); }
  }

  // Straight from the tap: iOS won't open the sheet after waiting for anything.
  function send() {
    const message = `Aquí está tu ${doc.doc_type} ${doc.code} por ${money(doc.total)}: ${doc.pdf_url}`;
    if (navigator.share) { navigator.share({ text: message }).catch(() => {}); return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div className="rounded-2xl border border-border bg-surface p-5 text-center">
        <Icon size={34} className={cn('mx-auto', tone)} />
        <p className="mt-3 text-base font-semibold text-fg">{title}</p>
        {text && <p className="mt-1 text-sm text-muted">{text}</p>}
        <dl className="mt-4 space-y-1.5 border-t border-dashed border-border pt-4 text-left text-sm">
          {[[DOC_TYPE_LABEL[doc.doc_type], doc.code], ['Cliente', doc.customer_name], ...(doc.customer_doc_number !== '-' ? [['Documento', doc.customer_doc_number]] : []), ['Total', money(doc.total)]].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4"><dt className="shrink-0 text-muted">{k}</dt><dd className="tabular text-right font-medium text-fg">{v}</dd></div>
          ))}
        </dl>
      </div>

      {live && doc.pdf_url && (
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={send}><Send size={16} /> Enviar</Button>
          <a href={doc.pdf_url} target="_blank" rel="noopener noreferrer" className="contents"><Button variant="secondary"><FileText size={16} /> Ver PDF</Button></a>
        </div>
      )}
      {waiting && <Button variant="secondary" className="w-full" disabled={busy} onClick={() => run('refresh', {})}><RefreshCw size={16} className={cn(busy && 'animate-spin')} /> Actualizar estado</Button>}
      {onAgain && <Button className="w-full" onClick={onAgain}><FileText size={16} /> Emitir otro comprobante</Button>}
      {onNota && <Button variant="ghost" className="w-full" onClick={onNota}>Ver la nota de venta</Button>}

      {doc.status === 'issued' && (asking ? (
        <div className="space-y-3 rounded-2xl border border-danger/25 bg-danger/6 p-4">
          <p className="text-sm font-medium text-fg">¿Anular la {doc.doc_type} {doc.code}?</p>
          <p className="text-xs text-muted">Se avisa a SUNAT y no se puede deshacer. La venta sigue en tu caja: si también quieres anularla, hazlo después.</p>
          <Field label="Motivo"><Input value={reason} maxLength={100} onChange={(e) => setReason(e.target.value)} placeholder="Ej. Error en el pedido" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setAsking(false)}>No</Button>
            <Button variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => run('void', { reason: reason.trim() }, 'Anulación enviada')}>{busy ? 'Anulando…' : 'Sí, anular'}</Button>
          </div>
        </div>
      ) : <Button variant="ghost" className="w-full text-danger" onClick={() => setAsking(true)}><Ban size={16} /> Anular {doc.doc_type}</Button>)}
    </div>
  );
}
