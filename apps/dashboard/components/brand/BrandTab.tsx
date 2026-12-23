'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronDown, Lock } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button, EmptyState, Field, Input, SectionCard, Segmented, Spinner } from '@/components/ui/primitives';
import SaveBar from '@/components/ui/SaveBar';
import { isValidRuc } from '@/components/documents/types';
import type { Toast } from '@/components/carta/types';
import BrandPreview, { displayFont } from './BrandPreview';
import ImageSlot from './ImageSlot';
import { logoColors, logoDataUrl, photoJpeg, similar } from './images';
import { look } from './look';
import { toBrandForm, type Background, type Brand, type BrandForm } from './types';

// Ajustes → Marca: the only place where a store edits how it presents itself.
// The carta digital and the nota de venta both read from here.

const COLORS = ['#D6282F', '#E4572E', '#F2A900', '#2E7D32', '#00796B', '#1565C0', '#5B4BFF', '#8E24AA', '#C2185B', '#161616'];

const BACK: Record<string, { href: string; label: string } | undefined> = {
  carta: { href: '/carta', label: 'Volver a la carta digital' },
  ventas: { href: '/sales', label: 'Volver a ventas' },
};

type Style = Pick<BrandForm, 'theme' | 'font' | 'background' | 'layout'>;
const STYLES: { name: string; desc: string; set: Style }[] = [
  { name: 'Brasa', desc: 'Fuerte y de barrio', set: { theme: 'light', font: 'audaz', background: 'cuadros', layout: 'fotos' } },
  { name: 'Fresca', desc: 'Limpia y moderna', set: { theme: 'light', font: 'moderna', background: 'puntos', layout: 'cuadricula' } },
  { name: 'Salón', desc: 'Elegante, para sentarse', set: { theme: 'light', font: 'elegante', background: 'liso', layout: 'lista' } },
  { name: 'Noche', desc: 'Oscura, con carácter', set: { theme: 'dark', font: 'audaz', background: 'diagonal', layout: 'fotos' } },
];
const BACKGROUNDS: { id: Background; label: string }[] = [
  { id: 'liso', label: 'Liso' }, { id: 'cuadros', label: 'Mantel' }, { id: 'puntos', label: 'Puntos' }, { id: 'diagonal', label: 'Rayas' }, { id: 'foto', label: 'Tu foto' },
];

