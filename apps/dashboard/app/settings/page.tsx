'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bot, Sparkles, Wallet, ShieldCheck, HelpCircle, Trash2, AlertTriangle, Store, Wand2, CreditCard, Check, Bell, Coins, Send, Download, Database, Plus, ChevronDown, BookOpen, SunMoon, Palette, UserRound, FileText, ReceiptText, type LucideIcon } from 'lucide-react';
import Shell from '@/components/Shell';
import { api, deleteAccount, getStatus, startCheckout, openBillingPortal, changePlan, cancelSubscription, resumeSubscription, setAutoRenew, syncBilling, changePassword, getToken, getBusinessId, ENGINE_URL, type Status, type CheckoutTier, type BillingInterval } from '@/lib/api';
import { track } from '@/lib/analytics';
import { cn } from '@/lib/cn';
import { PageHeader, PageBody, Card, SectionCard, Input, Textarea, Select, Segmented, Switch, Button, Field, Badge } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/Modal';
import BrandTab from '@/components/brand/BrandTab';
import SunatTab from '@/components/documents/SunatTab';
import { SUNAT_OPEN } from '@/components/documents/types';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useTheme } from '@/components/ThemeProvider';

type TabId = 'ia' | 'perfil' | 'marca' | 'apariencia' | 'plan' | 'pagos' | 'caja' | 'boletas' | 'facturas' | 'faqs';
const TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'ia', label: 'Empleado IA', icon: Bot },
  { id: 'perfil', label: 'Perfil', icon: Store },
  { id: 'marca', label: 'Marca', icon: Palette },
  { id: 'apariencia', label: 'Apariencia', icon: SunMoon },
  { id: 'plan', label: 'Plan', icon: CreditCard },
  { id: 'pagos', label: 'Pagos', icon: Wallet },
  { id: 'caja', label: 'Caja y reportes', icon: Coins },
  { id: 'boletas', label: 'Boletas', icon: ReceiptText },
  { id: 'facturas', label: 'Facturas (Cuadra)', icon: FileText },
  { id: 'faqs', label: 'Ayuda', icon: HelpCircle },
];

// Static how-to help about WABOS itself (not the store's own FAQs — those live in Conocimiento).
const WABOS_HELP: { q: string; a: string }[] = [
  { q: '¿Cómo recibo pedidos?', a: 'Publica tu carta digital y comparte su enlace en tus estados, tu perfil y tus grupos. El cliente elige, te escribe por WhatsApp y el pedido aparece en Pedidos: lo aceptas, lo cobras y lo marcas entregado.' },
  { q: '¿Tengo que conectar mi WhatsApp?', a: 'No. La carta, los pedidos, las ventas y la caja funcionan sin conectarlo. Si quieres que la IA responda tus chats y revise comprobantes, entra a WhatsApp en el menú y vincúlalo con un código o un QR.' },
  { q: '¿Cómo agrego productos?', a: 'En Productos toca "Nuevo producto". Agrega nombre, precio, costo (para ver tu ganancia) y opcionalmente categoría, stock y SKU.' },
  { q: '¿Cómo registro una venta?', a: 'Entra a Vender, toca los productos para agregarlos al carrito, elige el método de pago y presiona Cobrar. Verás el vuelto al instante.' },
  { q: '¿Qué es Conocimiento y para qué sirve?', a: 'Es la base con la que responde tu Empleado IA: políticas de envío, devoluciones, preguntas frecuentes e info de tu marca. Mientras más completa, mejor responde.' },
  { q: '¿Cómo veo mis ingresos y reportes?', a: 'En Caja controlas ingresos y gastos y cierras el día. Inicio muestra tus ventas del día y de la semana.' },
  { q: '¿Cómo cambio mi plan?', a: 'En Ajustes → Plan puedes ver tu plan actual, tu uso de mensajes IA y mejorar o gestionar tu suscripción.' },
  ...(SUNAT_OPEN ? [{ q: '¿Puedo emitir boletas y facturas?', a: 'Sí, si tienes una cuenta de Nubefact (se paga aparte). Conéctala en Ajustes → Boletas y emite desde cada venta. Sin eso puedes dar una nota de venta, que es una constancia y no reemplaza a la boleta.' }] : []),
];

const PROFILE: { key: string; label: string; hint?: string; textarea?: boolean }[] = [
  { key: 'business_name', label: 'Nombre del negocio' },
  { key: 'business_description', label: 'Descripción', hint: 'Qué vendes, dónde estás, delivery, métodos de pago…', textarea: true },
  { key: 'business_hours', label: 'Horario de atención' },
  { key: 'ai_tone', label: 'Tono del Empleado IA', hint: 'Ej.: amigable y cercano, responde en español peruano' },
  { key: 'ai_instructions', label: 'Instrucciones extra para la IA', hint: 'Reglas propias del negocio', textarea: true },
];

// useSearchParams, not window.location: on an in-app link the page renders before
// the browser's URL changes, so location still has the previous page's query.
const tabFrom = (q: { get(k: string): string | null; has(k: string): boolean }): TabId => {
  if (q.has('billing')) return 'plan';
  return TABS.find((x) => x.id === q.get('tab'))?.id ?? 'ia';
};

export default function SettingsPage() {
  return <Suspense><Settings /></Suspense>;
}

