'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ExternalLink } from 'lucide-react';
import { api } from '@/lib/api';
import { Badge, Button, EmptyState, Field, Input, SectionCard, Select, Spinner } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import type { SunatAccount } from './types';

// Ajustes → Boletas: the shop's own Nubefact account. Saving asks Nubefact first,
// so "Conectado" always means it answered.

const BLANK = { route: '', token: '', igv_rate: '18', series_boleta: 'B001', series_factura: 'F001', next_boleta: '1', next_factura: '1' };
type Form = typeof BLANK;
const digits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const code = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

export default function SunatTab({ toast }: { toast: (msg: string, tone?: 'success' | 'info' | 'error') => void }) {
  const [account, setAccount] = useState<SunatAccount | null>(null);
  const [form, setForm] = useState<Form>(BLANK);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const confirm = useConfirm();

  const show = (a: SunatAccount) => {
    setAccount(a);
    setForm(a.connected ? {
      route: a.route, token: '', igv_rate: String(a.igv_rate), series_boleta: a.series_boleta, series_factura: a.series_factura,
      next_boleta: String(a.next_boleta), next_factura: String(a.next_factura),
    } : BLANK);
  };
  const load = () => { setFailed(false); api<SunatAccount>('/api/sunat').then(show).catch(() => setFailed(true)); };
  useEffect(load, []);
  const set = (k: keyof Form) => (v: string) => { setForm((f) => ({ ...f, [k]: v })); setError(''); };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      show(await api<SunatAccount>('/api/sunat', {
        method: 'PUT',
        body: JSON.stringify({ ...form, igv_rate: Number(form.igv_rate), next_boleta: Number(form.next_boleta) || 1, next_factura: Number(form.next_factura) || 1 }),
      }));
      toast('Nubefact conectado', 'success');
    } catch (err: any) { setError(err.message ?? 'No se pudo conectar'); } finally { setBusy(false); }
  }

  async function disconnect() {
    if (!(await confirm({ title: '¿Desconectar Nubefact?', message: 'Ya no podrás emitir boletas ni facturas desde WABOS. Las que emitiste siguen valiendo y las ves en Nubefact.', confirmLabel: 'Desconectar', danger: true }))) return;
    try { await api('/api/sunat', { method: 'DELETE' }); show({ connected: false }); toast('Nubefact desconectado', 'success'); } catch (err: any) { toast(err.message ?? 'No se pudo', 'error'); }
  }

  if (failed) return <EmptyState title="No pudimos cargar tus boletas" action={<Button variant="secondary" onClick={load}>Reintentar</Button>} />;
  if (!account) return <div className="grid place-items-center py-20"><Spinner /></div>;

  const rates = ['18', '0'].includes(form.igv_rate) ? ['18', '0'] : ['18', '0', form.igv_rate];
  return (
    <div className="space-y-5">
      <SectionCard title="Boletas y facturas de SUNAT" desc="Emítelas desde cada venta, con tu propia cuenta de Nubefact."
        actions={account.connected ? <Badge tone="success" dot>Conectado</Badge> : <Badge>Opcional</Badge>}>
        <div className="space-y-3 text-sm text-muted">
          {account.connected ? (
            <p className="flex items-start gap-2"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-success" /> <span>Abre una venta en Vender → Historial y toca <strong className="font-medium text-fg">Emitir comprobante</strong> para emitir su boleta o factura.</span></p>
          ) : (
            <>
              <p>Si no las necesitas, sigue usando la nota de venta: es gratis y ya funciona. ¿No sabes si te toca emitir boletas electrónicas? Pregúntale a tu contador.</p>
              <p>Nubefact es una empresa autorizada por SUNAT. Tú contratas tu cuenta con ellos y les pagas aparte; WABOS no cobra nada por emitir.</p>
              <ol className="list-decimal space-y-1 pl-5">
                <li>Abre tu cuenta en Nubefact con tu RUC y pide el plan de integración (API).</li>
                <li>En Nubefact entra a <strong className="font-medium text-fg">API (Integración)</strong>.</li>
                <li>Copia la ruta y el token, y pégalos aquí.</li>
              </ol>
              <a href="https://www.nubefact.com/precios" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-medium text-brand">Ver Nubefact <ExternalLink size={14} /></a>
            </>
          )}
        </div>
      </SectionCard>

      <form onSubmit={save}>
        <SectionCard title={account.connected ? 'Tu conexión' : 'Conectar'}>
          <div className="space-y-4">
            <Field label="Ruta"><Input value={form.route} onChange={(e) => set('route')(e.target.value.trim())} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://api.nubefact.com/api/v1/…" /></Field>
            <Field label="Token" hint={account.connected ? 'Guardado. Escríbelo solo si lo cambiaste.' : undefined}>
              <Input type="password" value={form.token} onChange={(e) => set('token')(e.target.value.trim())} autoComplete="off" placeholder={account.connected ? '••••••••' : 'Cópialo desde Nubefact'} />
            </Field>
            <Field label="IGV de tus precios" hint="Tus precios ya incluyen IGV: aquí solo se separa en el comprobante.">
              <Select value={form.igv_rate} onChange={(e) => set('igv_rate')(e.target.value)}>
                {rates.map((r) => <option key={r} value={r}>{r === '18' ? '18% (lo normal)' : r === '0' ? 'Exonerado (sin IGV)' : `${r}%`}</option>)}
              </Select>
            </Field>
            <details className="group rounded-xl border border-border p-3" open={/serie|número|existe/i.test(error) || undefined}>
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium text-fg">Series y números <ChevronDown size={16} className="text-subtle transition group-open:rotate-180" /></summary>
              <p className="mt-2 text-xs text-muted">Si también emites por otro lado, usa aquí una serie distinta (por ejemplo B002 y F002) para que los números no se crucen.</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Field label="Serie de boletas"><Input value={form.series_boleta} onChange={(e) => set('series_boleta')(code(e.target.value))} /></Field>
                <Field label="Próximo número"><Input value={form.next_boleta} inputMode="numeric" onChange={(e) => set('next_boleta')(digits(e.target.value, 8))} /></Field>
                <Field label="Serie de facturas"><Input value={form.series_factura} onChange={(e) => set('series_factura')(code(e.target.value))} /></Field>
                <Field label="Próximo número"><Input value={form.next_factura} inputMode="numeric" onChange={(e) => set('next_factura')(digits(e.target.value, 8))} /></Field>
              </div>
            </details>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !form.route || (!account.connected && !form.token)}>{busy ? 'Comprobando…' : account.connected ? 'Guardar' : 'Conectar'}</Button>
              {account.connected && <Button type="button" variant="ghost" onClick={disconnect}>Desconectar</Button>}
            </div>
          </div>
        </SectionCard>
      </form>
    </div>
  );
}
