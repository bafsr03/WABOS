'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ClipboardList, Share2, Store } from 'lucide-react';
import Shell from '@/components/Shell';
import { api, getStatus } from '@/lib/api';
import { connectWs, throttled } from '@/lib/ws';
import { Button, EmptyState, PageBody, PageHeader, Segmented, Spinner } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import type { PayMethod } from '@/components/pos/types';
import OrderCard from '@/components/orders/OrderCard';
import { AcceptDialog, PayDialog, ReplyDialog } from '@/components/orders/OrderDialogs';
import { money, total, type Order } from '@/components/orders/types';
import { shareLink } from '@/components/carta/share';
import type { Carta } from '@/components/carta/types';

type View = 'open' | 'closed';
type Dialog = { kind: 'accept' | 'pay'; order: Order } | { kind: 'reply'; order: Order; text: string };

export default function OrdersPage() {
  const [view, setView] = useState<View>('open');
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [failed, setFailed] = useState(false);
  // undefined = still asking, null = no carta published yet
  const [cartaUrl, setCartaUrl] = useState<string | null | undefined>();
  const [methods, setMethods] = useState<PayMethod[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(() => api<Order[]>(`/api/orders?view=${view}`)
    .then((o) => { setOrders(o); setFailed(false); setNow(Date.now()); }).catch(() => setFailed(true)), [view]);

  useEffect(() => {
    setOrders(null);
    void load();
    const reload = throttled(() => void load(), 1500);
    const off = connectWs((e) => { if (['order.updated', 'charge.updated', 'receipt.review_needed', 'register.updated'].includes(e.type)) reload.call(); });
    // Phones freeze the page in the background and drop the socket: catch up on return.
    const seen = () => { if (document.visibilityState === 'visible') reload.call(); };
    document.addEventListener('visibilitychange', seen);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => { off(); reload.cancel(); clearInterval(clock); document.removeEventListener('visibilitychange', seen); };
  }, [load]);
  useEffect(() => {
    api<PayMethod[]>('/api/sales/payment-methods').then(setMethods).catch(() => {});
    getStatus().then(async (s) => setCartaUrl(s.cartaPublished ? (await api<Carta>('/api/carta')).url : null)).catch(() => {});
  }, []);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true);
    try { return await fn(); }
    catch (err: any) { toast(err.message ?? 'No se pudo guardar', 'error'); }
    finally { setBusy(false); void load(); }
  }
  const post = <T,>(o: Order, action: string, body: object = {}) => api<T>(`/api/orders/${o.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });

  async function accept(o: Order, deliveryFee?: number) {
    const res = await run(() => post<{ reply: string | null; sent: boolean }>(o, 'accept', { deliveryFee }));
    if (!res) return;
    if (res.reply && !res.sent) { setDialog({ kind: 'reply', order: o, text: res.reply }); return; }
    setDialog(null);
    toast(res.sent ? 'Pedido aceptado. Le enviamos el total por WhatsApp.' : 'Pedido aceptado', 'success');
  }
  async function pay(o: Order, method: PayMethod, done: boolean) {
    const ok = await run(() => post(o, 'pay', { method: method.id, done }));
    if (!ok) return;
    setDialog(null);
    toast(`Venta registrada: ${money(total(o), o.currency)} en ${method.label}`, 'success');
  }
  async function cancel(o: Order) {
    if (!(await confirm({ title: 'Cancelar pedido', message: `¿Cancelar el pedido de ${o.customer_name}? No le avisamos: escríbele tú si hace falta.`, confirmLabel: 'Sí, cancelar', danger: true }))) return;
    if (await run(() => post(o, 'cancel'))) toast('Pedido cancelado', 'info');
  }
  async function remove(o: Order) {
    if (!(await confirm({ title: 'Eliminar pedido', message: 'Se borran el nombre y la dirección del cliente. No se puede deshacer.', confirmLabel: 'Eliminar', danger: true }))) return;
    await run(() => api(`/api/orders/${o.id}`, { method: 'DELETE' }));
  }

  const card = (o: Order) => (
    <OrderCard key={o.id} order={o} now={now} busy={busy} methodLabel={(id) => methods.find((m) => m.id === id)?.label ?? id}
      onAccept={() => (o.needs_confirm || o.fee === null ? setDialog({ kind: 'accept', order: o }) : void accept(o))}
      onPay={() => setDialog({ kind: 'pay', order: o })}
      onDone={async () => { if (await run(() => post(o, 'done'))) toast('Pedido terminado', 'success'); }}
      onCancel={() => void cancel(o)} onDelete={() => void remove(o)} />
  );

  const fresh = orders?.filter((o) => o.status === 'new' && !o.unsent) ?? [];
  const active = orders?.filter((o) => o.status === 'accepted') ?? [];
  const unsent = orders?.filter((o) => o.unsent) ?? [];

  return (
    <Shell>
      <PageBody className="max-w-6xl p-6 lg:p-8">
        <PageHeader title="Pedidos" subtitle="Lo que te piden desde tu carta."
          actions={cartaUrl && Boolean(orders?.length) && <Button variant="secondary" size="sm" onClick={() => shareLink(cartaUrl)}><Share2 size={14} /> Compartir carta</Button>} />
        <Segmented value={view} onChange={setView} className="mb-5"
          options={[{ id: 'open', label: 'Por atender', count: view === 'open' && orders ? fresh.length + active.length : undefined }, { id: 'closed', label: 'Terminados' }]} />

        {failed && !orders ? <EmptyState title="No pudimos cargar tus pedidos" action={<Button variant="secondary" onClick={() => void load()}>Reintentar</Button>} tall />
          : !orders ? <div className="grid place-items-center py-20"><Spinner /></div>
          : view === 'closed' ? (
            orders.length === 0 ? <EmptyState icon={<ClipboardList size={26} />} title="Aún no hay pedidos terminados" tall />
              : <div className="grid grow-0 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">{orders.map(card)}</div>
          ) : (
            <div className="grow-0 space-y-8">
              {fresh.length + active.length === 0 && (cartaUrl === null
                ? <EmptyState icon={<Store size={26} />} title="Publica tu carta y recibe pedidos aquí" desc="Son tres pasos: tu número, tus productos y listo." action={<Link href="/start"><Button>Crear mi carta</Button></Link>} tall />
                : <EmptyState icon={<ClipboardList size={26} />} title="No tienes pedidos por atender" desc="Comparte tu carta en tus estados y grupos. Cuando te pidan, lo verás aquí."
                    action={cartaUrl && <Button onClick={() => shareLink(cartaUrl)}><Share2 size={15} /> Compartir mi carta</Button>} tall />)}
              {fresh.length > 0 && <Group title="Nuevos" count={fresh.length}>{fresh.map(card)}</Group>}
              {active.length > 0 && <Group title="En curso" count={active.length}>{active.map(card)}</Group>}
              {unsent.length > 0 && (
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted [&::-webkit-details-marker]:hidden">
                    <ChevronDown size={16} className="transition group-open:rotate-180" /> Sin enviar ({unsent.length})
                  </summary>
                  <p className="mb-3 mt-1 text-xs text-muted">Armaron el pedido, pero su WhatsApp no ha llegado. Muchos no lo envían; se borran solos a los 2 días.</p>
                  <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">{unsent.map(card)}</div>
                </details>
              )}
            </div>
          )}
      </PageBody>

      {dialog?.kind === 'accept' && <AcceptDialog order={dialog.order} busy={busy} onClose={() => setDialog(null)} onAccept={(fee) => void accept(dialog.order, fee)} />}
      {dialog?.kind === 'pay' && <PayDialog order={dialog.order} methods={methods} busy={busy} onClose={() => setDialog(null)} onPay={(m, done) => void pay(dialog.order, m, done)} />}
      {dialog?.kind === 'reply' && <ReplyDialog order={dialog.order} text={dialog.text} onClose={() => setDialog(null)}
        onCopied={(ok) => toast(ok ? 'Mensaje copiado' : 'No se pudo copiar', ok ? 'success' : 'error')} />}
    </Shell>
  );
}

function Group({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-fg">{title} <span className="tabular rounded-full bg-surface-3 px-2 text-xs font-medium text-muted">{count}</span></h2>
      <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}