function Settings() {
  const query = useSearchParams();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [aiAvailable, setAiAvailable] = useState(true);
  const [tab, setTab] = useState<TabId>(() => tabFrom(query));
  // A link from one tab to another (Marca → Ver planes) stays on this page.
  useEffect(() => { if (query.has('tab') || query.has('billing')) setTab(tabFrom(query)); }, [query]);
  // A link can open a tab that is off the strip on a phone: bring it into view.
  // A ref callback, because Shell draws its children only once the session is known.
  const strip = useCallback((box: HTMLDivElement | null) => {
    const on = box?.querySelector<HTMLElement>(`[data-tab="${tab}"]`);
    if (box && on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.clientWidth) / 2;
  }, [tab]);
  const toast = useToast();
  // Facturas (Cuadra) is a B2B integration for a single partner; an ordinary
  // shop has no use for it and would only be confused by it. The tab shows once
  // the business has it configured, or when opened through the
  // /settings?tab=facturas link used to set it up.
  const cuadraLink = query.get('tab') === 'facturas';

  const load = useCallback(() => {
    api<Record<string, any>>('/api/settings').then((s) => {
      setAiAvailable(Boolean(s._aiAvailable));
      delete s._aiAvailable;
      setSettings(s);
    }).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const set = (key: string, value: string) => setSettings((s) => ({ ...s, [key]: value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
    toast('Ajustes guardados', 'success');
  }
  async function saveOne(key: string, value: string) {
    set(key, value);
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({ [key]: value }) });
  }

  // Bridge setup aids. Both hit the engine directly so the owner sees the real
  // answer, not an optimistic "guardado".
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeResult, setBridgeResult] = useState('');

  async function testNotification() {
    setBridgeBusy(true); setBridgeResult('');
    try {
      await api('/api/payment-notifications/test', { method: 'POST', body: JSON.stringify({ amount: 1 }) });
      setBridgeResult('Listo. Abre Cobros: deberías ver una notificación de prueba de S/ 1.00.');
    } catch (err: any) {
      setBridgeResult(err.message ?? 'No se pudo insertar la notificación.');
    } finally { setBridgeBusy(false); }
  }

  async function testImap() {
    setBridgeBusy(true); setBridgeResult('');
    try {
      const r = await api<{ ok: boolean; message: string }>('/api/payment-notifications/test-imap', { method: 'POST' });
      setBridgeResult(r.message);
    } catch (err: any) {
      setBridgeResult(err.message ?? 'No se pudo probar la conexión.');
    } finally { setBridgeBusy(false); }
  }

  const aiEnabled = settings.ai_enabled !== '0';
  const showCuadra = cuadraLink || settings.cuadra_intake_enabled === '1' || Boolean(settings.cuadra_intake_url);
  const visibleTabs = TABS.filter((t) => (t.id !== 'facturas' || showCuadra) && (t.id !== 'boletas' || SUNAT_OPEN || tab === 'boletas'));

  return (
    <Shell>
      <PageBody className="max-w-3xl space-y-5 p-6 lg:p-8">
        <PageHeader title="Ajustes" subtitle="Perfil del negocio y configuración del Empleado IA."
          actions={
            <Link href="/?tour=1"><Button variant="secondary" size="sm"><Sparkles size={15} /> Ver tutorial</Button></Link>
          } />

        {/* Segmented tabs */}
        <div ref={strip} className="relative -mx-1 overflow-x-auto px-1 pb-1">
          <div className="flex w-max items-center gap-1 rounded-xl border border-border bg-surface-2 p-1">
            {visibleTabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  data-tab={t.id}
                  aria-current={active || undefined}
                  data-leaves={active ? undefined : ''}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition',
                    active ? 'bg-surface text-fg shadow-[var(--shadow-card)]' : 'text-muted hover:text-fg',
                  )}
                >
                  <Icon size={15} className={active ? 'text-brand' : 'text-subtle'} />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Empleado IA ── */}
        {tab === 'ia' && (
        <div className="page-fill space-y-5 fade-up">
        {/* AI employee */}
        <Card className="flex items-center justify-between p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/12 text-brand"><Bot size={18} /></span>
            <div>
              <div className="font-medium text-fg">Empleado IA</div>
              <p className="text-xs text-muted">
                {aiAvailable ? 'Responde automáticamente las conversaciones en modo IA.'
                  : <span className="inline-flex items-center gap-1 text-warn"><AlertTriangle size={12} /> Sin ANTHROPIC_API_KEY la IA no puede responder.</span>}
              </p>
            </div>
          </div>
          <Switch checked={aiEnabled} onChange={(v) => saveOne('ai_enabled', v ? '1' : '0')} label="Activar IA" />
        </Card>

        {/* Owner take-over */}
        <Card className="p-5">
          <div className="flex items-center gap-2"><UserRound size={16} className="text-accent" /><span className="font-medium text-fg">Cuando tú contestas</span></div>
          <p className="mt-1 text-xs text-muted">
            Si respondes un chat desde tu propio WhatsApp, la IA se calla al toque en esa conversación para no pisarte.
            Vuelve sola cuando el chat lleva un rato sin ningún mensaje — así nunca corta una conversación en curso.
          </p>
          <Select className="mt-3" value={settings.ai_resume_after_minutes ?? '60'}
            onChange={(e) => saveOne('ai_resume_after_minutes', e.target.value)}>
            <option value="30">La IA vuelve tras 30 min de silencio</option>
            <option value="60">La IA vuelve tras 1 hora de silencio</option>
            <option value="180">La IA vuelve tras 3 horas de silencio</option>
            <option value="1440">La IA vuelve al día siguiente</option>
            <option value="0">Nunca — la reactivo yo desde el inbox</option>
          </Select>
          <p className="mt-2 text-xs text-subtle">
            Esto solo aplica cuando <b>tú</b> interrumpes. Si el cliente pide hablar con una persona, o si un comprobante
            queda en revisión, el chat se queda en modo humano hasta que tú lo devuelvas.
          </p>
        </Card>

        {/* No model picker on purpose: replies pick their model per conversation
            (a cheaper one by default, a stronger one once the customer shows buying
            intent — see the engine's ai_model_default / ai_model_sales). The old
            picker wrote a setting the reply path never read. */}

        {/* Voice DNA */}
        <Card className="flex items-center justify-between gap-3 p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent/12 text-accent"><Wand2 size={18} /></span>
            <div>
              <div className="font-medium text-fg">ADN de voz</div>
              <p className="text-xs text-muted">
                {settings.communication_profile
                  ? 'Tu estilo aprendido está aplicado: la IA responde con la voz de tu negocio.'
                  : 'Deja que la IA lea tu historial y aprenda cómo escribe tu negocio.'}
              </p>
            </div>
          </div>
          <Link href="/voice"><Button size="sm" variant="secondary">{settings.communication_profile ? 'Ver' : 'Analizar'}</Button></Link>
        </Card>
        </div>
        )}

        {/* ── Perfil del negocio ── */}
        {tab === 'perfil' && (
        <div className="page-fill space-y-5 fade-up">
        {/* Business profile */}
        <form onSubmit={save}>
          <SectionCard title="Perfil del negocio">
            <div className="space-y-4">
              {PROFILE.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  {f.textarea
                    ? <Textarea value={settings[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} rows={3} />
                    : <Input value={settings[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />}
                </Field>
              ))}
              <Button>Guardar perfil</Button>
            </div>
          </SectionCard>
        </form>

        <ChangePassword toast={toast} />

        <DangerZone />
        </div>
        )}

        {/* ── Marca: carta digital + nota de venta ── */}
        {tab === 'marca' && <BrandTab toast={toast} />}

        {/* ── Apariencia ── */}
        {tab === 'apariencia' && <div className="page-fill fade-up"><AppearanceTab /></div>}

        {/* ── Plan / facturación ── */}
        {tab === 'plan' && <div className="page-fill fade-up"><PlanTab toast={toast} /></div>}

        {/* ── Pagos ── */}
        {tab === 'pagos' && (
        <div className="page-fill space-y-5 fade-up">
        {/* Payments identity */}
        <form onSubmit={save}>
          <SectionCard title="Pagos (Yape / Plin)" desc="WABOS compara los comprobantes de tus clientes contra estos datos.">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                { key: 'payments_yape_name', label: 'Nombre en Yape', hint: 'Tal como aparece al yapear' },
                { key: 'payments_yape_phone', label: 'Número Yape', hint: 'Ej. 987654321' },
                { key: 'payments_plin_name', label: 'Nombre en Plin' },
                { key: 'payments_plin_phone', label: 'Número Plin' },
              ].map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <Input value={settings[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                </Field>
              ))}
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium text-fg"><Wallet size={14} /> Confirmación automática</div>
                <p className="text-xs text-muted">⚠️ La IA lee el comprobante pero no confirma que el dinero llegó. Desactivado, todo pasa por tu revisión.</p>
              </div>
              <Switch checked={settings.payments_auto_confirm === '1'} onChange={(v) => set('payments_auto_confirm', v ? '1' : '0')} label="Auto-confirmar" />
            </div>
            <div className="mt-4"><Button>Guardar pagos</Button></div>
          </SectionCard>
        </form>

        {/* Collections: reminders + AI charges */}
        <form onSubmit={save}>
          <SectionCard title="Cobranza automática" desc="WABOS recuerda los pagos pendientes y marca los vencidos por ti.">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium text-fg"><Bell size={14} /> Enviar recordatorios de pago</div>
                <p className="text-xs text-muted">Para cobros con fecha de vencimiento, WABOS envía recordatorios por WhatsApp según el calendario de horas.</p>
              </div>
              <Switch checked={settings.payments_reminders_enabled === '1'} onChange={(v) => set('payments_reminders_enabled', v ? '1' : '0')} label="Recordatorios" />
            </div>
            {settings.payments_reminders_enabled === '1' && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Horas tras el vencimiento" hint="Separadas por coma. Ej. 24,72 recuerda al día y a los 3 días.">
                  <Input value={settings.payments_reminder_offsets_hours ?? '24,72'} onChange={(e) => set('payments_reminder_offsets_hours', e.target.value)} placeholder="24,72" />
                </Field>
                <Field label="Marcar vencido tras (horas)" hint="Pasado este tiempo el cobro pasa a 'Vencido'.">
                  <Input type="number" min="1" value={settings.payments_overdue_after_hours ?? '168'} onChange={(e) => set('payments_overdue_after_hours', e.target.value)} placeholder="168" />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Mensaje del recordatorio" hint="Usa {{amount}}, {{currency}} y {{concept}}.">
                    <Textarea rows={2} value={settings.payments_reminder_template ?? ''} onChange={(e) => set('payments_reminder_template', e.target.value)} placeholder="Hola 👋 Te recordamos que tienes un pago pendiente de {{currency}} {{amount}} ({{concept}})…" />
                  </Field>
                </div>
              </div>
            )}
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium text-fg"><Wallet size={14} /> Permitir que la IA genere cobros</div>
                <p className="text-xs text-muted">La IA podrá registrar un cobro durante la conversación y compartir tus datos de Yape/Plin cuando cierre una venta.</p>
              </div>
              <Switch checked={settings.payments_ai_charges_enabled === '1'} onChange={(v) => set('payments_ai_charges_enabled', v ? '1' : '0')} label="IA cobra" />
            </div>
            <div className="mt-4"><Button>Guardar cobranza</Button></div>
          </SectionCard>
        </form>

        {/* Bank verification */}
        <form onSubmit={save}>
          <SectionCard title="Verificación bancaria (anti-fraude)"
            actions={<span className="inline-flex items-center gap-1 text-xs text-brand"><ShieldCheck size={13} /> ground truth</span>}>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="text-sm font-medium text-fg">Exigir cruce con notificación real del banco</div>
                <p className="text-xs text-muted">Recomendado. Un pago solo se confirma si el comprobante coincide con la notificación real de Yape/Plin (monto + N° de operación). Una captura falsa nunca se aprueba sola.</p>
              </div>
              <Switch checked={settings.payments_require_bank_match !== '0'} onChange={(v) => set('payments_require_bank_match', v ? '1' : '0')} label="Exigir cruce" />
            </div>

            <div className="mt-4">
              <Field label="Fuente de notificaciones" hint="De dónde WABOS obtiene los avisos reales de pago.">
                <Select value={settings.payments_ground_truth_source ?? 'off'} onChange={(e) => set('payments_ground_truth_source', e.target.value)}>
                  <option value="off">Ninguna (todo pasa a revisión manual)</option>
                  <option value="email">Correo (sin instalar nada) — recomendado</option>
                  <option value="webhook">Webhook (app reenviadora / tercero)</option>
                </Select>
              </Field>
              {/* The forward bridge is not a "source": it works alongside whichever
                  one is selected, including "Ninguna", so it gets its own note
                  rather than a fourth option that would look mutually exclusive. */}
              <p className="mt-2 text-xs text-subtle">
                Además, sin instalar nada: <b>reenvía la notificación de Yape/Plin al WhatsApp de tu negocio</b> y
                queda registrada al instante. Solo se acepta desde tu número personal, el que pones en
                Caja y reportes › Reporte diario{settings.digest_owner_phone ? '' : ' (aún sin configurar)'}.
              </p>
            </div>

            {settings.payments_ground_truth_source === 'email' && (
              <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-surface-2 p-3 sm:grid-cols-2">
                <p className="text-xs text-muted sm:col-span-2">Activa en Yape/Plin el aviso por correo (mínimo S/10) apuntando a esta bandeja. WABOS la lee y cruza los pagos.</p>
                {[
                  { key: 'payments_imap_host', label: 'Servidor IMAP', hint: 'ej. imap.gmail.com' },
                  { key: 'payments_imap_port', label: 'Puerto', hint: '993' },
                  { key: 'payments_imap_user', label: 'Correo (usuario)' },
                  { key: 'payments_imap_pass', label: 'Contraseña de aplicación', hint: 'no tu contraseña normal' },
                ].map((f) => (
                  <Field key={f.key} label={f.label} hint={f.hint}>
                    <Input type={f.key === 'payments_imap_pass' ? 'password' : 'text'} value={settings[f.key] ?? ''} onChange={(e) => set(f.key, e.target.value)} />
                  </Field>
                ))}
                <div className="sm:col-span-2">
                  <Button type="button" variant="secondary" size="sm" onClick={testImap} disabled={bridgeBusy}>
                    <Send size={14} /> Probar conexión
                  </Button>
                  <p className="mt-2 text-xs text-subtle">Guarda primero. La prueba se conecta de verdad y te dice si leyó alguna alerta de pago.</p>
                </div>
              </div>
            )}

            {settings.payments_ground_truth_source === 'webhook' && (
              <div className="mt-3 space-y-3 rounded-xl bg-surface-2 p-3">
                <Field label="URL del webhook" hint="Esta es la dirección a la que tu celular debe enviar cada notificación.">
                  <Input readOnly value={`${ENGINE_URL || window.location.origin}/api/webhooks/payment`} onFocus={(e) => e.currentTarget.select()} />
                </Field>
                <Field label="Secreto del webhook" hint="Va en el header x-wabos-secret. Sin él, cualquiera podría inventar pagos.">
                  <div className="flex gap-2">
                    <Input value={settings.payments_webhook_secret ?? ''} onChange={(e) => set('payments_webhook_secret', e.target.value)} placeholder="un secreto largo y aleatorio" />
                    <Button type="button" variant="secondary" onClick={() => set('payments_webhook_secret', crypto.randomUUID().replace(/-/g, ''))}>
                      Generar
                    </Button>
                  </div>
                </Field>
                {/* Inline, not a link: docs/ isn't served from here, and this is
                    the whole configuration anyway — an owner with MacroDroid or
                    Tasker open needs exactly these two things in front of them. */}
                <div className="rounded-lg bg-surface-3 p-3">
                  <p className="text-xs font-medium text-fg">En tu celular (MacroDroid o Tasker):</p>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs text-muted">
                    <li>Disparador: notificación nueva de la app <b>Yape</b> (o Plin).</li>
                    <li>Acción: petición HTTP <b>POST</b> a la URL de arriba.</li>
                    <li>Header: <code className="rounded bg-surface px-1">x-wabos-secret</code> con el secreto de arriba.</li>
                    <li>Cuerpo (JSON), usando el texto de la notificación:</li>
                  </ol>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-surface p-2.5 text-[11px] leading-relaxed text-muted">{`{
  "provider": "yape",
  "amount": 45.00,
  "sender_name": "ROSA QUISPE",
  "operation_number": "98765432",
  "external_id": "{notification_id}"
}`}</pre>
                  <p className="mt-2 text-xs text-subtle">
                    <b>external_id</b> debe ser distinto en cada pago — es lo que evita que una misma
                    notificación se registre dos veces. Si tu app no da un id, usa la fecha y hora.
                  </p>
                </div>
              </div>
            )}

            {/* Delivery. Lives here because the question is asked as part of the
                payment confirmation, not as a separate flow. */}
            <div className="mt-4 rounded-xl border border-border p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-fg">Pedir dirección de delivery</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Al confirmar un pago, la IA pide la dirección y una referencia, y las guarda en el pedido.
                    Solo pregunta <b>después</b> de que el pago está confirmado — nunca antes, y nunca a quien no compró.
                  </p>
                </div>
                <Switch checked={settings.delivery_enabled === '1'}
                  onChange={(v) => set('delivery_enabled', v ? '1' : '0')} label="Pedir dirección" />
              </div>
              {settings.delivery_enabled === '1' && (
                <div className="mt-3">
                  <Field label="Cómo lo pregunta" hint="Se envía junto con el mensaje de pago confirmado.">
                    <Input value={settings.payments_delivery_prompt_template ?? ''}
                      placeholder="¿A qué dirección te lo enviamos? Mándanos la dirección y una referencia para ubicarla 📍"
                      onChange={(e) => set('payments_delivery_prompt_template', e.target.value)} />
                  </Field>
                </div>
              )}
            </div>

            {/* Works for every source: proves the chain end to end without a real payment. */}
            <div className="mt-4 rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-fg">¿Está llegando?</p>
                  <p className="text-xs text-muted">Inserta una notificación de prueba en el registro, igual que lo haría tu celular.</p>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={testNotification} disabled={bridgeBusy}>
                  <Bell size={14} /> Enviar notificación de prueba
                </Button>
              </div>
              {bridgeResult && <p className="mt-2 text-xs text-muted">{bridgeResult}</p>}
            </div>
            <div className="mt-4"><Button>Guardar verificación</Button></div>
          </SectionCard>
        </form>
        </div>
        )}

        {/* ── Facturas (Cuadra intake) ── */}
        {tab === 'facturas' && showCuadra && (
        <div className="page-fill space-y-5 fade-up">
        <form onSubmit={save}>
          <SectionCard title="Recepción de facturas (Cuadra)"
            desc="Usa este número como buzón de facturas: los PDF, XML y fotos que envíen los números autorizados se reenvían a Cuadra para revisión. WABOS no aprueba ni paga nada.">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <div className="text-sm font-medium text-fg">Reenviar facturas a Cuadra</div>
                <p className="text-xs text-muted">Recomendado en un número dedicado solo a facturas, con el Empleado IA apagado.</p>
              </div>
              <Switch checked={settings.cuadra_intake_enabled === '1'} onChange={(v) => set('cuadra_intake_enabled', v ? '1' : '0')} label="Reenviar" />
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="URL de recepción" hint="Te la da Cuadra; termina en /api/intake/whatsapp">
                <Input value={settings.cuadra_intake_url ?? ''} placeholder="https://cuadra.tu-empresa.pe/api/intake/whatsapp"
                  onChange={(e) => set('cuadra_intake_url', e.target.value.trim())} />
              </Field>
              <Field label="ID de conector">
                <Input value={settings.cuadra_intake_key_id ?? ''} onChange={(e) => set('cuadra_intake_key_id', e.target.value.trim())} />
              </Field>
              <Field label="Clave secreta" hint="Se muestra una sola vez al crear el conector en Cuadra.">
                <Input type="password" value={settings.cuadra_intake_secret ?? ''} onChange={(e) => set('cuadra_intake_secret', e.target.value.trim())} />
              </Field>
              <Field label="Mensaje de confirmación" hint="Se envía una vez por cada grupo de archivos recibidos.">
                <Input value={settings.cuadra_intake_ack ?? ''} placeholder="Recibido ✅, lo pasamos a revisión."
                  onChange={(e) => set('cuadra_intake_ack', e.target.value)} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Números autorizados" hint="Proveedores y personal de cuentas por pagar. Uno por línea o separados por coma. Los demás números se ignoran.">
                  <Textarea rows={4} value={settings.cuadra_intake_senders ?? ''} placeholder={'51987654321\n51912345678'}
                    onChange={(e) => set('cuadra_intake_senders', e.target.value)} />
                </Field>
              </div>
            </div>
            <div className="mt-4"><Button>Guardar recepción de facturas</Button></div>
          </SectionCard>
        </form>
        </div>
        )}

        {/* ── Caja y reportes ── */}
        {tab === 'caja' && (
          <div className="page-fill fade-up"><CajaTab settings={settings} saveOne={saveOne} toast={toast} /></div>
        )}

        {/* ── Boletas y facturas (Nubefact) ── */}
        {tab === 'boletas' && <div className="page-fill fade-up"><SunatTab toast={toast} /></div>}

        {/* ── Ayuda (WABOS FAQs) ── */}
        {tab === 'faqs' && (
        <div className="page-fill space-y-5 fade-up">
        <SectionCard title="Ayuda de WABOS" desc="Cómo usar WABOS. ¿Buscas las preguntas frecuentes de TU tienda? Están en Conocimiento."
          actions={<HelpCircle size={16} className="text-subtle" />}>
          <div className="space-y-2">
            {WABOS_HELP.map((h) => (
              <details key={h.q} className="group rounded-xl border border-border bg-surface-2 px-3.5 py-3">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-fg">
                  {h.q}
                  <ChevronDown size={16} className="shrink-0 text-subtle transition group-open:rotate-180" />
                </summary>
                <p className="mt-2 text-sm text-muted">{h.a}</p>
              </details>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-dashed border-border px-3.5 py-3">
            <p className="text-sm text-muted">Las preguntas frecuentes de tu tienda (las que responde tu Empleado IA) ahora viven en Conocimiento.</p>
            <Link href="/knowledge"><Button variant="secondary" size="sm"><BookOpen size={15} /> Ir a Conocimiento</Button></Link>
          </div>
        </SectionCard>
        </div>
        )}
      </PageBody>
    </Shell>
  );
}

// Plan + billing. Shows the current tier, AI-message usage against the cap, and
// (when billing is configured) upgrade / manage-subscription actions.
const TIER_META: Record<string, { label: string; blurb: string }> = {
  free: { label: 'Gratis', blurb: 'Para empezar, sin vencimiento' },
  basico: { label: 'Básico', blurb: 'Para empezar a atender mejor' },
  avanzado: { label: 'Avanzado', blurb: 'El favorito de los negocios que venden' },
  pro: { label: 'Pro', blurb: 'Para equipos y operaciones serias' },
  enterprise: { label: 'Empresarial', blurb: 'Múltiples sucursales, a tu medida' },
};

// The three self-serve plans, in upgrade order. Monthly only: the card provider
// stops on 2027-03-31, so nobody may prepay a year with it.
const SELF_SERVE: { tier: CheckoutTier; popular?: boolean }[] = [{ tier: 'basico' }, { tier: 'avanzado', popular: true }, { tier: 'pro' }];

// Where the Empresarial "Contáctanos" button points. Override per deployment.
const CONTACT_URL = process.env.NEXT_PUBLIC_CONTACT_URL ?? 'mailto:hola@wabos.co';

const MANAGEABLE = ['active', 'on_trial', 'past_due', 'cancelled', 'paused'];

// Lemon Squeezy's subscription statuses, as the owner should read them.
const SUB_LABEL: Record<string, string> = {
  on_trial: 'En prueba', past_due: 'Pago pendiente', unpaid: 'Sin pagar', cancelled: 'Cancelada',
  expired: 'Vencida', paused: 'Pausada', manual: 'Pagado',
};

/**
 * Appearance. No preview pane on purpose: the whole app repaints instantly, so
 * a preview would just mirror the page behind it. The swatch card exists only
 * to surface tokens this screen doesn't otherwise render (status tones, the
 * elevated surface, a disabled control) so the theme can be judged at a glance.
 */
function AppearanceTab() {
  const { pref, resolved } = useTheme();

  return (
    <div className="space-y-5">
      <SectionCard title="Tema" desc="Se guarda solo en este dispositivo, no en tu cuenta.">
        <ThemeToggle />
        <p className="mt-3 text-xs text-subtle">
          {pref === 'system'
            ? `Sigue la configuración de tu sistema — ahora mismo se ve ${resolved === 'dark' ? 'oscuro' : 'claro'}.`
            : 'Se mantiene así aunque tu sistema cambie de apariencia.'}
        </p>
      </SectionCard>

      <SectionCard title="Muestra" desc="Cómo se ven los elementos con el tema activo.">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success" dot>Pagado</Badge>
          <Badge tone="warn" dot>Por revisar</Badge>
          <Badge tone="danger" dot>Rechazado</Badge>
          <Badge tone="brand">Avanzado</Badge>
          <Badge>Neutro</Badge>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-border bg-surface-2 p-4">
            <div className="text-xs text-subtle">Ingresos hoy</div>
            <div className="tabular mt-1 text-xl font-semibold text-fg">S/ 842.00</div>
            <div className="mt-1 text-xs text-success">+12% vs. ayer</div>
          </div>
          <div className="rounded-xl border border-border bg-surface-3 p-4">
            <div className="text-xs text-subtle">Superficie elevada</div>
            <div className="mt-1 text-sm text-muted">Bordes, sombras y contraste</div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button>Botón principal</Button>
          <Button variant="secondary">Secundario</Button>
          <Button variant="ghost">Terciario</Button>
        </div>
      </SectionCard>
    </div>
  );
}

function PlanTab({ toast }: { toast: (msg: string, tone?: 'success' | 'info' | 'error') => void }) {
  const confirm = useConfirm();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const overdue = !!status?.currentPeriodEnd && status.currentPeriodEnd * 1000 <= Date.now();
  const periodEnd = status?.currentPeriodEnd
    ? new Date(status.currentPeriodEnd * 1000).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })
    : null;
  const [interval, setBillingInterval] = useState<BillingInterval>('month');

  const refresh = () => getStatus().then(setStatus).catch(() => {});

  // Pull the subscription from the provider then refresh — used after checkout
  // (webhook-independent) and by the manual "Actualizar" button.
  async function sync(showToast = false) {
    try { await syncBilling(); await refresh(); if (showToast) toast('Estado actualizado.', 'info'); }
    catch (err: any) { if (showToast) toast(err.message, 'error'); }
  }

  useEffect(() => {
    refresh();
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'success') {
      // Returning from the provider's hosted checkout. The subscription itself
      // is confirmed by the webhook, not by this redirect — this event is the
      // funnel's end marker, and businesses.subscription_status stays the truth.
      track('subscribed');
      toast('¡Listo! Tu plan está activo.', 'success');
      // LS may take a moment to finalize; reconcile now and again shortly after.
      sync();
      const t = setTimeout(() => sync(), 4000);
      return () => clearTimeout(t);
    }
    if (params.get('billing') === 'pending') {
      toast('Todavía no vemos tu pago. Si ya pagaste, tu plan se activa solo en unos minutos.', 'info');
      const t = setTimeout(() => sync(), 8000);
      return () => clearTimeout(t);
    }
    if (params.get('auto') === 'on') toast('Listo: tu plan se renueva solo cada mes.', 'success');
    if (params.get('auto') === 'failed') toast('No se vinculó tu Yape ni tu tarjeta. No se cobró nada. Puedes intentarlo otra vez.', 'info');
    if (params.get('billing') === 'cancelled') toast('Pago cancelado.', 'info');
  }, [toast]);

  // New subscriber → hosted checkout (redirect). Existing subscriber → change plan in place.
  async function subscribe(tier: CheckoutTier) {
    setBusy(true);
    track('checkout_started', { tier, interval });
    try { await startCheckout(tier, interval); } catch (err: any) { toast(err.message, 'error'); setBusy(false); }
  }
  async function change(tier: CheckoutTier) {
    setBusy(true);
    try { await changePlan(tier, interval); toast('Plan actualizado.', 'success'); await refresh(); }
    catch (err: any) { toast(err.message, 'error'); }
    finally { setBusy(false); }
  }
  async function cancel() {
    if (!(await confirm({ title: 'Cancelar suscripción', message: 'Tu plan seguirá activo hasta el final del periodo ya pagado y luego bajará a la prueba gratis. Puedes reanudar antes de esa fecha.', confirmLabel: 'Cancelar suscripción', danger: true }))) return;
    setBusy(true);
    try { await cancelSubscription(); toast('Suscripción cancelada; sigue activa hasta el fin del periodo.', 'info'); await refresh(); }
    catch (err: any) { toast(err.message, 'error'); }
    finally { setBusy(false); }
  }
  async function resume() {
    setBusy(true);
    try { await resumeSubscription(); toast('Suscripción reanudada.', 'success'); await refresh(); }
    catch (err: any) { toast(err.message, 'error'); }
    finally { setBusy(false); }
  }
  async function renewAlone(on: boolean) {
    const price = status?.autoRenew.amount;
    const ok = await confirm(on
      ? { title: 'Renovar automáticamente', message: `Cada mes se cobrarán S/${price} al Yape o la tarjeta que vincules en la página de Flow. ${overdue ? 'Como tu plan ya venció, el primer cobro se hace hoy.' : `Hoy no se cobra nada: el primer cobro es el ${periodEnd}.`} Puedes desactivarlo cuando quieras.`, confirmLabel: 'Vincular Yape o tarjeta' }
      : { title: 'Desactivar la renovación automática', message: `No se te volverá a cobrar.${overdue ? '' : ` Tu plan sigue activo hasta el ${periodEnd}.`} Cuando quieras, puedes pagar otro mes tú mismo.`, confirmLabel: 'Desactivar' });
    if (!ok) return;
    setBusy(true);
    try { await setAutoRenew(on); if (on) return; toast('Renovación automática desactivada.', 'success'); await refresh(); }
    catch (err: any) { toast(err.message, 'error'); }
    setBusy(false);
  }
  async function manage() {
    setBusy(true);
    try { await openBillingPortal(); } catch (err: any) { toast(err.message, 'error'); setBusy(false); }
  }

  if (!status) return <Card className="p-5 text-sm text-muted">Cargando plan…</Card>;

  const tier = status.planTier;
  const meta = TIER_META[tier] ?? { label: tier, blurb: '' };
  const used = status.usage.aiMessages;
  const limit = status.usage.aiMessagesLimit;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const over = limit != null && used >= limit;

  const sub = status.subscriptionStatus;
  const hasSub = !!sub && MANAGEABLE.includes(sub);       // has a subscription we can modify
  const prepaid = status.billingProvider === 'flow';       // paid in advance, by month or by year
  const yearly = prepaid && interval === 'year';
  const auto = status.autoRenew;
  const cancelled = sub === 'cancelled';                   // scheduled to end at period end

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand/12 text-brand"><CreditCard size={18} /></span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="whitespace-nowrap font-medium text-fg">Plan actual</span>
                <Badge tone={tier === 'free' ? 'neutral' : 'brand'}>{meta.label}</Badge>
                {sub && sub !== 'active' && <Badge tone={sub === 'manual' ? 'neutral' : 'warn'}>{sub === 'manual' && overdue ? 'Por renovar' : SUB_LABEL[sub] ?? sub}</Badge>}
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {cancelled && periodEnd ? `Se cancela el ${periodEnd} — reanuda para seguir.`
                  : sub === 'manual' && periodEnd ? (overdue ? `Venció el ${periodEnd}. Sigue activo unos días mientras lo renuevas.` : auto.on ? `Se renueva solo el ${periodEnd}: S/${auto.amount}.` : `Pagado hasta el ${periodEnd}.`)
                  : hasSub && periodEnd ? `Se renueva el ${periodEnd}.`
                  : meta.blurb}
              </p>
            </div>
          </div>
          {status.billingAvailable && (
            <div className="flex shrink-0 items-center gap-2">
              <button onClick={() => sync(true)} disabled={busy} title="Actualizar estado desde el proveedor" className="text-xs text-subtle underline-offset-2 hover:text-fg hover:underline">Actualizar</button>
              {hasSub && (cancelled
                ? <Button size="sm" onClick={resume} disabled={busy}>Reanudar</Button>
                : <button onClick={cancel} disabled={busy} className="text-xs text-subtle underline-offset-2 hover:text-danger hover:underline">Cancelar</button>)}
              {hasSub && <Button size="sm" variant="secondary" onClick={manage} disabled={busy}>Gestionar</Button>}
            </div>
          )}
        </div>

        {/* Usage meter */}
        <div className="mt-5">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="text-muted">Mensajes de IA este mes</span>
            <span className={cn('tabular font-medium', over ? 'text-danger' : 'text-fg')}>
              {used.toLocaleString('es-PE')}{limit != null ? ` / ${limit.toLocaleString('es-PE')}` : ' · ilimitado'}
            </span>
          </div>
          {limit != null && (
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3">
              <div className={cn('h-full rounded-full transition-all', over ? 'bg-danger' : 'bg-brand')} style={{ width: `${pct}%` }} />
            </div>
          )}
          {over && <p className="mt-2 text-xs text-danger">Alcanzaste el límite: la IA dejó de responder automáticamente. Actualiza tu plan para reactivarla.</p>}
        </div>
      </Card>

      {status.billingAvailable ? (
        <>
        {auto.available && sub === 'manual' && auto.amount !== null && (
          <Card className="flex items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="font-medium text-fg">Renovar automáticamente</p>
              <p className="mt-0.5 text-xs text-muted">
                {auto.on ? `Próximo cobro: S/${auto.amount} ${overdue ? 'en estos días' : `el ${periodEnd}`}${auto.label ? `, con ${auto.label}` : ''}.`
                  : `Vincula tu Yape o tarjeta y olvídate de pagar cada mes. El primer cobro sería de S/${auto.amount} ${overdue ? 'hoy' : `el ${periodEnd}`}.`}
              </p>
            </div>
            <Switch checked={auto.on} onChange={(on) => { if (!busy) renewAlone(on); }} label="Renovar automáticamente" />
          </Card>
        )}
        {prepaid && (
          <Segmented value={interval} onChange={setBillingInterval} options={[{ id: 'month', label: 'Por mes' }, { id: 'year', label: 'Por año · 5% menos' }]} />
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {SELF_SERVE.map(({ tier: t, popular }) => {
            const price = yearly ? status.yearPrices[t] : status.planPrices[t];
            return (
            <Card key={t} className={cn('flex flex-col gap-3 p-5', popular && 'border-brand/40')}>
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-fg">{TIER_META[t].label}</span>
                  {tier === t ? <Badge tone="brand"><Check size={11} /> Actual</Badge>
                    : popular ? <Badge tone="brand" className="whitespace-nowrap">Más popular</Badge> : null}
                </div>
                <p className="mt-1 text-xl font-semibold text-fg">S/{price.toLocaleString('es-PE')}<span className="text-xs font-normal text-subtle"> {yearly ? '/año' : '/mes'}</span></p>
                {yearly && <p className="mt-0.5 text-xs font-medium text-success">Ahorras S/{status.planPrices[t] * 12 - price}</p>}
                <p className="mt-0.5 text-xs text-muted">{TIER_META[t].blurb}</p>
              </div>
              {tier === t ? (
                cancelled
                  ? <Button className="mt-auto w-full" disabled={busy} onClick={resume}>Reanudar</Button>
                  : prepaid && sub === 'manual'
                  ? <Button className="mt-auto w-full" disabled={busy} onClick={() => subscribe(t)}>{yearly ? 'Pagar 1 año' : 'Pagar otro mes'}</Button>
                  : <Button className="mt-auto w-full" variant="secondary" disabled>Plan actual</Button>
              ) : (
                <Button className="mt-auto w-full" disabled={busy} onClick={() => (hasSub ? change(t) : subscribe(t))}>
                  {hasSub ? `Cambiar a ${TIER_META[t].label}` : prepaid ? `Pagar 1 ${yearly ? 'año' : 'mes'} de ${TIER_META[t].label}` : `Suscribirme a ${TIER_META[t].label}`}
                </Button>
              )}
            </Card>
            );
          })}
          {/* Enterprise is contact-us — set up manually, no self-serve checkout. */}
          <Card className="flex flex-col gap-3 p-5">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-fg">{TIER_META.enterprise.label}</span>
                {tier === 'enterprise' && <Badge tone="brand"><Check size={11} /> Actual</Badge>}
              </div>
              <p className="mt-1 text-xl font-semibold text-fg">A tu medida</p>
              <p className="mt-0.5 text-xs text-muted">{TIER_META.enterprise.blurb}</p>
            </div>
            <a href={CONTACT_URL} className="mt-auto"><Button variant="secondary" className="w-full">Contáctanos</Button></a>
          </Card>
        </div>
        {prepaid && (
          <p className="text-xs text-muted">
            {yearly
              ? `Es un solo pago por 12 meses en la página segura de Flow. No se renueva solo: te avisamos antes de que venza.${auto.on ? ' Al pagarlo se apaga tu renovación automática.' : ''}`
              : `Pagas un mes por adelantado en la página segura de Flow. ${auto.on ? 'Después se renueva solo hasta que lo desactives.' : 'No se cobra solo: te avisamos antes de que venza.'}`}
            {' '}Si pagas antes, el tiempo se suma. Si cambias de plan, los días que te quedan pasan al plan nuevo según su precio.
          </p>
        )}
        </>
      ) : (
        <Card className="p-5 text-sm text-muted">
          El cobro con tarjeta aún no está configurado en este entorno. Configura las claves de facturación para habilitar las suscripciones.
        </Card>
      )}
    </div>
  );
}

// Permanent account + data deletion. Irreversible, so it's gated behind a
// destructive confirm and lives at the bottom of the profile tab.
function DangerZone() {
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    const ok = await confirm({
      title: 'Eliminar cuenta',
      message: 'Se eliminarán permanentemente tu cuenta y TODOS los datos de tu negocio: catálogo, contactos, chats, agentes, base de conocimiento y la conexión de WhatsApp. Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar todo',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteAccount();
      router.replace('/register');
    } catch (err: any) {
      toast(err?.message ?? 'No se pudo eliminar la cuenta', 'error');
      setBusy(false);
    }
  }

  return (
    <Card className="border-danger/30 p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-danger/10 text-danger"><AlertTriangle size={18} /></span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-fg">Eliminar cuenta</h3>
          <p className="mt-0.5 text-sm text-muted">Borra tu cuenta y todos los datos de tu negocio de forma permanente. No se puede deshacer.</p>
          <Button variant="danger" className="mt-4" onClick={remove} disabled={busy}>
            <Trash2 size={15} /> {busy ? 'Eliminando…' : 'Eliminar mi cuenta'}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// Change the account password from inside the app (logged-in flow). Accounts that
// only ever used Google sign-in won't know a current password — they set one via
// the "forgot password" link on the login screen instead.
function ChangePassword({ toast }: { toast: (msg: string, tone?: 'success' | 'info' | 'error') => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < 8) { toast('La nueva contraseña debe tener al menos 8 caracteres', 'error'); return; }
    if (next !== confirm) { toast('Las contraseñas no coinciden', 'error'); return; }
    setBusy(true);
    try {
      await changePassword(current, next);
      toast('Contraseña actualizada', 'success');
      setCurrent(''); setNext(''); setConfirm('');
    } catch (err: any) {
      toast(err?.message ?? 'No se pudo cambiar la contraseña', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <SectionCard title="Contraseña" desc="Cambia la contraseña con la que inicias sesión.">
        <div className="space-y-4">
          <Field label="Contraseña actual">
            <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="Nueva contraseña" hint="Mínimo 8 caracteres">
            <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Confirmar nueva contraseña">
            <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </Field>
          <Button disabled={busy || !current || !next || !confirm}>{busy ? 'Guardando…' : 'Cambiar contraseña'}</Button>
        </div>
      </SectionCard>
    </form>
  );
}

// Caja y reportes: the daily WhatsApp/email close ("Cierre de día") and data
// backup/export. The digest keeps the shopkeeper informed even when they're not
// in the app; the export/backup section answers "where is my data, really".
interface LatestBackup { configured: boolean; latest: { size_bytes: number; total_rows: number; status: string; created_at: number } | null }

function CajaTab({ settings, saveOne, toast }: {
  settings: Record<string, string>;
  saveOne: (key: string, value: string) => void | Promise<void>;
  toast: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [backup, setBackup] = useState<LatestBackup | null>(null);

  const channel = settings.digest_channel || 'whatsapp';
  const enabled = settings.digest_enabled === '1';
  const wantsEmail = channel === 'email' || channel === 'both';

  useEffect(() => { api<LatestBackup>('/api/backups/latest').then(setBackup).catch(() => {}); }, []);

  async function showPreview() {
    try { const d = await api<{ text: string }>('/api/digest/preview'); setPreview(d.text); }
    catch { toast('No se pudo generar el resumen', 'error'); }
  }
  async function sendNow() {
    setSending(true);
    try {
      const r = await api<{ delivered: string[] }>('/api/digest/send-now', { method: 'POST' });
      toast(r.delivered.length ? `Enviado por ${r.delivered.join(' y ')}` : 'Generado (sin canal de envío activo)', r.delivered.length ? 'success' : 'info');
    } catch { toast('No se pudo enviar', 'error'); } finally { setSending(false); }
  }
  async function downloadCsv(table: string) {
    try {
      const res = await fetch(`${ENGINE_URL}/api/export.csv?table=${table}`, {
        headers: { Authorization: `Bearer ${getToken()}`, ...(getBusinessId() ? { 'X-Business-Id': getBusinessId() } : {}) },
      });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `${table}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch { toast('No se pudo descargar', 'error'); }
  }

  const fmtDate = (epoch: number) => new Date(epoch * 1000).toLocaleString('es-PE');
  const HOURS = Array.from({ length: 24 }, (_, i) => i);

  return (
    <div className="space-y-5">
      {/* Payment methods & commissions */}
      <MethodsEditor toast={toast} />

      {/* Daily digest */}
      <SectionCard title="Reporte diario (Cierre de día)" desc="Recibe cada noche el resumen de ventas, gastos y ganancia — por WhatsApp a tu número personal.">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-fg">Activar reporte diario</p>
            <p className="mt-0.5 text-xs text-muted">Tu número de negocio te envía el resumen a tu WhatsApp personal.</p>
          </div>
          <Switch checked={enabled} onChange={(v) => saveOne('digest_enabled', v ? '1' : '0')} label="Reporte diario" />
        </div>
        {enabled && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Canal de envío">
                <Select value={channel} onChange={(e) => saveOne('digest_channel', e.target.value)}>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Correo</option>
                  <option value="both">Ambos</option>
                </Select>
              </Field>
              <Field label="Hora de envío">
                <Select value={settings.digest_hour || '21'} onChange={(e) => saveOne('digest_hour', e.target.value)}>
                  {HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Tu número personal de WhatsApp" hint="Con código de país, solo dígitos. Ej. 51987654321">
              <Input value={settings.digest_owner_phone || ''} onChange={(e) => saveOne('digest_owner_phone', e.target.value.replace(/\D/g, ''))} placeholder="51987654321" inputMode="numeric" />
            </Field>
            {wantsEmail && (
              <Field label="Correo para el reporte">
                <Input value={settings.digest_owner_email || ''} onChange={(e) => saveOne('digest_owner_email', e.target.value)} placeholder="tucorreo@ejemplo.com" type="email" />
              </Field>
            )}
            <Field label="Zona horaria" hint="Define cuándo empieza y termina 'el día'.">
              <Input value={settings.business_timezone || 'America/Lima'} onChange={(e) => saveOne('business_timezone', e.target.value)} placeholder="America/Lima" />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={showPreview}><Coins size={15} /> Ver resumen de hoy</Button>
              <Button onClick={sendNow} disabled={sending}><Send size={15} /> {sending ? 'Enviando…' : 'Enviar ahora'}</Button>
            </div>
            {preview && (
              <pre className="mt-2 whitespace-pre-wrap rounded-xl border border-border bg-surface-2 p-4 text-xs text-fg">{preview}</pre>
            )}
          </div>
        )}
      </SectionCard>

      {/* Backup + export moved below (rendered after digest) */}
      <SectionCard title="Respaldo y exportación" desc="Tus datos son tuyos. Descárgalos cuando quieras."
        actions={<Database size={16} className="text-subtle" />}>
        <div className="rounded-xl bg-surface-2 p-4">
          {backup?.latest ? (
            <p className="text-sm text-fg">
              Último respaldo: <span className="font-medium">{fmtDate(backup.latest.created_at)}</span>{' '}
              <Badge tone={backup.latest.status === 'verified' ? 'success' : 'danger'}>{backup.latest.status === 'verified' ? '✓ verificado' : 'falló'}</Badge>
              <span className="ml-2 text-xs text-muted">{(backup.latest.size_bytes / 1024).toFixed(0)} KB · {backup.latest.total_rows.toLocaleString('es-PE')} filas</span>
            </p>
          ) : (
            <p className="text-sm text-muted">{backup?.configured ? 'Aún no se ha generado un respaldo.' : 'Los respaldos automáticos se activan al configurar el servidor (BACKUP_DIR).'}</p>
          )}
        </div>
        <p className="mt-4 mb-2 text-sm font-medium text-fg">Exportar mis datos</p>
        <div className="flex flex-wrap gap-2">
          {['sales', 'products', 'contacts', 'cash_movements'].map((t) => (
            <Button key={t} variant="secondary" size="sm" onClick={() => downloadCsv(t)}>
              <Download size={14} /> {({ sales: 'Ventas', products: 'Productos', contacts: 'Contactos', cash_movements: 'Movimientos' } as Record<string, string>)[t]}
            </Button>
          ))}
        </div>
      </SectionCard>
    </div>
  );
}

