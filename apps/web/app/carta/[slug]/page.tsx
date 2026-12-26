import type { Metadata, Viewport } from 'next';
import { Anton, Fraunces } from 'next/font/google';
import { notFound } from 'next/navigation';
import CartaView from '@/components/carta/CartaView';
import { look } from '@/lib/carta';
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
  // Shared in a chat, the store's name speaks for itself.
  const shared = carta.badge ? `${carta.title} · ${carta.badge}` : carta.title;
  const tagline = carta.tagline && (/[.!?…]$/.test(carta.tagline) ? carta.tagline : `${carta.tagline}.`);
  const description = `${tagline ? `${tagline} ` : ''}Mira la carta y haz tu pedido por WhatsApp.`;
  const image = {
    url: `/carta/${carta.slug}/og?v=${carta.version}${carta.preview ? `&preview=${encodeURIComponent(token)}` : ''}`,
    width: 1200, height: 630, type: 'image/png', alt: carta.title,
  };
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: carta.url },
    openGraph: { title: shared, description, images: [image], url: carta.url, siteName: carta.title, type: 'website', locale: 'es_PE' },
    twitter: { card: 'summary_large_image', title: shared, description, images: [image] },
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

  const l = look(carta);
  const style = {
    '--c-brand': l.brand, '--c-on-brand': l.on, '--c-brand-text': l.brandText, '--c-brand-end': l.brandEnd,
    '--c-accent': l.accent, '--c-on-accent': l.onAccent,
    '--c-bg': l.bg, '--c-surface': l.surface, '--c-fg': l.fg, '--c-muted': l.muted, '--c-line': l.line,
    '--c-pattern': l.pattern?.image ?? 'none', '--c-pattern-size': l.pattern?.size ?? 'auto',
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
