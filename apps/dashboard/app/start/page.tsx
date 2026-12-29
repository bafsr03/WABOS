'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Bell, Camera, Check, Copy, ExternalLink, Plus, Share2, ShoppingBag } from 'lucide-react';
import { api, getStatus, getToken } from '@/lib/api';
import { track } from '@/lib/analytics';
import { enablePush, pushSupported } from '@/lib/push';
import { Button, Card, Field, Input, Segmented, Spinner, Switch } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { photoJpeg } from '@/components/brand/images';
import { toForm, type Carta } from '@/components/carta/types';
import { shareLink } from '@/components/carta/share';
import type { Product } from '@/components/products/types';
import ShopStart from '@/components/onboarding/ShopStart';

// From a new account to a published carta in three steps. No WhatsApp to link
// and no plan to pick: the shop's number is enough to receive orders.

type Wallet = 'yape' | 'plin';
const STEPS = ['Tu negocio', 'Tus productos', 'Listo'];
const GOOD_START = 5;

export default function StartPage() {
  const [step, setStep] = useState<0 | 1 | 2 | null>(null);
  const [carta, setCarta] = useState<Carta | null>(null);
  const [name, setName] = useState('');
  const [shop, setShop] = useState(false);

  useEffect(() => {
    if (!getToken()) { window.location.replace('/login'); return; }
    if (new URLSearchParams(window.location.search).get('para') === 'tienda') { setShop(true); return; }
    Promise.all([getStatus(), api<Record<string, string>>('/api/settings')]).then(async ([s, settings]) => {
      setName(settings.business_name ?? '');
      if (s.cartaPublished) setCarta(await api<Carta>('/api/carta'));
      setStep(s.cartaPublished ? 2 : 0);
    }).catch(() => setStep(0));
  }, []);

  return (
    <div className="app-viewport overflow-y-auto bg-bg text-fg" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6">
        <header className="mb-7 flex items-center justify-between">
          <span className="flex items-center gap-2 font-display text-lg font-semibold"><img src="/logo.png" alt="" className="h-8 w-8 rounded-lg" />WABOS</span>
          {(shop || (step !== null && step < 2)) && <Link href="/" className="text-sm text-muted hover:text-fg">Ahora no</Link>}
        </header>
        {shop ? <ShopStart /> : step === null ? <div className="grid flex-1 place-items-center"><Spinner /></div> : (
          <>
            <ol className="mb-7 grid grid-cols-3 gap-2" aria-label="Pasos">
              {STEPS.map((s, i) => (
                <li key={s} aria-current={i === step ? 'step' : undefined}>
                  <span className={`block h-1.5 rounded-full ${i <= step ? 'bg-brand' : 'bg-surface-3'}`} />
                  <span className={`mt-1.5 block text-xs ${i === step ? 'font-semibold text-fg' : 'text-muted'}`}>{s}</span>
                </li>
              ))}
            </ol>
            {step === 0 && <Business name={name} onDone={(c) => { setCarta(c); setStep(1); }} />}
            {step === 1 && carta && <Products carta={carta} onBack={() => setStep(0)} onDone={(c) => { setCarta(c); setStep(2); }} />}
            {step === 2 && carta && <Ready carta={carta} />}
          </>
        )}
      </div>
    </div>
  );
}

function Title({ children, sub }: { children: React.ReactNode; sub: string }) {
  return <div className="mb-6"><h1 className="text-balance font-display text-2xl font-semibold">{children}</h1><p className="mt-1.5 text-sm text-muted">{sub}</p></div>;
}