// Editable payment methods + commissions. The register resolves each sale's fee
// from this list (settings key `sales_payment_methods`), so a shop can set the
// exact card processor rate or add its own providers. Default ids stay fixed so
// historical sales keep mapping; new methods get a slugified id. The fee stays as
// typed until saving: parsing each keystroke turned "3.05" into 35.
interface MethodRow { id: string; label: string; fee: string; isDefault: boolean }
const DEFAULT_METHOD_IDS = ['cash', 'yape', 'plin', 'card'];
const toRow = (m: { id: string; label: string; fee_pct: number }): MethodRow =>
  ({ id: m.id, label: m.label, fee: String(m.fee_pct), isDefault: DEFAULT_METHOD_IDS.includes(m.id) });

function MethodsEditor({ toast }: { toast: (msg: string, tone?: 'success' | 'info' | 'error') => void }) {
  const [rows, setRows] = useState<MethodRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    api<{ id: string; label: string; fee_pct: number }[]>('/api/sales/payment-methods')
      .then((ms) => setRows(ms.map(toRow)))
      .catch(() => {});
  }, []);

  const update = (i: number, patch: Partial<MethodRow>) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const remove = (i: number) => { setRows((prev) => prev.filter((_, idx) => idx !== i)); setDirty(true); };
  const add = () => { setRows((prev) => [...prev, { id: '', label: '', fee: '0', isDefault: false }]); setDirty(true); };

  const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'metodo';

  async function save() {
    if (saving) return;
    // Validate + assign stable ids. Empty labels are rejected; new ids are slugified and deduped.
    const seen = new Set<string>();
    const out: { id: string; label: string; fee_pct: number }[] = [];
    for (const r of rows) {
      const label = r.label.trim();
      if (!label) { toast('Cada método necesita un nombre', 'error'); return; }
      let id = r.isDefault ? r.id : (r.id || slug(label));
      let base = id, n = 2;
      while (seen.has(id)) id = `${base}_${n++}`;
      seen.add(id);
      const fee = Number(r.fee.replace(',', '.'));
      if (!(fee >= 0 && fee <= 100)) { toast(`Revisa la comisión de ${label}: debe ser un número entre 0 y 100`, 'error'); return; }
      out.push({ id, label, fee_pct: fee });
    }
    if (out.length === 0) { toast('Agrega al menos un método', 'error'); return; }
    setSaving(true);
    try {
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({ sales_payment_methods: JSON.stringify(out) }) });
      setRows(out.map(toRow));
      setDirty(false);
      toast('Métodos guardados', 'success');
    } catch { toast('No se pudo guardar', 'error'); } finally { setSaving(false); }
  }

  return (
    <SectionCard title="Métodos de pago y comisiones" desc="Ajusta la comisión de cada método. La caja calcula el neto exacto con estos porcentajes."
      actions={<CreditCard size={16} className="text-subtle" />}>
      <div className="space-y-2">
        <div className="flex items-center gap-2 px-1 text-xs font-medium text-subtle">
          <span className="flex-1">Método</span>
          <span className="w-28 text-right">Comisión %</span>
          <span className="w-8" />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={r.label} onChange={(e) => update(i, { label: e.target.value })} placeholder="Ej. Tarjeta Visa" className="flex-1" />
            <div className="relative w-28">
              <Input aria-label={`Comisión de ${r.label || 'método nuevo'}`} value={r.fee} inputMode="decimal" onChange={(e) => update(i, { fee: e.target.value.replace(/[^\d.,]/g, '') })} className="pr-7 text-right" />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-subtle">%</span>
            </div>
            <button onClick={() => remove(i)} title="Quitar" className="grid h-9 w-8 shrink-0 place-items-center rounded-lg text-subtle transition hover:text-danger">
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={add}><Plus size={15} /> Agregar método</Button>
        <Button size="sm" onClick={save} disabled={!dirty || saving}><Check size={15} /> {saving ? 'Guardando…' : 'Guardar'}</Button>
      </div>
    </SectionCard>
  );
}
