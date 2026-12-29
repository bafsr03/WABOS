'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Wallet, Clock, ShieldCheck, MessageCircle, Plus, ClipboardList, Coins, Receipt, Store, TrendingUp } from 'lucide-react';
import Shell from '@/components/Shell';
import { api, getStatus, getToken } from '@/lib/api';
import { connectWs, throttled } from '@/lib/ws';
import type { Analytics, CashPosition, DaySummary } from '@/lib/types';
import { StatCard, PageBody, Card, SectionCard, Badge, Avatar, EmptyState, Button } from '@/components/ui/primitives';
import { Sparkline, MiniBars } from '@/components/ui/Sparkline';
import GettingStarted from '@/components/onboarding/GettingStarted';
import LoginForm from '@/components/auth/LoginForm';

interface Charge { id: number; amount: number; currency: string; concept: string; status: string; paid_at: number | null; created_at: number; contact_name: string; contact_phone: string }
interface Conversation { id: number; name: string; unread_count: number; last_message: string | null; last_message_at: number }

const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
// The server sends 'YYYY-MM-DD' already bucketed in the business timezone.
// new Date('2026-08-18') would parse it as UTC and name the wrong weekday in
// Lima, so build the date from its parts instead.
const weekday = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return DAYS[new Date(y, m - 1, d).getDay()];
};
const money = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS: Record<string, { label: string; tone: any }> = {
  paid: { label: 'Pagado', tone: 'success' }, review: { label: 'En revisión', tone: 'warn' },
  pending: { label: 'Pendiente', tone: 'neutral' }, rejected: { label: 'Rechazado', tone: 'danger' },
  expired: { label: 'Vencido', tone: 'danger' }, cancelled: { label: 'Cancelado', tone: 'neutral' },
};