function Business({ name: saved, onDone }: { name: string; onDone: (c: Carta) => void }) {
  const [name, setName] = useState(saved);
  const [phone, setPhone] = useState('');
  const [delivery, setDelivery] = useState(true);
  const [pickup, setPickup] = useState(true);
  const [fee, setFee] = useState('');
  const [wallet, setWallet] = useState<Wallet>('yape');
  const [payPhone, setPayPhone] = useState('');
  const [payName, setPayName] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const cost = fee.trim() === '' ? null : Number(fee.replace(',', '.'));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!delivery && !pickup) { toast('Elige delivery, recojo o los dos', 'error'); return; }
    if (cost !== null && !(cost >= 0)) { toast('Revisa el costo del delivery', 'error'); return; }
    setBusy(true);
    try {
      // The name first: the carta's link is made from it.
      await api('/api/settings', { method: 'PUT', body: JSON.stringify({
        business_name: name.trim(),
        ...(payPhone.trim() ? { [`payments_${wallet}_phone`]: payPhone.trim(), [`payments_${wallet}_name`]: payName.trim() } : {}),
      }) });
      const c = await api<Carta>('/api/carta');
      onDone(await api<Carta>('/api/carta', { method: 'PUT', body: JSON.stringify({
        ...toForm(c), phone, delivery, pickup, delivery_fee: delivery ? cost : null, show_payments: c.show_payments || payPhone.trim() !== '',
      }) }));
    } catch (err: any) { toast(err.message ?? 'No se pudo guardar', 'error'); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col">
      <Title sub="Tus clientes eligen en tu carta y el pedido te llega a este WhatsApp. No tienes que conectar nada.">¿A dónde te llegan los pedidos?</Title>
      <div className="space-y-5">
        <Field label="Nombre de tu negocio"><Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Don Bróaster" className="text-base" /></Field>
        <Field label="Tu WhatsApp"><Input required inputMode="tel" autoComplete="tel-national" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="987 654 321" className="text-base" /></Field>
        <Card className="divide-y divide-border">
          <Toggle label="Hago delivery" checked={delivery} onChange={setDelivery} />
          {delivery && (
            <div className="p-4"><Field label="¿Cuánto cobras por el delivery? (S/)" hint="Déjalo vacío si depende de la zona: lo pones en cada pedido.">
              <Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Depende de la zona" className="text-base" /></Field></div>
          )}
          <Toggle label="Pueden recoger en mi local" checked={pickup} onChange={setPickup} />
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">Para que te paguen <span className="font-normal text-muted">(opcional)</span></p>
            <Segmented size="sm" value={wallet} onChange={setWallet} options={[{ id: 'yape', label: 'Yape' }, { id: 'plin', label: 'Plin' }]} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Input aria-label={`Número de ${wallet === 'yape' ? 'Yape' : 'Plin'}`} inputMode="tel" maxLength={20} value={payPhone} onChange={(e) => setPayPhone(e.target.value)} placeholder="Número" className="text-base" />
            <Input aria-label="A nombre de" maxLength={80} value={payName} onChange={(e) => setPayName(e.target.value)} placeholder="A nombre de" className="text-base" />
          </div>
          <p className="mt-2 text-xs text-muted">Tus clientes verán el número y el nombre al terminar su pedido.</p>
        </Card>
      </div>
      <Button className="mt-8 w-full py-3.5 text-base" disabled={busy}>{busy ? 'Guardando…' : <>Seguir <ArrowRight size={18} /></>}</Button>
    </form>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <div className="flex items-center justify-between gap-4 p-4"><span className="text-sm font-medium">{label}</span><Switch label={label} checked={checked} onChange={onChange} /></div>;
}

