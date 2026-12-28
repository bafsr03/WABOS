'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronRight, Download, FileText, Loader2, Lock, Pencil, Share2, Store } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button, Field, Input, Select, Textarea } from '@/components/ui/primitives';
import { money, useIsDesktop, type PayMethod } from '@/components/pos/types';
import { fmtQty, methodOf, type HistorySale } from '@/components/sales/types';
import { renderDocument, documentDate } from './render';
import { canvasToBlob, canvasToPdf, canShareFiles, shareOrDownload } from './export';
import {
  CUSTOMER_DOC_OPTIONS, DOC_TYPE_LABEL, SUNAT_OPEN, customerDocError,
  type CustomerDocType, type DocLine, type DocType, type DocumentProfile, type SaleDocument, type SaleDocumentDraft, type SunatDocument,
} from './types';
import SunatPanel from './SunatPanel';

// The comprobante of a sale, opened from its receipt in the history:
//   1. Datos — type (boleta/factura need the shop's Nubefact account), the
//      customer, how each line reads and a note. The shop's logo and details
//      come from Ajustes → Marca, one tap away.
//   2. Vista previa — the document as it will be sent, with Imagen and PDF:
//      the share sheet on a phone (WhatsApp), a download on a computer.
// An existing document opens straight on the preview; a boleta or factura on its
// SUNAT status (SunatPanel), because that one can't be edited.

type Step = 'loading' | 'edit' | 'preview' | 'sunat' | 'error';
type Source = SaleDocument | SaleDocumentDraft;