export default function Home() {
  const [charges, setCharges] = useState<Charge[]>([]);
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [today, setToday] = useState<DaySummary | null>(null);
  const [cash, setCash] = useState<CashPosition | null>(null);
  const [week, setWeek] = useState<Analytics | null>(null);
  const [reviewCount, setReviewCount] = useState(0);
  const [businessName, setBusinessName] = useState('');
  const [waConnected, setWaConnected] = useState(false);
  const [newOrders, setNewOrders] = useState(0);
  const [linked, setLinked] = useState(false);
  const [signal, setSignal] = useState(0);
  // Auth gate: render the login form at / (root) when there's no token, so the PWA
  // is installable at the root path (see LoginForm). null = still checking (client).
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { setAuthed(Boolean(getToken())); }, []);

  const load = useCallback(() => {
    getStatus().then((s) => { setNewOrders(s.newOrders); setLinked(Boolean(s.accountPhone)); }).catch(() => {});
    api<Charge[]>('/api/charges').then(setCharges).catch(() => {});
    api<Conversation[]>('/api/conversations').then(setConvos).catch(() => {});
    api<any[]>('/api/receipts?outcome=review').then((r) => setReviewCount(r.length)).catch(() => {});
    api<Record<string, string>>('/api/settings').then((s) => setBusinessName(s.business_name || '')).catch(() => {});
    // Money comes from the register, which already unifies POS and WhatsApp
    // revenue and buckets days in the business timezone. Reading charges here
    // would both double-count (a paid charge becomes a sale) and use the
    // device's idea of midnight.
    api<DaySummary>('/api/sales/day-summary').then(setToday).catch(() => {});
    api<CashPosition>('/api/cash/position').then(setCash).catch(() => {});
    api<Analytics>('/api/analytics?range=7').then(setWeek).catch(() => {});
  }, []);

  useEffect(() => {
    if (!authed) return; // don't fetch (and trigger a 401 redirect loop) when logged out
    load();
    const reload = throttled(() => {
      load();
      setSignal((s) => s + 1); // nudge the checklist to re-check its steps
    }, 5000);
    const disconnect = connectWs((e) => {
      if (e.type === 'wa.status') setWaConnected(e.status === 'connected');
      if (['charge.updated', 'receipt.review_needed', 'conversation.updated', 'payment.notification', 'register.updated', 'order.updated'].includes(e.type)) reload.call();
    });
    return () => { reload.cancel(); disconnect(); };
  }, [load, authed]);

  const pending = useMemo(() => charges.filter((c) => c.status === 'pending').length, [charges]);
  const unread = useMemo(() => convos.reduce((s, c) => s + (c.unread_count || 0), 0), [convos]);
  const revenueByDay = week?.revenueByDay ?? [];
  const daily = revenueByDay.map((d) => d.amount);

  const recentCharges = useMemo(() => [...charges].sort((a, b) => b.created_at - a.created_at).slice(0, 6), [charges]);
  const topUnread = useMemo(() => convos.filter((c) => c.unread_count > 0).slice(0, 5), [convos]);
  const hasSales = daily.some((v) => v > 0);

  if (authed === null) return null; // brief: resolving auth on the client
  if (!authed) return <LoginForm />; // logged out → login lives at / (root) for the PWA

  return (
    <Shell>
      <PageBody className="max-w-6xl space-y-6 p-6 lg:p-8">
        <div className="fade-up">
          <p className="text-sm text-muted">Buen día{businessName ? ',' : ''} <span className="font-medium text-fg">{businessName || 'bienvenido'}</span> 👋</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-gradient">Tu negocio hoy</h1>
        </div>

        <GettingStarted waConnected={waConnected} signal={signal} />

        {/* Attention — what's waiting on a person. */}
        <div className={`grid grid-cols-1 gap-4 ${linked ? 'sm:grid-cols-3' : ''}`}>
          <Link href="/pedidos"><StatCard label="Pedidos nuevos" value={newOrders} sub={newOrders ? 'esperando que los aceptes' : 'sin pedidos por aceptar'}
            accent={newOrders ? 'danger' : 'brand'} icon={<ClipboardList size={18} />} /></Link>
          {linked && (
            <>
              <Link href="/payments"><StatCard label="Por revisar" value={reviewCount} sub={reviewCount ? 'comprobantes en cola' : 'sin pendientes'}
                accent={reviewCount ? 'danger' : 'brand'} icon={<ShieldCheck size={18} />} /></Link>
              <Link href="/inbox"><StatCard label="Sin leer" value={unread} sub={`${convos.length} conversaciones`}
                accent="accent" icon={<MessageCircle size={18} />} /></Link>
            </>
          )}
        </div>

        {/* Money — the same numbers Punto de venta, Caja and Analítica show. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Ventas hoy" value={money(today?.gross ?? 0)}
            sub={today?.count ? `${today.count} venta${today.count === 1 ? '' : 's'} · ${today.uncostedCount ? `neto ${money(today.net)}` : `ganancia ${money(today.margin)}`}` : 'sin ventas todavía'}
            icon={<Wallet size={18} />} chart={hasSales ? <Sparkline data={daily} className="h-full w-full" /> : undefined} />
          <StatCard label="Efectivo en caja" value={money(cash?.net ?? 0)}
            sub={cash?.status === 'closed' ? 'caja cerrada' : cash?.status === 'open' ? `inicio ${money(cash.opening)}` : 'caja sin abrir'}
            icon={<Coins size={18} />} />
          <StatCard label="Ganancia neta · 7 días" value={money(week?.netProfit ?? 0)}
            sub={week ? `ventas ${money(week.revenue)} · costo ${money(week.cogs)}` : '—'}
            accent={(week?.netProfit ?? 0) < 0 ? 'danger' : 'brand'} icon={<TrendingUp size={18} />} />
          <StatCard label="Cobros pendientes" value={pending} sub={pending ? 'esperando pago' : 'todo al día'}
            accent={pending ? 'warn' : 'brand'} icon={<Clock size={18} />} />
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Sales chart */}
          <SectionCard title="Ingresos por día" desc="Ventas de tienda y WhatsApp, últimos 7 días" className="lg:col-span-2">
            {hasSales ? (
              <>
                <MiniBars data={daily} className="h-40 w-full" />
                <div className="mt-2 flex justify-between text-[10px] text-subtle">
                  {revenueByDay.map((d) => <span key={d.day} className="flex-1 text-center">{weekday(d.day)}</span>)}
                </div>
              </>
            ) : (
              <EmptyState icon={<Wallet size={26} />} title="Aún no hay ingresos" desc="Cuando registres una venta o confirmes un cobro aparecerá aquí." />
            )}
          </SectionCard>

          {/* Quick actions */}
          <Card className="flex flex-col gap-2.5 p-5">
            <h3 className="mb-1 text-base font-semibold text-fg">Acciones rápidas</h3>
            <Link href="/sales"><Button className="w-full justify-start"><Receipt size={15} /> Registrar una venta</Button></Link>
            <Link href="/pedidos"><Button variant="secondary" className="w-full justify-start"><ClipboardList size={15} /> Ver pedidos</Button></Link>
            <Link href="/catalog"><Button variant="secondary" className="w-full justify-start"><Plus size={15} /> Agregar productos</Button></Link>
            <Link href="/carta"><Button variant="ghost" className="w-full justify-start"><Store size={15} /> Compartir mi carta</Button></Link>
          </Card>
        </div>

        {/* Charges and chats only exist once a WhatsApp is linked, or a charge was made by hand. */}
        {(linked || charges.length > 0) && <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Recent charges */}
          <SectionCard title="Cobros recientes" className="lg:col-span-2"
            actions={<Link href="/payments" className="text-xs font-medium text-brand hover:underline">Ver todos</Link>}>
            {recentCharges.length === 0 ? (
              <EmptyState icon={<Wallet size={24} />} title="Sin cobros todavía" />
            ) : (
              <div className="-mx-1 divide-y divide-border">
                {recentCharges.map((c) => {
                  const s = STATUS[c.status] ?? { label: c.status, tone: 'neutral' };
                  return (
                    <div key={c.id} className="flex items-center gap-3 px-1 py-2.5">
                      <Avatar name={c.contact_name || c.contact_phone} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-fg">{c.contact_name || c.contact_phone}</div>
                        {c.concept && <div className="truncate text-xs text-subtle">{c.concept}</div>}
                      </div>
                      <div className="text-right">
                        <div className="tabular text-sm font-semibold text-fg">{money(c.amount)}</div>
                        <Badge tone={s.tone} className="mt-0.5">{s.label}</Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* Unread conversations */}
          <SectionCard title="Sin leer"
            actions={<Link href="/inbox" className="text-xs font-medium text-brand hover:underline">Ver chats</Link>}>
            {topUnread.length === 0 ? (
              <EmptyState icon={<MessageCircle size={22} />} title="Todo leído" />
            ) : (
              <div className="space-y-1">
                {topUnread.map((c) => (
                  <Link key={c.id} href="/inbox" className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-surface-2">
                    <Avatar name={c.name} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-fg">{c.name}</div>
                      <div className="truncate text-xs text-subtle">{c.last_message ?? ''}</div>
                    </div>
                    <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">{c.unread_count}</span>
                  </Link>
                ))}
              </div>
            )}
          </SectionCard>
        </div>}
      </PageBody>
    </Shell>
  );
}
