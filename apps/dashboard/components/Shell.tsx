'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutGroup, motion } from 'framer-motion';
import {
  LayoutDashboard, MessageCircle, Users, ShoppingBag, Wallet, Megaphone,
  Smartphone, Settings, LogOut, MoreHorizontal, X, Sparkles, Bot, BookOpen, BarChart3,
  Receipt, Coins, Store, ClipboardList, type LucideIcon,
} from 'lucide-react';
import { api, clearToken, getToken, getStatus, getFlag, setFlag, getPref, setPref } from '@/lib/api';
import { connectWs, throttled } from '@/lib/ws';
import { cn } from '@/lib/cn';
import { StatusDot } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import BusinessSwitcher from '@/components/BusinessSwitcher';
import MobileMenuSheet from '@/components/MobileMenuSheet';
import InstallPrompt from '@/components/InstallPrompt';
import Tour from '@/components/onboarding/Tour';
import { TOUR_STEPS } from '@/components/onboarding/steps';
import { ThemeToggle } from '@/components/ThemeToggle';
import { unsubscribeFromPush } from '@/lib/push';
import { unregisterNativePush } from '@/lib/native';

interface NavItem { href: string; label: string; icon: LucideIcon }
const NAV: { group: string; items: NavItem[] }[] = [
  { group: '', items: [
    { href: '/', label: 'Inicio', icon: LayoutDashboard },
    { href: '/pedidos', label: 'Pedidos', icon: ClipboardList },
  ] },
  { group: 'Vender', items: [
    { href: '/sales', label: 'Vender', icon: Receipt },
    { href: '/cashflow', label: 'Caja', icon: Coins },
    { href: '/catalog', label: 'Productos', icon: ShoppingBag },
    { href: '/carta', label: 'Carta digital', icon: Store },
    { href: '/payments', label: 'Cobros', icon: Wallet },
  ] },
  { group: 'Clientes', items: [
    { href: '/inbox', label: 'Chats', icon: MessageCircle },
    { href: '/contacts', label: 'Contactos', icon: Users },
    { href: '/broadcasts', label: 'Campañas', icon: Megaphone },
  ] },
  { group: 'Asistente IA', items: [
    { href: '/agents', label: 'Agentes IA', icon: Bot },
    { href: '/knowledge', label: 'Conocimiento', icon: BookOpen },
    { href: '/voice', label: 'ADN de voz', icon: Sparkles },
  ] },
  { group: 'Negocio', items: [
    { href: '/analytics', label: 'Analítica', icon: BarChart3 },
    { href: '/connect', label: 'WhatsApp', icon: Smartphone },
    { href: '/settings', label: 'Ajustes', icon: Settings },
  ] },
];
const ALL = NAV.flatMap((g) => g.items);
// The phone's bar: what a shop opens every day. Chats joins only once a WhatsApp
// is linked — before that it would be an empty screen in the best seat.
const TABS = ['/', '/pedidos', '/sales', '/cashflow'];
const LINKED_TABS = [...TABS, '/inbox'];
const WA_LABEL: Record<string, string> = { connected: 'Conectado', qr: 'Escanea QR', connecting: 'Conectando…', disconnected: 'Desconectado' };
// data-tour anchors — shared by the desktop sidebar link and the mobile tab for
// each destination, so the first-run tour highlights whichever is on screen.
const TOUR_ANCHOR: Record<string, string> = { '/pedidos': 'orders', '/sales': 'sales', '/cashflow': 'cashflow' };

/**
 * `fill` — for pages that lay themselves out to the full height instead of
 * scrolling (the inbox thread, with its pinned composer). They keep the bottom
 * bar clear themselves, on the element that actually ends at the screen bottom,
 * so they must not also inherit <main>'s clearance — counting it twice is what
 * pushed the whole page up and made the bar look higher there than elsewhere.
 */