export default function DocumentSheet({ sale, methods, onClose, onSaved, toast }: {
  sale: HistorySale | null;
  methods: PayMethod[];
  onClose: () => void;
  onSaved: () => void;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const desktop = useIsDesktop();
  const [step, setStep] = useState<Step>('loading');
  const [loadError, setLoadError] = useState('');
  const [doc, setDoc] = useState<SaleDocument | null>(null);
  const [profile, setProfile] = useState<DocumentProfile | null>(null);
  const [docType, setDocType] = useState<DocType>('nota');
  const [connected, setConnected] = useState(false);
  const [sunat, setSunat] = useState<SunatDocument | null>(null);
  const [custType, setCustType] = useState<CustomerDocType>('');
  const [custNumber, setCustNumber] = useState('');
  const [custName, setCustName] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [lines, setLines] = useState<DocLine[]>([]);
  const [totals, setTotals] = useState({ subtotal: 0, discount: 0, total: 0 });
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [files, setFiles] = useState<{ png: Blob; pdf: Blob } | null>(null);
  const [share, setShare] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => setShare(canShareFiles()), []);

  // Keep the last sale on screen while the sheet animates out.
  const [shown, setShown] = useState<HistorySale | null>(sale);
  useEffect(() => { if (sale) setShown(sale); }, [sale]);
  const s = sale ?? shown;

  function fill(src: Source) {
    setCustType(src.customer_doc_type);
    setCustNumber(src.customer_doc_number);
    setCustName(src.customer_name);
    setCustAddress(src.customer_address);
    setLines(src.lines);
    setTotals({ subtotal: src.subtotal, discount: src.discount, total: src.total });
    setNotes(src.notes);
  }

  useEffect(() => {
    if (!sale) return;
    let live = true;
    setStep('loading'); setError(''); setLoadError(''); setFiles(null); setDoc(null); setDocType('nota'); setSunat(null);
    Promise.all([
      api<{ document: SaleDocument | null; draft: SaleDocumentDraft | null; sunat: { connected: boolean; document: SunatDocument | null } }>(`/api/sales/${sale.id}/document`),
      api<DocumentProfile>('/api/documents/profile'),
    ]).then(([res, prof]) => {
      if (!live) return;
      setProfile(prof);
      fill(res.document ?? res.draft!);
      setDoc(res.document);
      setConnected(res.sunat.connected);
      setSunat(res.sunat.document);
      setStep(res.sunat.document ? 'sunat' : res.document ? 'preview' : 'edit');
    }).catch((err) => { if (live) { setLoadError(err.message ?? 'No se pudo cargar'); setStep('error'); } });
    return () => { live = false; };
  }, [sale]);

  // Draw the preview, then build both files up front: the share sheet must open
  // right on the tap, with nothing slow in between.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (step !== 'preview' || !doc || !profile || !s || !canvas) return;
    let live = true;
    setFiles(null);
    (async () => {
      await renderDocument(canvas, {
        profile, doc, dateLabel: documentDate(s.day, s.time), methodLabel: methodOf(methods, s.payment_method).label,
      }, 3);
      const [png, pdf] = await Promise.all([canvasToBlob(canvas, 'image/png'), canvasToPdf(canvas)]);
      if (live) setFiles({ png, pdf });
    })().catch(() => { if (live) toast('No se pudo dibujar la nota', 'error'); });
    return () => { live = false; };
  }, [step, doc, profile, s, methods, toast]);

  const numberError = custType && custNumber ? customerDocError(custType, custNumber) : null;
  const official = docType !== 'nota';
  const free = !sunat || sunat.status === 'voided' || sunat.status === 'rejected'; // the sale can have another
  function choose(t: DocType) {
    setDocType(t);
    setError('');
    if (t === 'factura' && custType !== 'ruc') { setCustType('ruc'); setCustNumber(''); }
  }
  const voided = s?.status === 'void';

  async function generate() {
    if (!s || !profile || saving) return;
    const docErr = custType ? customerDocError(custType, custNumber) : null;
    if (docErr) { setError(docErr); return; }
    setSaving(true);
    setError('');
    try {
      if (official) {
        const sent = await api<SunatDocument>(`/api/sales/${s.id}/sunat`, {
          method: 'POST',
          body: JSON.stringify({
            doc_type: docType, customer_doc_type: custType, customer_doc_number: custType ? custNumber : '',
            customer_name: custName, customer_address: custAddress, descriptions: lines.map((l) => l.description), notes,
          }),
        });
        if (sent.status === 'issued') toast(`${DOC_TYPE_LABEL[docType]} ${sent.code} emitida`, 'success');
        setSunat(sent);
        setStep('sunat');
        onSaved();
        return;
      }
      const saved = await api<SaleDocument>(`/api/sales/${s.id}/document`, {
        method: 'PUT',
        body: JSON.stringify({
          doc_type: 'nota', customer_doc_type: custType, customer_doc_number: custType ? custNumber : '',
          customer_name: custName, customer_address: custAddress, descriptions: lines.map((l) => l.description), notes,
        }),
      });
      toast(doc ? 'Nota de venta actualizada' : `Nota de venta ${saved.code} emitida`, 'success');
      setDoc(saved);
      fill(saved);
      setStep('preview');
      onSaved();
    } catch (err: any) {
      setError(err.message ?? 'No se pudo guardar');
      toast(err.message ?? 'No se pudo guardar', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function send(kind: 'png' | 'pdf') {
    if (!files || !doc) return;
    const result = await shareOrDownload(kind === 'png' ? files.png : files.pdf, `nota-de-venta-${doc.code}.${kind}`, `Nota de venta ${doc.code}`);
    if (result === 'downloaded') toast(kind === 'png' ? 'Imagen descargada' : 'PDF descargado', 'success');
  }

  const safeTop = desktop ? '0.75rem' : 'max(env(safe-area-inset-top), 0.75rem)';
  const safeBottom = desktop ? '1rem' : 'max(env(safe-area-inset-bottom), 1rem)';
  const title = step === 'sunat' && sunat ? sunat.code : step === 'preview' && doc ? doc.code : official ? DOC_TYPE_LABEL[docType] : doc ? 'Editar nota de venta' : 'Comprobante';

  return (
    <Portal>
      <AnimatePresence>
        {sale && (
          <div className="fixed inset-0 z-[9500] flex items-end justify-center lg:items-center lg:p-6" role="dialog" aria-modal="true" aria-label="Comprobante">
            <motion.div className="absolute inset-0 bg-black/45 backdrop-blur-sm"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => { if (!saving) onClose(); }} />
            <motion.div
              initial={desktop ? { opacity: 0, y: 24, scale: 0.98 } : { y: '100%' }}
              animate={desktop ? { opacity: 1, y: 0, scale: 1 } : { y: 0 }}
              exit={desktop ? { opacity: 0, y: 24, scale: 0.98 } : { y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 38 }}
              className="relative flex h-full w-full flex-col overflow-hidden bg-bg lg:h-[min(52rem,94vh)] lg:max-w-lg lg:rounded-[1.75rem] lg:shadow-2xl"
            >
              <header className="flex items-center gap-1 px-2 pb-2" style={{ paddingTop: safeTop }}>
                <button onClick={() => (step === 'edit' && doc ? setStep('preview') : step !== 'sunat' && sunat ? setStep('sunat') : onClose())} disabled={saving} aria-label="Volver"
                  className="grid h-11 w-11 place-items-center rounded-full text-fg transition hover:bg-surface-2 disabled:opacity-40">
                  <ArrowLeft size={20} />
                </button>
                <p className="tabular truncate text-base font-semibold text-fg">{title}</p>
                {s && <span className="ml-auto shrink-0 pr-3 text-xs text-muted">Venta #{s.id}</span>}
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
                {step === 'loading' && <div className="grid h-40 place-items-center"><Loader2 className="animate-spin text-subtle" /></div>}
                {step === 'error' && <p className="mt-6 text-center text-sm text-danger">{loadError}</p>}

                {step === 'edit' && profile && (
                  <div className="mx-auto max-w-lg space-y-4">
                    {/* First, so nobody fills the form before noticing the logo is missing. */}
                    <Link href="/settings?tab=marca&from=ventas" className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-3 transition hover:border-border-strong">
                      {profile.logo
                        ? <span className="grid h-10 w-14 shrink-0 place-items-center rounded-lg border border-border bg-white p-1"><img src={profile.logo} alt="" className="h-full w-full object-contain" /></span>
                        : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><Store size={18} /></span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">{profile.trade_name || 'Tu negocio'}</span>
                        <span className="block truncate text-xs text-muted">{profile.logo ? 'Logo, RUC, dirección y mensaje al pie' : 'Agrega tu logo: sale arriba de la nota'}</span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-0.5 text-sm font-medium text-brand">Editar <ChevronRight size={16} /></span>
                    </Link>
                    <section>
                      <p className="mb-1.5 text-sm font-medium text-fg">Tipo de comprobante</p>
                      <div className="grid grid-cols-3 gap-2">
                        {(['nota', 'boleta', 'factura'] as DocType[]).map((t) => (
                          <button key={t} type="button" aria-pressed={docType === t} disabled={t !== 'nota' && (!connected || !free)} onClick={() => choose(t)}
                            className={cn('rounded-xl border px-2 py-2.5 text-sm font-medium transition',
                              docType === t ? 'border-brand bg-brand/8 text-fg' : t === 'nota' || (connected && free) ? 'border-border text-muted hover:border-border-strong' : 'cursor-not-allowed border-border text-subtle')}>
                            {t !== 'nota' && !connected && <Lock size={12} className="mr-1 inline -translate-y-px" />}{DOC_TYPE_LABEL[t]}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-muted">
                        {official ? 'Se envía a SUNAT con tu cuenta de Nubefact. Una vez emitida no se edita, solo se anula.' : <>
                          La nota de venta es una constancia para tu cliente, no reemplaza a la boleta.
                          {!connected && (SUNAT_OPEN
                            ? <> Para emitir boletas y facturas, <Link href="/settings?tab=boletas" className="font-medium text-brand">conecta Nubefact</Link>.</>
                            : ' Boletas y facturas de SUNAT: próximamente.')}
                        </>}
                      </p>
                    </section>

                    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
                      <p className="text-sm font-medium text-fg">Cliente</p>
                      <div className="grid grid-cols-[minmax(0,11.25rem)_minmax(8.5rem,1fr)] gap-2">
                        <Select value={custType} onChange={(e) => { setCustType(e.target.value as CustomerDocType); setError(''); }} aria-label="Tipo de documento">
                          {CUSTOMER_DOC_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </Select>
                        <Input value={custType ? custNumber : ''} disabled={!custType} aria-label="Número de documento"
                          inputMode={custType === 'dni' || custType === 'ruc' ? 'numeric' : 'text'}
                          placeholder={custType === 'ruc' ? '20123456789' : custType === 'dni' ? '12345678' : 'Número'}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCustNumber(custType === 'dni' ? v.replace(/\D/g, '').slice(0, 8) : custType === 'ruc' ? v.replace(/\D/g, '').slice(0, 11) : v.replace(/[^A-Za-z0-9]/g, '').slice(0, 12));
                            setError('');
                          }} />
                      </div>
                      {numberError && <p className="text-xs text-danger">{numberError}</p>}
                      <Input value={custName} onChange={(e) => setCustName(e.target.value)} placeholder={custType === 'ruc' ? 'Razón social' : official && custType ? 'Nombre y apellido' : 'Nombre (opcional)'} aria-label="Nombre del cliente" />
                      <Input value={custAddress} onChange={(e) => setCustAddress(e.target.value)} placeholder={docType === 'factura' ? 'Dirección fiscal' : 'Dirección (opcional)'} aria-label="Dirección del cliente" />
                    </section>

                    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
                      <p className="text-sm font-medium text-fg">Productos <span className="font-normal text-muted">· puedes cambiar cómo se lee cada uno</span></p>
                      {lines.map((l, i) => (
                        <div key={i} className="space-y-1">
                          <Input value={l.description} aria-label={`Descripción ${i + 1}`}
                            onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                          <p className="tabular text-xs text-muted">{fmtQty(l.qty)} × {money(l.unit_price)} = <span className="font-medium text-fg">{money(l.line_total)}</span></p>
                        </div>
                      ))}
                      <div className="space-y-1 border-t border-dashed border-border pt-3 text-sm">
                        {totals.discount > 0 && (
                          <>
                            <div className="flex justify-between text-muted"><span>Subtotal</span><span className="tabular">{money(totals.subtotal)}</span></div>
                            <div className="flex justify-between text-muted"><span>Descuento</span><span className="tabular">−{money(totals.discount)}</span></div>
                          </>
                        )}
                        <div className="flex justify-between font-semibold text-fg"><span>Total</span><span className="tabular">{money(totals.total)}</span></div>
                      </div>
                    </section>

                    <Field label="Nota (opcional)">
                      <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Ej. Cambios dentro de los 7 días con esta nota." />
                    </Field>

                    {error && <p className="text-sm text-danger">{error}</p>}
                  </div>
                )}

                {step === 'sunat' && sunat && (
                  <SunatPanel doc={sunat} toast={toast} onChange={(d) => { setSunat(d); onSaved(); }}
                    onAgain={free && !voided ? () => { setDocType(connected ? sunat.doc_type : 'nota'); setStep('edit'); } : undefined}
                    onNota={doc ? () => setStep('preview') : undefined} />
                )}

                {step === 'preview' && (
                  <div className="mx-auto max-w-lg space-y-3">
                    <div className="relative rounded-2xl bg-surface-2 p-3">
                      <canvas ref={canvasRef} className={cn('mx-auto block h-auto w-full rounded-lg bg-white shadow-[var(--shadow-card)] transition-opacity', !files && 'opacity-0')} />
                      {!files && <div className="absolute inset-0 grid place-items-center"><Loader2 className="animate-spin text-subtle" /></div>}
                    </div>
                    {voided && <p className="text-xs text-danger">La venta fue anulada: la nota sale marcada como ANULADA.</p>}
                  </div>
                )}
              </div>

              {(step === 'edit' || step === 'preview') && (
                <footer className="border-t border-border bg-bg px-4 pt-3" style={{ paddingBottom: safeBottom }}>
                  <div className="mx-auto max-w-lg">
                    {step === 'edit' ? (
                      <Button className="w-full" onClick={generate} disabled={saving || !!numberError}>
                        {saving ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                        {official ? (saving ? 'Enviando a SUNAT…' : `Emitir ${docType} por ${money(totals.total)}`) : saving ? 'Guardando…' : doc ? 'Guardar cambios' : 'Generar nota de venta'}
                      </Button>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Button onClick={() => send('png')} disabled={!files}>{share ? <Share2 size={16} /> : <Download size={16} />} Imagen</Button>
                          <Button variant="secondary" onClick={() => send('pdf')} disabled={!files}>{share ? <Share2 size={16} /> : <Download size={16} />} PDF</Button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs text-muted">{share ? 'Elige WhatsApp para mandárselo a tu cliente.' : 'Se descarga en tu equipo.'}</p>
                          {!voided && <Button variant="ghost" size="sm" onClick={() => setStep('edit')}><Pencil size={14} /> {connected && free ? 'Editar o emitir boleta' : 'Editar'}</Button>}
                        </div>
                      </div>
                    )}
                  </div>
                </footer>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </Portal>
  );
}
