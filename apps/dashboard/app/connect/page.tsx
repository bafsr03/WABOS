'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { CheckCircle2, AlertTriangle, Smartphone, History, DownloadCloud, Square } from 'lucide-react';
import Shell from '@/components/Shell';
import { api } from '@/lib/api';
import { track } from '@/lib/analytics';
import { connectWs } from '@/lib/ws';
import { PageHeader, PageBody, Card, Button, Spinner, Badge } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';

interface Status { status: string; qrDataUrl: string | null; me: { id: string; name?: string } | null; aiAvailable: boolean; accountPhone?: string }
interface HistoryImport { id: number; status: string; source: string; messages_imported: number; chats_seen: number; progress: number }
interface HistoryStatus { import: HistoryImport | null; storedMessages: number; fullSync: boolean }

export default function ConnectPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [hist, setHist] = useState<HistoryStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();

  const refresh = useCallback(() => { api<Status>('/api/status').then(setStatus).catch(() => {}); }, []);
  const open = useCallback(() => api('/api/session/open', { method: 'POST' }).catch(() => {}).then(refresh), [refresh]);
  const refreshHistory = useCallback(() => { api<HistoryStatus>('/api/history/status').then(setHist).catch(() => {}); }, []);

  useEffect(() => {
    // Ensure this business's socket is running — a freshly-registered tenant has
    // no stored credentials, so nothing started it at boot. session/open lazily
    // starts the socket (which emits the QR); it's a no-op if already connected.
    void open().then(refreshHistory);
    return connectWs((event) => {
      if (event.type === 'wa.status') refresh();
      if (event.type === 'account.number_changed') {
        toast('Número cambiado: se reiniciaron las conversaciones. Tu catálogo y marca se mantienen.', 'info');
        refresh();
        refreshHistory();
      }
      if (event.type === 'history.progress') {
        setHist((h) => (h ? { ...h, import: event.import } : h));
        if (['done', 'stopped', 'failed'].includes(event.import?.status)) refreshHistory();
      }
    });
  }, [open, refresh, refreshHistory, toast]);

  // Activation. This is the step the whole funnel hinges on, and the only place
  // in the app where it can be observed as it happens. The ref keeps a
  // reconnect, a websocket re-emit or a remount from reporting it twice; the
  // authoritative lifetime count still lives server-side in the admin console.
  const activationReported = useRef(false);
  useEffect(() => {
    if (status?.status === 'connected' && !activationReported.current) {
      activationReported.current = true;
      track('wa_connected');
    }
  }, [status?.status]);

  // Most signups arrive from a phone ad, on the same phone that runs the shop's
  // WhatsApp, which can't scan its own screen: there the code comes first.
  const [byCode, setByCode] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState<{ text: string; at: number; seconds: number } | null>(null);
  const [pairing, setPairing] = useState(false);
  useEffect(() => { setByCode(!window.matchMedia('(min-width: 1024px)').matches); }, []);
  // The connection behind the code ended: linked, or it ran out.
  useEffect(() => {
    if (status && status.status !== 'qr') setCode((c) => (c && Date.now() - c.at > 3000 ? null : c));
  }, [status]);

  async function askCode() {
    setPairing(true);
    setCode(null);
    try {
      const res = await api<{ code: string; expiresIn: number }>('/api/session/pair', { method: 'POST', body: JSON.stringify({ phone }) });
      setCode({ text: res.code, at: Date.now(), seconds: res.expiresIn });
      track('wa_code_requested');
    } catch (err: any) { toast(err?.message ?? 'No se pudo crear el código', 'error'); } finally { setPairing(false); refresh(); }
  }

  const importing = hist?.import?.status === 'running';

  async function changeNumber() {
    if (!(await confirm({
      title: 'Cambiar o reconectar número',
      message: 'Se desvinculará el número actual y podrás escanear el QR. Si escaneas el MISMO número, tus datos se mantienen intactos. Si escaneas uno DIFERENTE, se reiniciarán las conversaciones y cobros (tu catálogo, marca, ADN de voz y contactos se mantienen).',
      confirmLabel: 'Continuar',
    }))) return;
    await api('/api/change-number', { method: 'POST' });
    toast('Escanea el QR para volver a vincular', 'info');
    refresh();
    refreshHistory();
  }

  async function logout() {
    if (!(await confirm({
      title: 'Borrar todo y empezar de cero',
      message: 'Se borrarán TODOS los datos de este WABOS: contactos, conversaciones, cobros, catálogo, ADN de voz y ajustes. Tendrás que escanear el QR de nuevo. Esto NO se puede deshacer.',
      confirmLabel: 'Borrar todo',
      danger: true,
    }))) return;
    await api('/api/logout', { method: 'POST' });
    toast('Datos borrados. Escanea el QR para empezar de cero', 'info');
    refresh();
    refreshHistory();
  }

  async function importOnDemand() {
    setBusy(true);
    try {
      await api('/api/history/import', { method: 'POST', body: JSON.stringify({ mode: 'on_demand' }) });
      toast('Importando historial…', 'success');
      refreshHistory();
    } catch (err: any) { toast(err.message, 'error'); } finally { setBusy(false); }
  }

  async function importFullRescan() {
    if (!(await confirm({
      title: 'Importar todo el historial',
      message: 'Para traer todo tu historial, WhatsApp necesita reenviarlo: tendrás que escanear el QR una vez más. ¿Continuar?',
      confirmLabel: 'Reconectar e importar',
    }))) return;
    setBusy(true);
    try {
      await api('/api/history/import', { method: 'POST', body: JSON.stringify({ mode: 'full_rescan' }) });
      // Relink WITHOUT wiping (change-number only unlinks + re-issues the QR; the
      // same number keeps all data). NEVER call /api/logout here — that wipes.
      await api('/api/change-number', { method: 'POST' });
      toast('Escanea el QR con el MISMO número para importar tu historial', 'info');
      refresh();
    } catch (err: any) { toast(err.message, 'error'); } finally { setBusy(false); }
  }

  async function stopImport() {
    await api('/api/history/stop', { method: 'POST' }).catch(() => {});
    refreshHistory();
  }

  return (
    <Shell>
      <PageBody className="max-w-2xl p-6 lg:p-8">
        <PageHeader title="Conectar WhatsApp" subtitle="Es opcional: tu carta, tus pedidos y tu caja funcionan sin esto. Si lo conectas, la IA responde tus chats y revisa los comprobantes." />

        <Card className="relative overflow-hidden p-8 text-center">
          <div className="aurora pointer-events-none absolute inset-x-0 top-0 h-32" />
          {!status && <div className="py-8"><Spinner className="mx-auto h-8 w-8" /></div>}

          {status?.status === 'connected' && (
            <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}>
              <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-success/12 text-success"><CheckCircle2 size={32} /></div>
              <h2 className="mt-4 font-display text-xl font-semibold text-fg">WhatsApp conectado</h2>
              <p className="mt-1 text-sm text-muted">
                {status.me?.name ? `${status.me.name} — ` : ''}
                <span className="tabular">{status.me?.id?.split(':')[0]?.split('@')[0]}</span>
              </p>
              {!status.aiAvailable && (
                <p className="mx-auto mt-4 flex max-w-sm items-start gap-2 rounded-xl bg-warn/10 p-3 text-left text-xs text-warn">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  Sin ANTHROPIC_API_KEY el Empleado IA está desactivado: todas las conversaciones requieren respuesta humana.
                </p>
              )}
              <div className="mt-6 flex flex-col items-center gap-2">
                {/* The next step, so a freshly linked owner isn't left on a
                    success screen with nowhere obvious to go. */}
                <Link href="/"><Button>Continuar al resumen</Button></Link>
                <Button variant="secondary" onClick={changeNumber}>Cambiar número</Button>
                <button onClick={logout} className="text-xs text-subtle transition hover:text-danger">
                  Borrar todo y empezar de cero
                </button>
              </div>
            </motion.div>
          )}

          {status?.status === 'qr' && status.qrDataUrl && (
            <div>
              {byCode ? (
                <PhoneCode phone={phone} setPhone={setPhone} code={code} busy={pairing} onAsk={askCode} />
              ) : (
                <>
                  <h2 className="font-display text-xl font-semibold text-fg">Escanea este código</h2>
                  <ol className="mx-auto mt-3 max-w-xs space-y-1 text-left text-sm text-muted">
                    <li className="flex gap-2"><span className="text-brand">1.</span> Abre WhatsApp en el teléfono del negocio</li>
                    <li className="flex gap-2"><span className="text-brand">2.</span> Ajustes → Dispositivos vinculados</li>
                    <li className="flex gap-2"><span className="text-brand">3.</span> Vincular un dispositivo → escanea</li>
                  </ol>
                  {/* bg-white is deliberate and must NOT be tokenized: the QR is
                      black-on-white and needs a true white quiet zone to stay
                      scannable, including in dark mode. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={status.qrDataUrl} alt="QR de WhatsApp" className="mx-auto mt-5 h-60 w-60 rounded-2xl border border-border bg-white p-2" />
                  <p className="mt-2 text-xs text-subtle">El código se renueva automáticamente.</p>
                </>
              )}
              <button onClick={() => { setByCode(!byCode); setCode(null); }} className="mt-4 min-h-11 text-sm font-medium text-brand underline-offset-2 hover:underline">
                {byCode ? 'Prefiero escanear el QR con otro celular' : 'Vincular con un código, sin escanear'}
              </button>
              <p className="mx-auto mt-3 max-w-sm rounded-xl bg-surface-2 p-3 text-left text-xs text-muted">
                WABOS se conecta como un dispositivo vinculado, igual que WhatsApp Web. <b className="text-fg">No es una conexión
                oficial de WhatsApp</b>, que puede restringir o bloquear un número; nadie puede garantizar que no pase. Para
                cuidarte, no envíes mensajes masivos a personas que no te conocen.
              </p>
            </div>
          )}

          {status && status.status !== 'connected' && status.status !== 'qr' && (
            <div className="py-6">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-surface-2 text-subtle"><Smartphone size={24} /></div>
              {status.status === 'disconnected' ? (
                <>
                  <p className="mt-3 text-sm text-muted">WhatsApp está desconectado.</p>
                  <Button className="mt-4" onClick={open}>Conectar</Button>
                </>
              ) : (
                <>
                  <Spinner className="mx-auto mt-4 h-6 w-6" />
                  <p className="mt-3 text-sm text-muted">Conectando con WhatsApp…</p>
                </>
              )}
            </div>
          )}
        </Card>

        {status?.status === 'connected' && (
          <Card className="mt-5 p-6">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><History size={18} /></span>
              <div className="min-w-0">
                <h3 className="font-semibold text-fg">Historial de conversaciones</h3>
                <p className="mt-0.5 text-xs text-muted">
                  Por defecto WABOS empieza desde ahora y no importa tu historial. Puedes traerlo cuando quieras.
                </p>
              </div>
              <span className="ml-auto shrink-0"><Badge tone="neutral">{hist?.storedMessages ?? 0} mensajes</Badge></span>
            </div>

            {importing ? (
              <div className="mt-4">
                <div className="flex items-center gap-2 text-sm font-medium text-fg"><Spinner className="h-4 w-4" /> Importando historial…</div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <motion.div className="h-full rounded-full brand-gradient" initial={{ width: 0 }} animate={{ width: `${hist?.import?.progress ?? 0}%` }} transition={{ ease: 'easeOut' }} />
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <p className="tabular text-xs text-subtle">{hist?.import?.messages_imported ?? 0} mensajes importados</p>
                  <Button size="sm" variant="secondary" onClick={stopImport}><Square size={13} /> Detener</Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <Button variant="secondary" onClick={importOnDemand} disabled={busy}>
                  <DownloadCloud size={15} /> Importar bajo demanda
                </Button>
                <Button variant="secondary" onClick={importFullRescan} disabled={busy}>
                  <History size={15} /> Importar todo (reconectar)
                </Button>
              </div>
            )}
            {!importing && hist?.import && ['done', 'stopped', 'failed'].includes(hist.import.status) && (
              <div className="mt-3 text-xs text-subtle">
                <p>
                  Última importación: {hist.import.status === 'done' ? 'completada' : hist.import.status === 'stopped' ? 'detenida' : 'fallida'} · {hist.import.messages_imported} mensajes.
                </p>
                {hist.import.status === 'done' && hist.import.source === 'on_demand' && hist.import.messages_imported === 0 && (
                  <p className="mt-1 text-warn">
                    WhatsApp no envió mensajes más antiguos por esta vía. Para traer todo tu historial usa <b>Importar todo (reconectar)</b>.
                  </p>
                )}
              </div>
            )}
          </Card>
        )}
      </PageBody>
    </Shell>
  );
}

/** Link by typing a code in WhatsApp: works with a single phone. */
function PhoneCode({ phone, setPhone, code, busy, onAsk }: {
  phone: string; setPhone: (v: string) => void; code: { text: string; at: number; seconds: number } | null; busy: boolean; onAsk: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setNow(Date.now()); setCopied(false);
    if (!code) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [code]);
  const left = code ? Math.max(0, Math.ceil(code.seconds - (now - code.at) / 1000)) : 0;

  if (code && left > 0) {
    const shown = `${code.text.slice(0, 4)}-${code.text.slice(4)}`;
    return (
      <div>
        <h2 className="font-display text-xl font-semibold text-fg">Escribe este código en WhatsApp</h2>
        <p className="tabular mt-4 select-all font-mono text-3xl font-semibold tracking-[0.15em] text-fg" aria-label={code.text.split('').join(' ')}>{shown}</p>
        <Button className="mt-3" variant="secondary" size="sm" onClick={() => { navigator.clipboard?.writeText(code.text).then(() => setCopied(true)).catch(() => {}); }}>
          {copied ? 'Copiado' : 'Copiar código'}
        </Button>
        <p className="tabular mt-2 text-xs text-subtle">Vence en {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
        <ol className="mx-auto mt-4 max-w-sm space-y-1.5 text-left text-sm text-muted">
          <li className="flex gap-2"><span className="text-brand">1.</span> Si te llega un aviso de WhatsApp, tócalo. Si no, abre WhatsApp → Ajustes (o ⋮ en Android) → Dispositivos vinculados → Vincular un dispositivo.</li>
          <li className="flex gap-2"><span className="text-brand">2.</span> <span>Toca <b className="text-fg">Vincular con número de teléfono</b>.</span></li>
          <li className="flex gap-2"><span className="text-brand">3.</span> Escribe el código y vuelve aquí.</li>
        </ol>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); onAsk(); }}>
      <h2 className="font-display text-xl font-semibold text-fg">Conecta tu WhatsApp</h2>
      <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
        {code ? 'El código venció. Pide uno nuevo.' : 'Desde este mismo celular: te damos un código y lo escribes en WhatsApp.'}
      </p>
      <label className="mx-auto mt-5 block max-w-xs text-left text-xs font-medium text-muted">
        Número de WhatsApp del negocio
        <input type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="987 654 321"
          className="mt-1 block w-full rounded-xl border border-border bg-surface px-3 py-3 text-base text-fg outline-none focus:border-brand" />
      </label>
      <Button type="submit" className="mt-4 w-full max-w-xs" disabled={busy}>{busy ? 'Creando código…' : 'Darme mi código'}</Button>
    </form>
  );
}