export default function BrandTab({ toast }: { toast: Toast }) {
  const [brand, setBrand] = useState<Brand | null>(null);
  const [form, setForm] = useState<BrandForm | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoPicks, setLogoPicks] = useState<string[]>([]);
  const back = BACK[useSearchParams().get('from') ?? ''];

  const load = () => {
    setFailed(false);
    api<Brand>('/api/brand').then((b) => { setBrand(b); setForm(toBrandForm(b)); }).catch(() => setFailed(true));
  };
  useEffect(load, []);
  const logo = brand?.logo ?? null;
  useEffect(() => {
    let live = true;
    setLogoPicks([]);
    if (logo) logoColors(logo).then((c) => { if (live) setLogoPicks(c); }).catch(() => {});
    return () => { live = false; };
  }, [logo]);

  if (failed) return <EmptyState title="No pudimos cargar tu marca" action={<Button variant="secondary" onClick={load}>Reintentar</Button>} />;
  if (!brand || !form) return <div className="grid place-items-center py-20"><Spinner /></div>;

  const set = (p: Partial<BrandForm>) => setForm((f) => f && { ...f, ...p });
  const dirty = JSON.stringify(form) !== JSON.stringify(toBrandForm(brand));
  const rucBad = form.ruc !== '' && !isValidRuc(form.ruc);
  const swatches = [...logoPicks, ...COLORS.filter((c) => !logoPicks.some((p) => similar(p, c)))];

  async function save() {
    if (!form || saving) return;
    setSaving(true);
    try {
      const b = await api<Brand>('/api/brand', { method: 'PUT', body: JSON.stringify(form) });
      setBrand(b); setForm(toBrandForm(b));
      toast('Tu marca está actualizada', 'success');
    } catch (err: any) {
      toast(err.message ?? 'No se pudo guardar', 'error');
    } finally { setSaving(false); }
  }

  const savePhoto = (slot: 'cover' | 'background') => async (file: File | null) => {
    const image = file ? { contentType: 'image/jpeg', data: await photoJpeg(file) } : null;
    const { url } = await api<{ url: string | null }>(`/api/brand/photo/${slot}`, { method: 'PUT', body: JSON.stringify({ image }) });
    setBrand((b) => b && { ...b, [slot === 'cover' ? 'cover_url' : 'background_url']: url });
  };
  const uploadHint = (text: string) => (brand.canUpload ? text : 'La subida de fotos no está configurada.');

  return (
    <div className="space-y-5 fade-up">
      {back && <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"><ArrowLeft size={15} /> {back.label}</Link>}

      <SectionCard title="Identidad" desc="Aparece en tu carta digital y en tus notas de venta.">
        <div className="grid gap-5 sm:grid-cols-[12rem_1fr]">
          <ImageSlot label="Logo" hint="PNG o JPG." src={brand.logo} fit="object-contain p-2" toast={toast}
            save={async (file) => {
              const next = file ? await logoDataUrl(file) : null;
              await api('/api/brand/logo', { method: 'PUT', body: JSON.stringify({ logo: next }) });
              setBrand((b) => b && { ...b, logo: next });
            }} />
          <div className="space-y-4">
            <Field label="Nombre comercial"><Input value={form.trade_name} maxLength={120} onChange={(e) => set({ trade_name: e.target.value })} placeholder="Ej. Stand 120" /></Field>
            <div className="grid grid-cols-[1fr_6.5rem] gap-3">
              <Field label="Frase"><Input value={form.tagline} maxLength={160} onChange={(e) => set({ tagline: e.target.value })} placeholder="Ej. Se prepara con cariño" /></Field>
              <Field label="Etiqueta"><Input value={form.badge} maxLength={16} onChange={(e) => set({ badge: e.target.value })} placeholder="1999" /></Field>
            </div>
          </div>
        </div>
        <div className="mt-5">
          <p className="text-sm font-medium text-fg">Color de tu marca</p>
          {logoPicks.length > 0 && <p className="mt-0.5 text-xs text-muted">{logoPicks.length === 1 ? 'El primero sale de tu logo.' : `Los ${logoPicks.length} primeros salen de tu logo.`}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            {swatches.map((c) => <Swatch key={c} color={c} on={form.color.toUpperCase() === c} onPick={() => set({ color: c })} />)}
            <Custom value={form.color} onChange={(color) => set({ color })} />
          </div>
        </div>
      </SectionCard>

      {brand.carta ? (
        <SectionCard title="Estilo de tu carta digital">
          <div className="grid gap-6 md:grid-cols-[1fr_13.5rem]">
            <div className="md:order-2"><div className="md:sticky md:top-4"><BrandPreview form={form} brand={brand} /></div></div>
            <div className="min-w-0 space-y-6">
              <div>
                <p className="mb-2 text-sm font-medium text-fg">Elige un estilo</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {STYLES.map((s) => {
                    const on = (Object.keys(s.set) as (keyof Style)[]).every((k) => form[k] === s.set[k]);
                    const l = look({ ...form, ...s.set });
                    return (
                      <button key={s.name} type="button" aria-pressed={on} onClick={() => set(s.set)}
                        className={cn('overflow-hidden rounded-xl border text-left transition', on ? 'border-brand ring-2 ring-brand/30' : 'border-border hover:border-border-strong')}>
                        <span className="grid h-16 place-items-center" style={{ background: l.bg, backgroundImage: l.pattern?.image, backgroundSize: l.pattern?.size }}>
                          <span className="text-xl" style={{ ...displayFont(s.set.font), color: l.brandText }}>{s.name}</span>
                        </span>
                        <span className="block border-t border-border px-3 py-2 text-xs text-muted">{s.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <details className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm font-medium text-fg [&::-webkit-details-marker]:hidden">
                  Ajustar los detalles <ChevronDown size={16} className="text-subtle transition group-open:rotate-180" />
                </summary>
                <div className="mt-4 space-y-5">
                  <Choice label="Fondo" value={form.background} onChange={(background) => set({ background })} options={BACKGROUNDS} />
                  <Choice label="Tono" value={form.theme} onChange={(theme) => set({ theme })} options={[{ id: 'light', label: 'Claro' }, { id: 'dark', label: 'Oscuro' }]} />
                  <Choice label="Letra de los títulos" value={form.font} onChange={(font) => set({ font })} options={[{ id: 'moderna', label: 'Moderna' }, { id: 'audaz', label: 'Audaz' }, { id: 'elegante', label: 'Elegante' }]} />
                  <Choice label="Productos" value={form.layout} onChange={(layout) => set({ layout })} options={[{ id: 'fotos', label: 'Fotos grandes' }, { id: 'cuadricula', label: 'Cuadrícula' }, { id: 'lista', label: 'Lista' }]} />
                  <div>
                    <p className="mb-2 text-sm font-medium text-fg">Segundo color</p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Button type="button" size="sm" variant={form.accent ? 'ghost' : 'secondary'} aria-pressed={!form.accent} onClick={() => set({ accent: null })}>El mismo</Button>
                      {swatches.filter((c) => !similar(c, form.color)).slice(0, 5).map((c) => <Swatch key={c} color={c} on={form.accent?.toUpperCase() === c} onPick={() => set({ accent: c })} />)}
                      <Custom value={form.accent ?? form.color} onChange={(accent) => set({ accent })} />
                    </div>
                  </div>
                </div>
              </details>

              <div className="grid gap-4 sm:grid-cols-2">
                <ImageSlot label="Portada" hint={uploadHint('Foto horizontal, detrás de tu promoción.')} src={brand.cover_url} fit="object-cover" disabled={!brand.canUpload} toast={toast} save={savePhoto('cover')} />
                {form.background === 'foto' && (
                  <ImageSlot label="Foto de fondo" hint={uploadHint('Se ve suave, para que todo se lea.')} src={brand.background_url} fit="object-cover" disabled={!brand.canUpload} toast={toast} save={savePhoto('background')} />
                )}
              </div>
            </div>
          </div>
        </SectionCard>
      ) : (
        <SectionCard title="Estilo de tu carta digital">
          <p className="flex items-start gap-2 text-sm text-muted"><Lock size={16} className="mt-0.5 shrink-0" /><span>La carta digital está en el plan Pro. <Link href="/settings?billing=carta" className="font-medium text-brand hover:underline">Ver planes</Link></span></p>
        </SectionCard>
      )}

      <SectionCard title="Contacto y redes">
        <div className="space-y-4">
          <Field label="Dirección"><Input value={form.address} maxLength={240} onChange={(e) => set({ address: e.target.value })} placeholder="Ej. Jr. Gamarra 120, La Victoria" /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Instagram"><Input value={form.instagram} autoCapitalize="none" onChange={(e) => set({ instagram: e.target.value })} placeholder="@tutienda" /></Field>
            <Field label="Facebook"><Input value={form.facebook} autoCapitalize="none" onChange={(e) => set({ facebook: e.target.value })} placeholder="tutienda" /></Field>
            <Field label="TikTok"><Input value={form.tiktok} autoCapitalize="none" onChange={(e) => set({ tiktok: e.target.value })} placeholder="@tutienda" /></Field>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Nota de venta" desc="Se imprime junto a tu logo, tu nombre y tu dirección.">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Razón social"><Input value={form.legal_name} maxLength={160} onChange={(e) => set({ legal_name: e.target.value })} placeholder="Ej. Inversiones Pérez E.I.R.L." /></Field>
            <div>
              <Field label="RUC"><Input value={form.ruc} inputMode="numeric" onChange={(e) => set({ ruc: e.target.value.replace(/\D/g, '').slice(0, 11) })} placeholder="20123456789" /></Field>
              {rucBad && <p className="mt-1 text-xs text-danger">El RUC no es válido.</p>}
            </div>
            <Field label="Teléfono"><Input value={form.phone} maxLength={40} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} placeholder="987 654 321" /></Field>
            <Field label="Correo"><Input value={form.email} maxLength={120} inputMode="email" autoCapitalize="none" onChange={(e) => set({ email: e.target.value })} placeholder="ventas@tienda.pe" /></Field>
          </div>
          <div className="grid grid-cols-[1fr_6.5rem] gap-3">
            <Field label="Mensaje al pie"><Input value={form.footer} maxLength={300} onChange={(e) => set({ footer: e.target.value })} placeholder="¡Gracias por su compra!" /></Field>
            <Field label="Serie"><Input value={form.series_nota} onChange={(e) => set({ series_nota: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) })} placeholder="NV01" /></Field>
          </div>
        </div>
      </SectionCard>

      <SaveBar dirty={dirty} saving={saving} onSave={save} onDiscard={() => setForm(toBrandForm(brand))} />
    </div>
  );
}

function Swatch({ color, on, onPick }: { color: string; on: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-label={`Color ${color}`} aria-pressed={on} onClick={onPick}
      className={cn('h-9 w-9 rounded-full border border-border', on && 'ring-2 ring-fg ring-offset-2 ring-offset-surface')} style={{ background: color }} />
  );
}

function Custom({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-muted">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-9 cursor-pointer rounded border-0 bg-transparent p-0" /> Otro
    </label>
  );
}

function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string }[] }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-fg">{label}</p>
      <Segmented size="sm" value={value} onChange={onChange} options={options} />
    </div>
  );
}
