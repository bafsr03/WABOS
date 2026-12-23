'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Copy, Download, ExternalLink, Lock, Palette, Share2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { api, getStatus } from '@/lib/api';
import { Badge, Button, Card, EmptyState, Field, Input, PageBody, PageHeader, SectionCard, Segmented, Spinner, Switch } from '@/components/ui/primitives';
import { useConfirm } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import SaveBar from '@/components/ui/SaveBar';
import ImageSlot from '@/components/brand/ImageSlot';
import { photoJpeg } from '@/components/brand/images';
import CartaProducts from '@/components/carta/CartaProducts';
import HoursEditor from '@/components/carta/HoursEditor';
import { toForm, type Carta, type CartaForm } from '@/components/carta/types';
import type { Product } from '@/components/products/types';

type Tab = 'portada' | 'pedidos' | 'productos';
const TABS: { id: Tab; label: string }[] = [{ id: 'portada', label: 'Portada' }, { id: 'pedidos', label: 'Pedidos' }, { id: 'productos', label: 'Productos' }];

export default function CartaPage() {
  const [state, setState] = useState<'loading' | 'locked' | 'error' | 'ready'>('loading');
  const [carta, setCarta] = useState<Carta | null>(null);
  const [form, setForm] = useState<CartaForm | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [tab, setTab] = useState<Tab>('portada');
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  const loadProducts = useCallback(() => { api<Product[]>('/api/products').then(setProducts).catch(() => {}); }, []);
  const load = useCallback(async () => {
    setState('loading');
    try {
      if (!(await getStatus()).features?.carta) { setState('locked'); return; }
      const c = await api<Carta>('/api/carta');
      setCarta(c); setForm(toForm(c)); setState('ready');
      loadProducts();
    } catch { setState('error'); }
  }, [loadProducts]);
  useEffect(() => { void load(); }, [load]);

  const dirty = !!carta && !!form && JSON.stringify(form) !== JSON.stringify(toForm(carta));
  const set = (p: Partial<CartaForm>) => setForm((f) => f && { ...f, ...p });

  async function save(patch: Partial<CartaForm> = {}) {
    if (!form || !carta || saving) return;
    const next = { ...form, ...patch };
    if (carta.published && next.published && next.slug !== carta.slug && !(await confirm({
      title: 'Cambiar el enlace', confirmLabel: 'Cambiar',
      message: 'El enlace anterior y los QR que ya imprimiste dejarán de funcionar.',
    }))) return;
    setSaving(true);
    try {
      const c = await api<Carta>('/api/carta', { method: 'PUT', body: JSON.stringify(next) });
      setCarta(c); setForm(toForm(c));
      toast(patch.published === true ? 'Tu carta está publicada' : patch.published === false ? 'Tu carta ya no es pública' : 'Cambios guardados', 'success');
    } catch (err: any) {
      toast(err.message ?? 'No se pudo guardar', 'error');
    } finally { setSaving(false); }
  }

  async function share() {
    if (!carta) return;
    const text = `Mira nuestra carta y haz tu pedido: ${carta.url}`;
    // The native sheet offers WhatsApp Status, groups and Instagram; the wa.me fallback is for desktop.
    if (navigator.share) { try { await navigator.share({ text }); } catch { /* closed by the user */ } return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }

  return (
    <Shell>
      <PageBody className="max-w-3xl p-6 lg:p-8">
        <PageHeader title="Carta digital" subtitle="Tu catálogo en un enlace con tu marca. Tus clientes eligen y te piden por WhatsApp." />

        {state === 'loading' && <div className="grid place-items-center py-20"><Spinner /></div>}
        {state === 'error' && <EmptyState title="No pudimos cargar tu carta" action={<Button variant="secondary" onClick={load}>Reintentar</Button>} tall />}
        {state === 'locked' && (
          <EmptyState icon={<Lock size={24} />} title="Disponible en el plan Pro"
            desc="Publica una carta con tu logo y tus colores, comparte el enlace o el QR y recibe los pedidos ya armados en tu WhatsApp."
            action={<Link href="/settings?tab=plan"><Button>Ver planes</Button></Link>} tall />
        )}

        {state === 'ready' && carta && form && (
          <div className="grow-0 space-y-6 pb-6">
            <Card className="flex flex-col gap-5 p-5 sm:flex-row">
              <div className="min-w-0 flex-1">
                <Badge tone={carta.published ? 'success' : 'neutral'} dot>{carta.published ? 'Publicada' : 'Sin publicar'}</Badge>
                <p className="mt-3 break-all text-base font-semibold text-fg">{carta.url.replace(/^https?:\/\//, '')}</p>
                {!carta.published && <p className="mt-1 text-sm text-muted">Solo tú puedes verla. Revísala y publícala cuando esté lista.</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {!carta.published && <Button size="sm" disabled={saving} onClick={() => save({ published: true })}>Publicar carta</Button>}
                  <a href={carta.published ? carta.url : `${carta.url}?preview=${encodeURIComponent(carta.preview_token)}`} target="_blank" rel="noopener">
                    <Button variant="secondary" size="sm"><ExternalLink size={14} /> {carta.published ? 'Ver carta' : 'Vista previa'}</Button>
                  </a>
                  {carta.published && (
                    <>
                      <Button variant="secondary" size="sm" onClick={share}><Share2 size={14} /> Compartir</Button>
                      <Button variant="secondary" size="sm" onClick={() => navigator.clipboard.writeText(carta.url).then(() => toast('Enlace copiado', 'success'), () => toast('No se pudo copiar', 'error'))}><Copy size={14} /> Copiar enlace</Button>
                      <Button variant="ghost" size="sm" disabled={saving} onClick={async () => {
                        if (await confirm({ title: 'Dejar de publicar', message: 'El enlace y el QR dejarán de abrir tu carta hasta que la publiques otra vez.', confirmLabel: 'Dejar de publicar', danger: true })) void save({ published: false });
                      }}>Dejar de publicar</Button>
                    </>
                  )}
                </div>
              </div>
              {carta.published && (
                <div className="flex shrink-0 flex-col items-center gap-2">
                  <img src={carta.qr} alt="Código QR de tu carta" className="h-32 w-32 rounded-xl border border-border bg-white" />
                  <a href={carta.qr} download={`qr-${carta.slug}.png`} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:underline"><Download size={13} /> Descargar QR</a>
                </div>
              )}
            </Card>

            <Link href="/settings?tab=marca&from=carta" className="group flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-card)] transition hover:border-border-strong">
              {carta.brand.logo
                ? <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-border bg-white p-1"><img src={carta.brand.logo} alt="" className="h-full w-full object-contain" /></span>
                : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-white" style={{ background: carta.brand.color }}><Palette size={20} /></span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-fg">{carta.brand.name || 'Ponle nombre a tu negocio'}</span>
                <span className="mt-0.5 block text-xs text-muted">Logo, colores, fondo, redes y dirección</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-brand">Editar marca <ChevronRight size={16} className="transition group-hover:translate-x-0.5" /></span>
            </Link>

            <Segmented value={tab} onChange={setTab} options={TABS} />

            {tab === 'portada' && (
              <>
                <SectionCard title="Aviso" desc="Una franja arriba de todo. Vacío = no se muestra.">
                  <div className="space-y-4">
                    <Input aria-label="Aviso" value={form.notice} maxLength={140} onChange={(e) => set({ notice: e.target.value })} placeholder="Ej. Hoy atendemos hasta las 11 p. m." />
                    {form.notice && <Row label="En movimiento" desc="Pasa de lado a lado, como un letrero."><Switch label="Aviso en movimiento" checked={form.notice_moving} onChange={(notice_moving) => set({ notice_moving })} /></Row>}
                  </div>
                </SectionCard>
                <SectionCard title="Promoción" desc="Un cartel grande antes de los productos. Vacío = no se muestra.">
                  <div className="space-y-4">
                    <Field label="Título"><Input value={form.promo_title} maxLength={80} onChange={(e) => set({ promo_title: e.target.value })} placeholder="Ej. ¡Chaufa gratis hasta agotar stock!" /></Field>
                    <Field label="Detalle"><Input value={form.promo_text} maxLength={200} onChange={(e) => set({ promo_text: e.target.value })} placeholder="Ej. En todos los combos, de lunes a jueves." /></Field>
                    <ImageSlot label="Foto de la promoción" fit="object-cover" src={carta.promo_photo} disabled={!carta.canUpload} toast={toast}
                      hint={!carta.canUpload ? 'La subida de fotos no está configurada.' : form.promo_title || form.promo_text ? 'Opcional. Va detrás del texto; mejor horizontal.' : 'Opcional. Sin título ni detalle, tu foto o flyer se ve completo.'}
                      save={async (file) => {
                        const image = file ? { contentType: 'image/jpeg', data: await photoJpeg(file) } : null;
                        const { url } = await api<{ url: string | null }>('/api/brand/photo/cover', { method: 'PUT', body: JSON.stringify({ image }) });
                        setCarta((c) => c && { ...c, promo_photo: url });
                      }} />
                  </div>
                </SectionCard>
                <SectionCard title="Enlace">
                  <Field label="Dirección de tu carta" hint={`${carta.url.slice(0, carta.url.lastIndexOf('/') + 1).replace(/^https?:\/\//, '')}…`}>
                    <Input value={form.slug} maxLength={40} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') })} />
                  </Field>
                </SectionCard>
              </>
            )}

            {tab === 'pedidos' && (
              <>
                <SectionCard title="Contacto">
                    <Field label="WhatsApp que recibe los pedidos" hint={carta.default_phone ? `Vacío = tu número conectado (${carta.default_phone}).` : 'Conecta tu número o escríbelo aquí.'}>
                      <Input value={form.phone} inputMode="tel" maxLength={30} onChange={(e) => set({ phone: e.target.value })} placeholder="987 654 321" />
                    </Field>
                </SectionCard>
                <SectionCard title="Entrega">
                  <div className="space-y-4">
                    <Row label="Delivery"><Switch label="Delivery" checked={form.delivery} onChange={(delivery) => set({ delivery })} /></Row>
                    <Row label="Recojo en tienda"><Switch label="Recojo en tienda" checked={form.pickup} onChange={(pickup) => set({ pickup })} /></Row>
                    {form.delivery && (
                      <Field label="Costo del delivery (S/)" hint="Vacío = lo confirmas en cada pedido. Pon 0 si es gratis.">
                        <Input type="number" inputMode="decimal" min={0} step="0.5" value={form.delivery_fee ?? ''} placeholder="Por confirmar"
                          onChange={(e) => set({ delivery_fee: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} />
                      </Field>
                    )}
                    {form.delivery && <Field label="Nota de delivery"><Input value={form.delivery_note} maxLength={200} onChange={(e) => set({ delivery_note: e.target.value })} placeholder="Ej. El costo del delivery se confirma por WhatsApp" /></Field>}
                  </div>
                </SectionCard>
                <SectionCard title="Pedidos automáticos">
                  <Row label="Crear el cobro cuando llega un pedido" desc="WABOS registra el pedido en Cobros y le responde al cliente con el total y tu Yape o Plin. Funciona con los pedidos que llegan al número conectado a WABOS.">
                    <Switch label="Crear el cobro cuando llega un pedido" checked={form.auto_orders} onChange={(auto_orders) => set({ auto_orders })} />
                  </Row>
                </SectionCard>
                <SectionCard title="Horario">
                  <HoursEditor value={form.hours} onChange={(hours) => set({ hours })} />
                  {form.hours && (
                    <div className="mt-4 border-t border-border pt-4">
                      <Row label="Recibir pedidos fuera de horario" desc="Si está apagado, el cliente ve la carta pero no puede enviar el pedido hasta que abras.">
                        <Switch label="Recibir pedidos fuera de horario" checked={form.orders_after_hours} onChange={(orders_after_hours) => set({ orders_after_hours })} />
                      </Row>
                    </div>
                  )}
                </SectionCard>
              </>
            )}

            {tab === 'productos' && <CartaProducts products={products} order={form.category_order} onOrder={(category_order) => set({ category_order })} onChanged={loadProducts} toast={toast} />}

            <SaveBar dirty={dirty} saving={saving} onSave={() => save()} onDiscard={() => setForm(toForm(carta))} />
          </div>
        )}
      </PageBody>
    </Shell>
  );
}

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div><p className="text-sm font-medium text-fg">{label}</p>{desc && <p className="mt-0.5 text-xs text-muted">{desc}</p>}</div>
      {children}
    </div>
  );
}
