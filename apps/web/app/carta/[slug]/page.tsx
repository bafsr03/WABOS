import type { Metadata, Viewport } from 'next';
import { Anton, Fraunces } from 'next/font/google';
import { notFound } from 'next/navigation';
import CartaView from '@/components/carta/CartaView';
import { onColor, readableOn } from '@/lib/carta';
import { loadCarta } from '@/lib/carta-server';
import '../carta.css';

// Not preloaded: a carta uses one of them at most.
const anton = Anton({ subsets: ['latin'], weight: '400', variable: '--font-anton', display: 'swap', preload: false });
const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces', display: 'swap', preload: false });

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ preview?: string | string[] }> };
const read = async (p: Props) => {
  const { preview } = await p.searchParams;
  const token = typeof preview === 'string' ? preview : '';
  return { token, carta: await loadCarta((await p.params).slug, token) };
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { carta, token } = await read(props);
  if (!carta) return { title: { absolute: 'Carta no disponible' }, robots: { index: false } };
  const title = `${carta.title} | Carta digital`;
  const description = carta.tagline || `Mira la carta de ${carta.title} y haz tu pedido por WhatsApp.`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: carta.url },
    openGraph: { title, description, url: carta.url, siteName: carta.title, type: 'website', locale: 'es_PE' },
    twitter: { card: 'summary_large_image', title, description },
    robots: carta.preview ? { index: false, follow: false } : { index: true, follow: true },
    ...(carta.hasLogo ? { icons: { icon: logoUrl(carta.slug, carta.version, carta.preview ? token : '') } } : {}),
  };
}

export async function generateViewport(props: Props): Promise<Viewport> {
  const { carta } = await read(props);
  return { themeColor: carta?.color ?? '#ffffff' };
}

const logoUrl = (slug: string, version: number, token: string) =>
  `/carta/${slug}/logo?v=${version}${token ? `&preview=${encodeURIComponent(token)}` : ''}`;

const DISPLAY = { moderna: 'var(--font-inter)', audaz: 'var(--font-anton)', elegante: 'var(--font-fraunces)' };

export default async function CartaPage(props: Props) {
  const { carta, token } = await read(props);
  if (!carta) notFound();

  const surface = carta.theme === 'dark' ? '#1e1c1b' : '#ffffff';
  const style = {
    '--c-brand': carta.color,
    '--c-on-brand': onColor(carta.color),
    '--c-brand-text': readableOn(carta.color, surface),
    '--c-surface': surface,
    '--c-display': `${DISPLAY[carta.font]}, sans-serif`,
  } as React.CSSProperties;

  return (
    <div className={`carta ${anton.variable} ${fraunces.variable}`} data-theme={carta.theme} data-font={carta.font} style={style}>
      <CartaView
        carta={carta}
        logo={carta.hasLogo ? logoUrl(carta.slug, carta.version, carta.preview ? token : '') : null}
        now={Date.now()}
        imageHost={hostOf(process.env.R2_PUBLIC_BASE_URL)}
      />
    </div>
  );
}

function hostOf(url: string | undefined): string {
  try { return url ? new URL(url).host : ''; } catch { return ''; }
}
