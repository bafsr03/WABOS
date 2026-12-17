'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ChevronDown, Download, FileText, Loader2, Lock, Pencil, Share2, Store } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button, Field, Input, Select, Textarea } from '@/components/ui/primitives';
import { money, useIsDesktop, type PayMethod } from '@/components/pos/types';
import { fmtQty, methodOf, type HistorySale } from '@/components/sales/types';
import ProfileFields from './ProfileFields';
import { renderDocument, documentDate } from './render';
import { canvasToBlob, canvasToPdf, canShareFiles, shareOrDownload } from './export';
import {
  CUSTOMER_DOC_OPTIONS, DOC_TYPE_LABEL, customerDocError,
  type CustomerDocType, type DocLine, type DocType, type DocumentProfile, type SaleDocument, type SaleDocumentDraft,
} from './types';

// The comprobante of a sale, opened from its receipt in the history:
//   1. Datos — type (nota de venta; boleta/factura wait for SUNAT), the
//      customer, how each line reads, a note, and the shop's logo and details.
//   2. Vista previa — the document as it will be sent, with Imagen and PDF:
//      the share sheet on a phone (WhatsApp), a download on a computer.
// An existing document opens straight on the preview.

type Step = 'loading' | 'edit' | 'preview' | 'error';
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
  const [profileDirty, setProfileDirty] = useState(false);
  const [logoDirty, setLogoDirty] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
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
    setStep('loading'); setError(''); setLoadError(''); setFiles(null); setDoc(null);
    setProfileDirty(false); setLogoDirty(false);
    Promise.all([
      api<{ document: SaleDocument | null; draft: SaleDocumentDraft | null }>(`/api/sales/${sale.id}/document`),
      api<DocumentProfile>('/api/documents/profile'),
    ]).then(([res, prof]) => {
      if (!live) return;
      setProfile(prof);
      setProfileOpen(!prof.logo || !prof.trade_name);
      fill(res.document ?? res.draft!);
      setDoc(res.document);
      setStep(res.document ? 'preview' : 'edit');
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
  const voided = s?.status === 'void';

  async function generate() {
    if (!s || !profile || saving) return;
    const docErr = custType ? customerDocError(custType, custNumber) : null;
    if (docErr) { setError(docErr); return; }
    setSaving(true);
    setError('');
    try {
      if (profileDirty || logoDirty) {
        const { logo, ...rest } = profile;
        // The logo travels only when it changed; otherwise the engine keeps it.
        const saved = await api<DocumentProfile>('/api/documents/profile', { method: 'PUT', body: JSON.stringify(logoDirty ? { ...rest, logo } : rest) });
        setProfile(saved); setProfileDirty(false); setLogoDirty(false);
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
  const title = step === 'preview' && doc ? doc.code : doc ? 'Editar nota de venta' : 'Nota de venta';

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
                <button onClick={() => (step === 'edit' && doc ? setStep('preview') : onClose())} disabled={saving} aria-label="Volver"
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
                    <section>
                      <p className="mb-1.5 text-sm font-medium text-fg">Tipo de comprobante</p>
                      <div className="grid grid-cols-3 gap-2">
                        {(['nota', 'boleta', 'factura'] as DocType[]).map((t) => (
                          <button key={t} type="button" disabled={t !== 'nota'}
                            className={cn('rounded-xl border px-2 py-2.5 text-sm font-medium transition',
                              t === 'nota' ? 'border-brand bg-brand/8 text-fg' : 'cursor-not-allowed border-border text-subtle')}>
                            {t !== 'nota' && <Lock size={12} className="mr-1 inline -translate-y-px" />}{DOC_TYPE_LABEL[t]}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs text-muted">Boleta y factura se emiten con SUNAT (próximamente). La nota de venta sirve como constancia para tu cliente.</p>
                    </section>

                    <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
                      <p className="text-sm font-medium text-fg">Cliente</p>
                      <div className="grid grid-cols-[10rem_1fr] gap-2">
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
                      <Input value={custName} onChange={(e) => setCustName(e.target.value)} placeholder={custType === 'ruc' ? 'Razón social' : 'Nombre (opcional)'} aria-label="Nombre del cliente" />
                      <Input value={custAddress} onChange={(e) => setCustAddress(e.target.value)} placeholder="Dirección (opcional)" aria-label="Dirección del cliente" />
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

                    <section className="overflow-hidden rounded-2xl border border-border bg-surface">
                      <button type="button" onClick={() => setProfileOpen((o) => !o)} className="flex w-full items-center gap-3 p-4 text-left">
                        {profile.logo
                          ? <span className="grid h-10 w-14 shrink-0 place-items-center rounded-lg border border-border bg-white p-1"><img src={profile.logo} alt="" className="h-full w-full object-contain" /></span>
                          : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><Store size={18} /></span>}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-fg">Datos de tu negocio</span>
                          <span className="block truncate text-xs text-muted">{profile.logo ? (profile.trade_name || 'Agrega el nombre comercial') : 'Agrega tu logo: sale arriba de la nota'}</span>
                        </span>
                        <ChevronDown size={18} className={cn('shrink-0 text-subtle transition', profileOpen && 'rotate-180')} />
                      </button>
                      {profileOpen && (
                        <div className="border-t border-border p-4">
                          <ProfileFields value={profile} toast={toast}
                            onChange={(p) => { setProfile(p); setProfileDirty(true); }}
                            onLogoChange={(logo) => { setProfile({ ...profile, logo }); setLogoDirty(true); }} />
                        </div>
                      )}
                    </section>

                    {error && <p className="text-sm text-danger">{error}</p>}
                  </div>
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
                        {saving ? 'Guardando…' : doc ? 'Guardar cambios' : 'Generar nota de venta'}
                      </Button>
                    ) : (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Button onClick={() => send('png')} disabled={!files}>{share ? <Share2 size={16} /> : <Download size={16} />} Imagen</Button>
                          <Button variant="secondary" onClick={() => send('pdf')} disabled={!files}>{share ? <Share2 size={16} /> : <Download size={16} />} PDF</Button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-xs text-muted">{share ? 'Elige WhatsApp para mandárselo a tu cliente.' : 'Se descarga en tu equipo.'}</p>
                          {!voided && <Button variant="ghost" size="sm" onClick={() => setStep('edit')}><Pencil size={14} /> Editar</Button>}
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
