'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ArrowRight, Smartphone, Store, Receipt, Bell, Wallet, X } from 'lucide-react';
import { api, getFlag, getStatus, setFlag } from '@/lib/api';
import { Card } from '@/components/ui/primitives';

interface Item { id: string; label: string; href: string; icon: typeof Check; done: boolean }

// A dismissible activation checklist on Inicio. Each row's "done"
// is derived from real state (carta, payment data, first sale, reports), so
// it flips live as the owner completes each step. `waConnected` comes from the
// page's ws subscription; `signal` bumps on ws events to trigger a refetch.
export default function GettingStarted({ waConnected, signal = 0 }: { waConnected: boolean; signal?: number }) {
  const [hidden, setHidden] = useState(true); // start hidden → avoid a flash before we know
  const [published, setPublished] = useState(false);
  const [linked, setLinked] = useState(false);
  const [hasSale, setHasSale] = useState(false);
  const [hasReports, setHasReports] = useState(false);
  const [hasPayee, setHasPayee] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [celebrated, setCelebrated] = useState(false);

  const refresh = useCallback(() => {
    getStatus().then((s) => { setPublished(s.cartaPublished); setLinked(Boolean(s.accountPhone)); }).catch(() => {});
    api<any[]>('/api/sales').then((s) => setHasSale(s.length > 0)).catch(() => {});
    api<Record<string, string>>('/api/settings').then((s) => {
      // digest_enabled, not digest_hour: the hour is only stored when changed
      // from its 21:00 default, so most owners who turned reports on never
      // got this step ticked.
      setHasReports(s.digest_enabled === '1');
      setHasPayee(Boolean(s.payments_yape_name || s.payments_yape_phone || s.payments_plin_name || s.payments_plin_phone));
    }).catch(() => {});
  }, []);

  useEffect(() => { setHidden(getFlag('getting_started_hidden')); setLoaded(true); }, []);
  useEffect(() => { refresh(); }, [refresh, signal, waConnected]);

  const items: Item[] = [
    { id: 'carta', label: 'Publica tu carta con tus productos', href: '/start', icon: Store, done: published },
    // Without the shop's own Yape/Plin data every customer receipt fails the
    // recipient check and waits for manual review — the headline feature
    // looks broken until this is filled in.
    { id: 'payments', label: 'Pon tus datos de Yape o Plin', href: '/settings?tab=pagos', icon: Wallet, done: hasPayee },
    { id: 'sale', label: 'Registra tu primera venta', href: '/sales', icon: Receipt, done: hasSale },
    // The daily close travels over the shop's own WhatsApp.
    ...(linked ? [{ id: 'reports', label: 'Recibe tu cierre del día por WhatsApp', href: '/settings?tab=caja', icon: Bell, done: hasReports }] : []),
  ];
  const doneCount = items.filter((i) => i.done).length;
  const allDone = doneCount === items.length;

  // Once everything's done, celebrate briefly, then collapse for good.
  useEffect(() => {
    if (allDone && loaded && !hidden && !celebrated) {
      setCelebrated(true);
      const t = setTimeout(() => { setFlag('getting_started_hidden', true); setHidden(true); }, 4000);
      return () => clearTimeout(t);
    }
  }, [allDone, loaded, hidden, celebrated]);

  function dismiss() { setFlag('getting_started_hidden', true); setHidden(true); }

  if (!loaded || hidden) return null;

  return (
    <AnimatePresence>
      <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
        <Card className="onboarding-card relative overflow-hidden p-5">
          <div className="relative flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-fg">
                {allDone ? '¡Listo! 🎉 Tu negocio está en marcha' : 'Primeros pasos'}
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                {allDone ? 'Completaste la configuración inicial.' : 'Configura lo esencial en un par de minutos.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="tabular rounded-full bg-surface-3 px-2.5 py-0.5 text-xs font-medium text-muted">{doneCount}/{items.length}</span>
              <button onClick={dismiss} aria-label="Ocultar" title="Ocultar" className="grid h-7 w-7 place-items-center rounded-lg text-subtle transition hover:bg-surface-2 hover:text-fg">
                <X size={16} />
              </button>
            </div>
          </div>

          {/* progress bar */}
          <div className="relative mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
            <motion.div className="h-full rounded-full bg-brand" initial={false}
              animate={{ width: `${(doneCount / items.length) * 100}%` }} transition={{ type: 'spring', stiffness: 200, damping: 30 }} />
          </div>

          <div className="relative mt-3 space-y-1">
            {items.map((it) => {
              const Icon = it.icon;
              return (
                <Link key={it.id} href={it.href}
                  className={`group flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition ${it.done ? 'opacity-60' : 'hover:bg-surface-2'}`}>
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition ${it.done ? 'bg-brand text-white' : 'bg-surface-3 text-subtle group-hover:text-fg'}`}>
                    {it.done ? <Check size={16} /> : <Icon size={16} />}
                  </span>
                  <span className={`flex-1 text-sm font-medium ${it.done ? 'text-muted line-through' : 'text-fg'}`}>{it.label}</span>
                  {!it.done && <ArrowRight size={16} className="text-subtle transition group-hover:translate-x-0.5 group-hover:text-brand" />}
                </Link>
              );
            })}
          </div>
          {!linked && (
            <Link href="/connect" className="mt-2 flex items-center gap-3 border-t border-border px-2.5 pt-3 text-sm text-muted transition hover:text-fg">
              <Smartphone size={16} className="shrink-0" />
              <span className="flex-1">Opcional: conecta tu WhatsApp y la IA responde por ti</span>
              <ArrowRight size={16} className="shrink-0 text-subtle" />
            </Link>
          )}
        </Card>
      </motion.div>
    </AnimatePresence>
  );
}