function Products({ carta, onBack, onDone }: { carta: Carta; onBack: () => void; onDone: (c: Carta) => void }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const load = () => api<Product[]>('/api/products').then(setProducts).catch(() => setProducts([]));
  useEffect(() => { void load(); }, []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const amount = Number(price.replace(',', '.'));
    if (!(amount > 0)) { toast('Escribe el precio', 'error'); return; }
    setBusy(true);
    try {
      const p = await api<Product>('/api/products', { method: 'POST', body: JSON.stringify({ name: name.trim(), price: amount }) });
      if (photo) {
        await photoJpeg(photo.file)
          .then((data) => api(`/api/products/${p.id}/image`, { method: 'POST', body: JSON.stringify({ contentType: 'image/jpeg', data }) }))
          .catch(() => toast('El producto se guardó, pero no pudimos subir la foto. Agrégala luego en Productos.', 'error'));
      }
      setName(''); setPrice(''); setPhoto(null);
      await load();
      nameRef.current?.focus();
    } catch (err: any) { toast(err.message ?? 'No se pudo guardar', 'error'); } finally { setBusy(false); }
  }

  async function publish() {
    setBusy(true);
    try {
      const c = await api<Carta>('/api/carta', { method: 'PUT', body: JSON.stringify({ ...toForm(carta), published: true }) });
      track('carta_published');
      onDone(c);
    } catch (err: any) { toast(err.message ?? 'No se pudo publicar', 'error'); } finally { setBusy(false); }
  }

  const n = products?.length ?? 0;
  return (
    <div className="flex flex-1 flex-col">
      <button onClick={onBack} className="mb-3 inline-flex items-center gap-1.5 self-start text-sm text-muted hover:text-fg"><ArrowLeft size={16} /> Atrás</button>
      <Title sub={`Con ${GOOD_START} que se vendan bien ya puedes empezar. El resto lo agregas después.`}>¿Qué vendes?</Title>
      <Card className="p-4">
        <form onSubmit={add} className="space-y-3">
          <div className="flex gap-3">
            <button type="button" onClick={() => fileRef.current?.click()} aria-label={photo ? 'Cambiar foto' : 'Agregar foto'}
              className="grid h-[5.75rem] w-[5.75rem] shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border-strong bg-surface-2 text-muted">
              {photo ? <img src={photo.url} alt="" className="h-full w-full object-cover" /> : <span className="flex flex-col items-center gap-1 text-xs"><Camera size={20} /> Foto</span>}
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => {
              const file = e.target.files?.[0]; e.target.value = '';
              if (file) setPhoto({ file, url: URL.createObjectURL(file) });
            }} />
            <div className="min-w-0 flex-1 space-y-2">
              <Input ref={nameRef} required aria-label="Nombre del producto" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Polo oversize" className="text-base" />
              <Input required aria-label="Precio en soles" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Precio S/" className="text-base" />
            </div>
          </div>
          <Button variant={n === 0 ? 'primary' : 'secondary'} className="w-full" disabled={busy || !name.trim() || !price.trim()}><Plus size={16} /> {busy ? 'Guardando…' : 'Agregar producto'}</Button>
        </form>
      </Card>

      {n > 0 && (
        <ul className="mt-5 divide-y divide-border">
          {[...products!].sort((a, b) => b.id - a.id).slice(0, 8).map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 text-subtle">{p.image_path ? <img src={p.image_path} alt="" className="h-full w-full object-cover" /> : <ShoppingBag size={16} />}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span><span className="tabular text-muted">S/ {p.price.toFixed(2)}</span>
            </li>
          ))}
          {n > 8 && <li className="py-2.5 text-sm text-muted">y {n - 8} más</li>}
        </ul>
      )}
      <div className="mt-auto pt-8">
        <Button className="w-full py-3.5 text-base" disabled={busy || n === 0} onClick={publish}>Publicar mi carta <ArrowRight size={18} /></Button>
        <p className="mt-3 text-center text-xs text-muted">¿Tienes tu lista en Excel? <Link href="/catalog" className="font-medium text-brand hover:underline">Impórtala en Productos</Link></p>
      </div>
    </div>
  );
}

function Ready({ carta }: { carta: Carta }) {
  const [push, setPush] = useState<'ask' | 'on' | 'hidden'>('hidden');
  const toast = useToast();
  useEffect(() => { if (pushSupported()) setPush(Notification.permission === 'granted' ? 'on' : Notification.permission === 'default' ? 'ask' : 'hidden'); }, []);
  const link = carta.url.replace(/^https?:\/\//, '');
  return (
    <div className="flex flex-1 flex-col">
      <Title sub="Ponla en tus estados, en tu perfil y en tus grupos. Quien la abra puede pedirte.">Tu carta ya está en internet</Title>
      <Card className="flex flex-col items-center gap-4 p-6 text-center">
        <img src={carta.qr} alt="Código QR de tu carta" className="h-40 w-40 rounded-xl border border-border bg-white" />
        <p className="break-all text-sm font-semibold">{link}</p>
        <Button className="w-full py-3.5 text-base" onClick={() => shareLink(carta.url)}><Share2 size={18} /> Compartir mi carta</Button>
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => navigator.clipboard.writeText(carta.url).then(() => toast('Enlace copiado', 'success'), () => toast('No se pudo copiar', 'error'))}><Copy size={15} /> Copiar</Button>
          <a href={carta.url} target="_blank" rel="noopener"><Button variant="secondary" className="w-full"><ExternalLink size={15} /> Verla</Button></a>
        </div>
      </Card>
      <p className="mt-5 text-sm text-muted">Pruébala: haz tú un pedido desde la carta y míralo llegar a Pedidos.</p>
      {push === 'ask' && (
        <Button variant="secondary" className="mt-4 w-full" onClick={async () => {
          const ok = await enablePush();
          setPush(ok ? 'on' : 'hidden');
          toast(ok ? 'Te avisaremos de cada pedido en este celular' : 'No se activaron los avisos', ok ? 'success' : 'info');
        }}><Bell size={16} /> Avísame cuando llegue un pedido</Button>
      )}
      {push === 'on' && <p className="mt-4 flex items-center gap-2 text-sm text-success"><Check size={16} /> Este celular te avisa de cada pedido.</p>}
      <Link href="/pedidos" className="mt-auto pt-8"><Button variant="secondary" className="w-full py-3.5 text-base">Ir a mis pedidos <ArrowRight size={18} /></Button></Link>
    </div>
  );
}
