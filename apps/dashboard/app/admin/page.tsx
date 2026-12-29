'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PLAN_PRICE, yearPrice } from '@/lib/plans';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';

// Owner-only ops console. The backend (/api/admin/overview) enforces access by
// email allow-list — this page just renders it and shows a friendly wall on 403.
// It's intentionally NOT in the customer nav; reach it directly at /admin.

interface BizRow {
  id: number; name: string; plan_tier: string; created_at: number;
  wa_phone: string | null; owner_email: string | null; utm_source: string | null; utm_content: string | null;
  contacts: number; products: number; sales: number; revenue: number;
  ai_messages_month: number; ai_cost_month_usd: number; last_activity: number | null;
  carta_url: string | null; carta_slug: string | null; carta_blocked: boolean | null; orders: number;
}
interface Overview {
  generatedAt: number;
  users: { total: number; new7d: number; new30d: number };
  businesses: { total: number; waConnected: number; byTier: Record<string, number> };
  activity: { messagesTotal: number; messages24h: number; messages7d: number; aiMessages30d: number };
  funnel: {
    signups: number; signups7d: number; signups30d: number;
    cartas: number; ordered: number; connected: number; everReplied: number; activeWeek: number; paying: number;
  };
  bySource: Record<string, number>;
  commerce: { contacts: number; products: number; sales: number; revenue: number; revenue30d: number };
  ai: {
    model: string; priceInputPerM: number; priceOutputPerM: number;
    messagesMonth: number; tokensInMonth: number; tokensOutMonth: number;
    tokensInAll: number; tokensOutAll: number;
    cacheReadMonth: number; cacheWriteMonth: number;
    estCostMonthUsd: number; estCostAllUsd: number; costPerReplyMonthUsd: number | null;
    businessesAtCap: number;
  };
  subscriptions: { paying: number; byStatus: Record<string, number> };
  list: BizRow[];
}

const pen = (n: number) => new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' }).format(n || 0);
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: (n || 0) < 10 ? 4 : 2 }).format(n || 0);
const int = (n: number) => new Intl.NumberFormat('es-PE').format(n || 0);
// Conversion between two funnel steps. An empty previous step is '—', not 0%,
// because "nobody got here yet" and "everybody dropped" are different problems.
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '—');
// Compact token counts: 12.3k, 4.5M
const compact = (n: number) => new Intl.NumberFormat('es-PE', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);
const day = (s: number) => new Date(s * 1000).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' });
const ago = (s: number | null) => {
  if (!s) return '—';
  const d = Math.floor((Date.now() / 1000 - s) / 86400);
  if (d <= 0) return 'hoy';
  if (d === 1) return 'ayer';
  if (d < 30) return `hace ${d}d`;
  return day(s);
};

