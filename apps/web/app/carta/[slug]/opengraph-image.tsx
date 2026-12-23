import { ImageResponse } from 'next/og';
import { onColor } from '@/lib/carta';
import { engineCartaUrl, loadCarta } from '@/lib/carta-server';

export const dynamic = 'force-dynamic';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Carta digital';

/** What WhatsApp shows when the link is shared: the store's logo and name on its colour. */
export default async function OgImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const carta = await loadCarta(slug).catch(() => null);
  const color = carta?.color ?? '#161616';
  const fg = onColor(color);

  let logo: string | null = null;
  if (carta?.hasLogo) {
    const res = await fetch(engineCartaUrl(slug, '', '/logo'), { cache: 'no-store' }).catch(() => null);
    const type = res?.headers.get('content-type') ?? '';
    // The renderer can't read WebP; the name alone is better than a broken image.
    if (res?.ok && /png|jpeg/.test(type)) logo = `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
  }
  const title = carta?.title ?? 'Carta digital';

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: color, color: fg, padding: 60, textAlign: 'center' }}>
        {logo && (
          <div style={{ display: 'flex', background: '#ffffff', borderRadius: 36, padding: 24, marginBottom: 36 }}>
            <img src={logo} alt="" width={210} height={210} style={{ objectFit: 'contain' }} />
          </div>
        )}
        <div style={{ display: 'flex', fontSize: title.length > 24 ? 64 : 88, fontWeight: 800, lineHeight: 1.1 }}>{title}</div>
        <div style={{ display: 'flex', fontSize: 34, marginTop: 22, opacity: 0.9 }}>{carta?.tagline || 'Mira la carta y pide por WhatsApp'}</div>
      </div>
    ),
    size,
  );
}