export default function Shell({ children, fill = false }: { children: React.ReactNode; fill?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [waStatus, setWaStatus] = useState('...');
  const [sheet, setSheet] = useState(false);
  const [overCap, setOverCap] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  // Remembered on the device so the Chats tab doesn't pop in on every page.
  const [linked, setLinked] = useState(false);
  const [newOrders, setNewOrders] = useState(0);
  const toast = useToast();

  const knowLinked = (on: boolean) => { setLinked(on); setPref('wa_linked', on ? '1' : ''); };
  const loadStatus = () => getStatus().then((s) => {
    setOverCap(s.usage.aiMessagesLimit != null && s.usage.aiMessages >= s.usage.aiMessagesLimit);
    setNewOrders(s.newOrders);
    knowLinked(Boolean(s.accountPhone));
  }).catch(() => {});

  useEffect(() => {
    if (!getToken()) { router.replace('/login'); return; }
    setLinked(getPref('wa_linked') === '1');
    setReady(true);
    loadStatus();
    const count = throttled(() => { api<{ count: number }>('/api/orders/new-count').then((r) => setNewOrders(r.count)).catch(() => {}); }, 1000);
    const off = connectWs((event) => {
      if (event.type === 'wa.status') { setWaStatus(event.status); if (event.status === 'connected') knowLinked(true); }
      if (event.type === 'ai.quota_exceeded') setOverCap(true);
      if (event.type === 'order.updated') {
        count.call();
        if (event.arrived && window.location.pathname !== '/pedidos') toast(`Nuevo pedido de ${event.order.name}`, 'success');
      }
    });
    // The socket sleeps with the phone: catch up when the app is opened again.
    const seen = () => { if (document.visibilityState === 'visible') count.call(); };
    document.addEventListener('visibilitychange', seen);
    return () => { off(); count.cancel(); document.removeEventListener('visibilitychange', seen); };
  }, [router, toast]);

  useEffect(() => { setSheet(false); }, [pathname]); // close on navigate

  // First-run product tour: open on ?tour=1 (replay), or once for a new owner who
  // hasn't completed it (localStorage gate first, then confirm against settings so
  // it doesn't re-nag on a second device).
  useEffect(() => {
    if (!ready) return;
    const replay = new URLSearchParams(window.location.search).get('tour') === '1';
    if (replay) { setTourOpen(true); return; }
    if (getFlag('onboarding_done')) return;
    // Never over the QR: the tour starts on the next page they open.
    if (pathname === '/connect') return;
    let cancelled = false;
    api<Record<string, string>>('/api/settings')
      .then((s) => { if (cancelled) return; if (s.onboarding_done === '1') setFlag('onboarding_done', true); else setTourOpen(true); })
      .catch(() => { if (!cancelled) setTourOpen(true); });
    return () => { cancelled = true; };
  }, [ready, pathname]);

  const endTour = () => { setFlag('onboarding_done', true); setTourOpen(false); };

  // Signing out also pauses the WhatsApp socket, but keeps the link + all data;
  // logging back in resumes with the same number (see login → /api/session/open).
  async function signOut() {
    await unsubscribeFromPush().catch(() => {});
    await unregisterNativePush().catch(() => {});
    await api('/api/session/close', { method: 'POST' }).catch(() => {});
    clearToken();
    router.replace('/login');
  }

  const active = useMemo(() =>
    ALL.filter((i) => (i.href === '/' ? pathname === '/' : pathname.startsWith(i.href)))
      .sort((a, b) => b.href.length - a.href.length)[0], [pathname]);

  if (!ready) return null;

  // Linking is optional: a shop that never did it isn't "disconnected".
  const wa = !linked && waStatus !== 'connected' ? { tone: 'neutral' as const, label: 'Sin conectar' } : {
    tone: waStatus === 'connected' ? 'success' as const : waStatus === 'qr' || waStatus === 'connecting' ? 'warn' as const : 'danger' as const,
    label: WA_LABEL[waStatus] ?? waStatus,
  };

  const sidebar = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col bg-surface/70">
      <div className="aurora pointer-events-none absolute inset-x-0 top-0 h-40" />
      <div className="flex items-center justify-between px-5 pb-2 pt-6">
        <Link href="/" onClick={onNavigate} className="flex items-center gap-2">
          <img src="/logo.png" alt="WABOS" width={32} height={32} className="h-8 w-8 rounded-lg object-cover" />
          <span className="font-display text-xl font-semibold tracking-tight text-fg">WAB<span className="text-brand">OS</span></span>
        </Link>
        {onNavigate && <button onClick={onNavigate} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 lg:hidden"><X size={18} /></button>}
      </div>
      <div className="space-y-2 px-5">
        <BusinessSwitcher />
        <Link href="/connect" onClick={onNavigate} className="flex items-center gap-2 rounded-lg border border-border bg-surface-2/60 px-3 py-2 text-xs transition hover:border-border-strong">
          <StatusDot tone={wa.tone} pulse={waStatus === 'connected'} />
          <span className="text-muted">WhatsApp</span>
          <span className="ml-auto font-medium text-fg">{wa.label}</span>
        </Link>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV.map((section) => (
          <div key={section.group}>
            {section.group && <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-subtle">{section.group}</div>}
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const isActive = active?.href === item.href;
                const Icon = item.icon;
                return (
                  <Link key={item.href} href={item.href} onClick={onNavigate} data-tour={TOUR_ANCHOR[item.href]}
                    className={cn('group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition',
                      isActive ? 'bg-surface-3 text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg')}>
                    {isActive && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brand" />}
                    <Icon size={17} className={cn('transition', isActive ? 'text-brand' : 'text-subtle group-hover:text-fg')} />
                    {item.label}
                    {item.href === '/pedidos' && newOrders > 0 && <OrderCount n={newOrders} className="ml-auto" />}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="space-y-2 border-t border-border p-3">
        <ThemeToggle compact />
        <button onClick={signOut}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted transition hover:bg-surface-2 hover:text-danger">
          <LogOut size={17} /> Cerrar sesión
        </button>
      </div>
    </div>
  );

  const tabs = (linked ? LINKED_TABS : TABS).map((href) => ALL.find((i) => i.href === href)!);
  // Everything not in the bar, in the sidebar's own groups, so the menu and the
  // desktop nav tell the same story.
  const overflow = NAV.map((g) => ({ group: g.group, items: g.items.filter((i) => !tabs.includes(i)) })).filter((g) => g.items.length > 0);
  const moreActive = Boolean(active) && !tabs.includes(active!);
  const navSpring = { type: 'spring', stiffness: 480, damping: 34, mass: 0.8 } as const;
  const tabCls = (on: boolean) =>
    cn('relative grid h-[var(--nav-tab)] min-w-0 flex-1 place-items-center rounded-full transition-colors', on ? 'text-brand' : 'text-muted hover:text-fg');
  // The sliding highlight is one layoutId mounted only on the active tab, so
  // framer glides it from the old tab to the new one.
  const tabInner = (Icon: LucideIcon, label: string, on: boolean, count = 0) => (
    <>
      {on && <motion.span layoutId="navHighlight" transition={navSpring} className="absolute inset-0 rounded-full bg-brand/12" />}
      <motion.span className="relative flex flex-col items-center gap-0.5" whileTap={{ scale: 0.9 }} transition={navSpring}>
        <Icon size={20} />
        <span className="text-[10.5px] font-medium leading-none">{label}</span>
        {count > 0 && <OrderCount n={count} className="absolute -top-1.5 left-1/2 ml-1" />}
      </motion.span>
    </>
  );

  return (
    // .app-viewport is `height: 100svh` — the visible viewport, chrome shown, so
    // this box can never run taller than the screen. `relative` makes it the
    // containing block for the floating bar, and `overflow-hidden` guarantees
    // the document itself never scrolls, which is what keeps the bar parked on
    // the bottom edge instead of drifting. See globals.css for the full why.
    <div data-shell className="app-viewport relative flex overflow-hidden bg-bg text-fg">
      {/* Static sidebar (desktop) */}
      <aside className="relative hidden w-60 shrink-0 border-r border-border lg:block">{sidebar()}</aside>

      {/* Content — no title bar (each page renders its own PageHeader).
          padding-top = env(safe-area-inset-top) so page content clears the iOS
          clock; it resolves to 0 on desktop, leaving that layout unchanged. */}
      <div className="flex min-w-0 flex-1 flex-col" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        {overCap && (
          <Link href="/settings?billing=cap" className="flex items-center gap-2 border-b border-danger/20 bg-danger/10 px-4 py-2 text-xs font-medium text-danger transition hover:bg-danger/16 sm:px-6">
            <span className="grid h-4 w-4 place-items-center rounded-full bg-danger/20">!</span>
            Alcanzaste el límite de mensajes de IA de tu plan — la IA dejó de responder. Actualiza para reactivarla.
          </Link>
        )}
        {/* Deliberately NOT a flex container: a scroller with display:flex drops
            its own padding-bottom from the scrollable area (measured: 2226px vs
            2362px on the same page), which would let the floating bar cover the
            last card. PageBody fills the height with min-h-full, which needs no
            flex parent, and this padding is what keeps "full" clear of the bar. */}
        <main className={cn('aurora min-h-0 flex-1 overflow-y-auto overscroll-contain', !fill && 'pb-[var(--nav-clearance)]')}>{children}</main>
        {/* SaveBar renders in here: a row of its own under the page. */}
        <div id="shell-dock" />
      </div>

      {/* Not on /connect: the QR is the one thing that screen is for. */}
      {pathname !== '/connect' && <InstallPrompt />}


      <Tour steps={TOUR_STEPS} open={tourOpen} onClose={endTour} onFinish={endTour} />

      {/* Floating bottom bar (mobile). absolute, not fixed — see the shell root.
          Its geometry lives in --nav-* (globals.css) so everything that has to
          clear this bar measures it the same way. The tabs share the width, so
          it fits any phone, Display Zoom included. */}
      <LayoutGroup>
        <div data-nav-bar className="pointer-events-none absolute inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[var(--nav-inset)] lg:hidden">
          <nav aria-label="Principal" className="liquid-glass pointer-events-auto flex w-full max-w-md items-center rounded-full p-1.5">
            {tabs.map((item) => (
              <Link key={item.href} href={item.href} data-tour={TOUR_ANCHOR[item.href]} className={tabCls(active === item)}
                aria-current={active === item ? 'page' : undefined}>
                {tabInner(item.icon, item.label, active === item, item.href === '/pedidos' ? newOrders : 0)}
              </Link>
            ))}
            <button onClick={() => setSheet(true)} aria-haspopup="dialog" className={tabCls(moreActive)}>{tabInner(MoreHorizontal, 'Más', moreActive)}</button>
          </nav>
        </div>
      </LayoutGroup>

      <MobileMenuSheet
        open={sheet}
        onClose={() => setSheet(false)}
        groups={overflow}
        activeHref={active?.href}
        wa={{ ...wa, pulse: waStatus === 'connected' }}
        onSignOut={signOut}
      />

    </div>
  );
}

function OrderCount({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cn('tabular grid h-[1.125rem] min-w-[1.125rem] place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white', className)}>
      {n > 99 ? '99+' : n}<span className="sr-only"> pedidos nuevos</span>
    </span>
  );
}