const TIER_ORDER = ['free', 'basico', 'avanzado', 'pro', 'enterprise'];
const TIER_STYLE: Record<string, string> = {
  free: 'bg-surface-3 text-muted',
  basico: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  avanzado: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
  pro: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  enterprise: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2 p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-subtle">{label}</div>
      <div className="mt-1 text-2xl font-bold text-fg">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

function Tier({ t }: { t: string }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${TIER_STYLE[t] ?? 'bg-surface-3 text-muted'}`}>{t}</span>;
}

export default function AdminPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    api<Overview>('/api/admin/overview')
      .then((d) => { setData(d); setError(''); })
      .catch((e) => setError(e?.message ?? 'Error'))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  if (loading) return <Frame><p className="text-muted">Cargando…</p></Frame>;
  if (error) return (
    <Frame>
      <div className="rounded-2xl border border-border bg-surface-2 p-8 text-center">
        <div className="text-lg font-semibold text-fg">Acceso restringido</div>
        <p className="mt-2 text-sm text-muted">{error === 'Acceso restringido'
          ? 'Tu cuenta no está en la lista de administradores.'
          : error}</p>
      </div>
    </Frame>
  );
  if (!data) return null;

  return (
    <Frame>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Stat label="Usuarios" value={int(data.users.total)} sub={`+${int(data.users.new7d)} en 7d · +${int(data.users.new30d)} en 30d`} />
        <Stat label="Negocios" value={int(data.businesses.total)} sub={`${int(data.businesses.waConnected)} con WhatsApp`} />
        <Stat label="Pagando" value={int(data.subscriptions.paying)} sub={`${int(data.businesses.byTier['enterprise'] ?? 0)} enterprise (gratis)`} />
        <Stat label="Ventas de clientes" value={pen(data.commerce.revenue)} sub={`${pen(data.commerce.revenue30d)} en 30d · ${int(data.commerce.sales)} ventas`} />
        <Stat label="Mensajes 24h" value={int(data.activity.messages24h)} sub={`${int(data.activity.messages7d)} en 7d`} />
        <Stat label="Mensajes (total)" value={int(data.activity.messagesTotal)} />
        <Stat label="Respuestas IA 30d" value={int(data.activity.aiMessages30d)} />
        <Stat label="Contactos / Productos" value={`${int(data.commerce.contacts)} / ${int(data.commerce.products)}`} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-subtle">Planes:</span>
        {TIER_ORDER.filter((t) => data.businesses.byTier[t]).map((t) => (
          <span key={t} className="flex items-center gap-1.5"><Tier t={t} /><span className="text-sm text-muted">{int(data.businesses.byTier[t])}</span></span>
        ))}
      </div>

      {/* ── Embudo de adquisición ──
          The one screen that answers "is this business working yet?". Read it
          left to right: every step is the same denominator (businesses), so the
          biggest drop between two tiles is the thing to go fix. ── */}
      <div className="mt-8">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-fg">Embudo</h2>
          <span className="text-xs text-subtle">activos 7d = estrella polar</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label="Registros" value={int(data.funnel.signups)} sub={`+${int(data.funnel.signups7d)} en 7d · +${int(data.funnel.signups30d)} en 30d`} />
          <Stat label="Carta publicada" value={int(data.funnel.cartas)} sub={pct(data.funnel.cartas, data.funnel.signups) + ' de los registros'} />
          <Stat label="Ya recibieron un pedido" value={int(data.funnel.ordered)} sub={pct(data.funnel.ordered, data.funnel.cartas) + ' de las cartas'} />
          <Stat label="Activos 7d ★" value={int(data.funnel.activeWeek)} sub={pct(data.funnel.activeWeek, data.funnel.signups) + ' de los registros'} />
          <Stat label="Pagando" value={int(data.funnel.paying)} sub={pct(data.funnel.paying, data.funnel.activeWeek) + ' de los activos'} />
          <Stat label="WhatsApp conectado" value={int(data.funnel.connected)} sub={pct(data.funnel.connected, data.funnel.signups) + ' de los registros · opcional'} />
          <Stat label="La IA ya respondió" value={int(data.funnel.everReplied)} sub={pct(data.funnel.everReplied, data.funnel.connected) + ' de los conectados'} />
        </div>
        <p className="mt-2 text-xs text-subtle">
          &quot;Activos 7d&quot;: negocios que registraron una venta, o cuya IA le respondió a un cliente <b>real</b>, en los últimos 7 días.
          Mira primero el salto registro → carta publicada; arréglalo antes de gastar en tráfico.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-wide text-subtle">Origen:</span>
          {Object.entries(data.bySource).sort((a, b) => b[1] - a[1]).map(([src, n]) => (
            <span key={src} className="rounded-full bg-surface-3 px-2.5 py-1 text-xs text-muted">
              {src} <b className="text-fg">{int(n)}</b>
            </span>
          ))}
        </div>
      </div>

      {/* ── Gasto de IA (Claude) ── */}
      <div className="mt-8">
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-fg">Gasto de IA (Claude)</h2>
          <span className="text-xs text-subtle">modelo: {data.ai.model}</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Stat label="Costo (mes)" value={usd(data.ai.estCostMonthUsd)} sub={`${int(data.ai.messagesMonth)} respuestas IA`} />
          <Stat label="Costo por respuesta (mes)" value={data.ai.costPerReplyMonthUsd == null ? '—' : usd(data.ai.costPerReplyMonthUsd)} sub={`total histórico ${usd(data.ai.estCostAllUsd)}`} />
          <Stat label="Tokens este mes" value={`${compact(data.ai.tokensInMonth)} → ${compact(data.ai.tokensOutMonth)}`} sub={`sin caché → salida · caché leída ${compact(data.ai.cacheReadMonth)}`} />
          <Stat label="Negocios en tope IA" value={int(data.ai.businessesAtCap)} sub="alcanzaron su límite mensual" />
        </div>
        <p className="mt-2 text-xs text-subtle">
          Costo medido por llamada con el modelo real y la caché (precios en <code className="rounded bg-surface-3 px-1">ai/pricing.ts</code>).
          Solo los registros anteriores a la migración 0024 se estiman con ${data.ai.priceInputPerM}/M entrada · ${data.ai.priceOutputPerM}/M salida.
        </p>
      </div>

      <ActivatePlan list={data.list} onDone={load} />

      <h2 className="mt-8 mb-2 text-sm font-semibold uppercase tracking-wide text-fg">Negocios</h2>
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full min-w-[1240px] text-sm">
          <thead className="bg-surface-2 text-left text-xs uppercase tracking-wide text-subtle">
            <tr>
              <th className="px-3 py-2.5">Negocio</th><th className="px-3 py-2.5">Dueño</th>
              <th className="px-3 py-2.5">Plan</th><th className="px-3 py-2.5">Alta</th>
              <th className="px-3 py-2.5">Origen</th>
              <th className="px-3 py-2.5">Actividad</th>
              <th className="px-3 py-2.5 text-right">Contactos</th><th className="px-3 py-2.5 text-right">Productos</th>
              <th className="px-3 py-2.5 text-right">Ventas</th><th className="px-3 py-2.5 text-right">Ingresos</th>
              <th className="px-3 py-2.5 text-right">IA (mes)</th><th className="px-3 py-2.5 text-right">Costo IA</th>
              <th className="px-3 py-2.5 text-center">WA</th><th className="px-3 py-2.5 text-right">Pedidos</th><th className="px-3 py-2.5">Carta</th>
            </tr>
          </thead>
          <tbody>
            {data.list.map((b) => (
              <tr key={b.id} className="border-t border-border">
                <td className="px-3 py-2.5 font-medium text-fg">{b.name || <span className="text-subtle">sin nombre</span>}</td>
                <td className="px-3 py-2.5 text-muted">{b.owner_email ?? '—'}</td>
                <td className="px-3 py-2.5"><Tier t={b.plan_tier} /></td>
                <td className="px-3 py-2.5 text-muted">{day(b.created_at)}</td>
                <td className="px-3 py-2.5 text-muted">{b.utm_source ?? <span className="text-subtle">directo</span>}{b.utm_content && <span className="block text-xs text-subtle">{b.utm_content}</span>}</td>
                <td className="px-3 py-2.5 text-muted">{ago(b.last_activity)}</td>
                <td className="px-3 py-2.5 text-right text-muted">{int(b.contacts)}</td>
                <td className="px-3 py-2.5 text-right text-muted">{int(b.products)}</td>
                <td className="px-3 py-2.5 text-right text-muted">{int(b.sales)}</td>
                <td className="px-3 py-2.5 text-right font-medium text-fg">{pen(b.revenue)}</td>
                <td className="px-3 py-2.5 text-right text-muted">{int(b.ai_messages_month)}</td>
                <td className="px-3 py-2.5 text-right text-muted">{usd(b.ai_cost_month_usd)}</td>
                <td className="px-3 py-2.5 text-center">{b.wa_phone ? '✅' : '—'}</td>
                <td className="px-3 py-2.5 text-right text-muted">{int(b.orders)}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{b.carta_slug ? <CartaCell row={b} onDone={load} /> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-subtle">Actualizado {new Date(data.generatedAt * 1000).toLocaleString('es-PE')} · <button onClick={load} className="underline">refrescar</button></p>
    </Frame>
  );
}

/** The page is on our domain: a fake shop or something illegal has to come down at once. */
function CartaCell({ row, onDone }: { row: BizRow; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  async function toggle() {
    const blocked = !row.carta_blocked;
    if (!(await confirm(blocked
      ? { title: `Retirar la carta de ${row.name || row.carta_slug}`, message: 'Deja de verse en internet y no recibe pedidos. El dueño ve un aviso. Puedes devolverla después.', confirmLabel: 'Retirar', danger: true }
      : { title: `Devolver la carta de ${row.name || row.carta_slug}`, message: 'Vuelve a verse en internet.', confirmLabel: 'Devolver' }))) return;
    setBusy(true);
    try { await api('/api/admin/carta', { method: 'POST', body: JSON.stringify({ businessId: row.id, blocked }) }); onDone(); }
    catch (err: any) { toast(err?.message ?? 'No se pudo guardar', 'error'); } finally { setBusy(false); }
  }
  return (
    <>
      <a href={row.carta_url ?? undefined} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{row.carta_slug}</a>
      <button disabled={busy} onClick={toggle} className="ml-2 text-xs text-muted underline">{row.carta_blocked ? 'Devolver' : 'Retirar'}</button>
    </>
  );
}

/** For a plan paid by Yape or transfer. It ends by itself; the owner gets an email 3 days before. */
function ActivatePlan({ list, onDone }: { list: BizRow[]; onDone: () => void }) {
  const [f, setF] = useState({ businessId: '', tier: 'basico', months: '1', amount: String(PLAN_PRICE.basico), operationNumber: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const field = 'mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg';
  const set = (patch: Partial<typeof f>) => setF((old) => {
    const next = { ...old, ...patch };
    if (patch.tier || patch.months) next.amount = String(next.months === '12' ? yearPrice(PLAN_PRICE[next.tier]) : PLAN_PRICE[next.tier] * (Number(next.months) || 1));
    return next;
  });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const res = await api<{ periodEnd: number }>('/api/admin/plan', { method: 'POST', body: JSON.stringify({
        businessId: Number(f.businessId), tier: f.tier, months: Number(f.months), amount: Number(f.amount), operationNumber: f.operationNumber,
      }) });
      setMsg({ ok: true, text: `Plan activado hasta el ${day(res.periodEnd)}.` });
      setF((old) => ({ ...old, businessId: '', operationNumber: '' }));
      onDone();
    } catch (err: any) { setMsg({ ok: false, text: err?.message ?? 'No se pudo activar' }); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="mt-8 rounded-2xl border border-border bg-surface-2 p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-fg">Activar plan pagado por Yape o transferencia</h2>
      <p className="mt-1 text-xs text-muted">Primero confirma que el dinero llegó a tu cuenta. Una captura no es prueba.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="text-xs text-muted lg:col-span-2">Negocio
          <select required value={f.businessId} onChange={(e) => set({ businessId: e.target.value })} className={field}>
            <option value="">Elige…</option>
            {list.map((b) => <option key={b.id} value={b.id}>{b.name || 'sin nombre'} · {b.owner_email ?? b.id} · {b.plan_tier}</option>)}
          </select>
        </label>
        <label className="text-xs text-muted">Plan
          <select value={f.tier} onChange={(e) => set({ tier: e.target.value })} className={field}>
            <option value="basico">Básico</option><option value="avanzado">Avanzado</option><option value="pro">Pro</option>
          </select>
        </label>
        <label className="text-xs text-muted">Meses
          <input required type="number" min={1} max={12} value={f.months} onChange={(e) => set({ months: e.target.value })} className={field} />
        </label>
        <label className="text-xs text-muted">Monto (S/)
          <input required type="number" min={1} step="0.01" value={f.amount} onChange={(e) => set({ amount: e.target.value })} className={field} />
        </label>
        <label className="text-xs text-muted">N.º de operación
          <input required minLength={4} maxLength={40} value={f.operationNumber} onChange={(e) => set({ operationNumber: e.target.value })} className={field} />
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button disabled={busy} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{busy ? 'Activando…' : 'Activar plan'}</button>
        {msg && <span role="status" className={`text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</span>}
      </div>
    </form>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-screen max-w-6xl px-4 py-8">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-fg">WABOS · Panel de administración</h1>
          <p className="text-sm text-muted">Vista global de la plataforma (solo dueño)</p>
        </div>
        <a href="/" className="rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-sm text-muted hover:text-fg">← App</a>
      </header>
      {children}
    </div>
  );
}
