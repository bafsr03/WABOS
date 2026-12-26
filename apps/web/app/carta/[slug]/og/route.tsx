import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { look } from '@/lib/carta';
import { engineCartaUrl, loadCarta } from '@/lib/carta-server';

export const dynamic = 'force-dynamic';

// The renderer has one plain font of its own, so the brand fonts travel with the app.
const FONT = { moderna: 'inter-800', audaz: 'anton', elegante: 'fraunces-700' } as const;
const font = (name: string) => readFile(path.join(process.cwd(), 'assets/fonts', `${name}.ttf`));

/** Width / height from the file's own header (PNG or JPEG); null if it can't be read. */
function aspect(b: Buffer): number | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return b.readUInt32BE(16) / b.readUInt32BE(20) || null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b.readUInt16BE(i + 7) / b.readUInt16BE(i + 5) || null;
  }
  return null;
}

/**
 * What WhatsApp, Instagram and Facebook show when the link is shared: the
 * store's logo, name and colours, never ours. Everything sits in the middle,
 * because some apps crop the image to a square.
 */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const query = new URL(req.url).searchParams;
  const preview = query.get('preview') ?? '';
  const carta = await loadCarta(slug, preview).catch(() => null);
  if (!carta) return new Response(null, { status: 404 });
  const l = look(carta);

  let logo: { src: string; width: number; height: number } | null = null;
  if (carta.hasLogo) {
    const res = await fetch(engineCartaUrl(slug, preview, '/logo'), { cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => null);
    const type = res?.headers.get('content-type') ?? '';
    // The renderer can't read WebP; the name alone is better than a broken image.
    if (res?.ok && /png|jpeg/.test(type)) {
      const data = Buffer.from(await res.arrayBuffer());
      const ratio = Math.min(8, Math.max(0.3, aspect(data) ?? 1));
      // As large as fits in 500 x 230: a wide logo gets the width, a square one the height.
      const width = Math.round(Math.min(500, 230 * ratio));
      logo = { src: `data:${type};base64,${data.toString('base64')}`, width, height: Math.round(width / ratio) };
    }
  }

  const title = carta.title;
  const name = carta.font === 'audaz' ? title.toUpperCase() : title;
  const size = (title.length > 32 ? 50 : title.length > 18 ? 66 : 96) * (logo ? 0.86 : 1.15);

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', backgroundImage: `linear-gradient(135deg, ${l.brand} 45%, ${l.brandEnd})`, color: l.on, padding: '40px 60px', textAlign: 'center' }}>
        {logo && (
          <div style={{ display: 'flex', background: '#ffffff', borderRadius: 40, padding: '34px 40px', marginBottom: 30, boxShadow: '0 18px 50px rgba(0,0,0,0.22)' }}>
            <img src={logo.src} alt="" width={logo.width} height={logo.height} />
          </div>
        )}
        <div style={{ display: 'flex', fontFamily: 'Marca', fontSize: size, lineHeight: 1.1, maxWidth: 1040 }}>{name}</div>
        {carta.tagline && <div style={{ display: 'flex', fontSize: 32, marginTop: 14, opacity: 0.92, maxWidth: 960 }}>{carta.tagline.length > 70 ? `${carta.tagline.slice(0, 69)}…` : carta.tagline}</div>}
        <div style={{ display: 'flex', marginTop: 32, background: l.accent, color: l.onAccent, borderRadius: 999, padding: '14px 34px', fontSize: 28, border: `2px solid ${l.on}` }}>
          Mira la carta y pide por WhatsApp
        </div>
      </div>
    ),
    {
      width: 1200, height: 630,
      fonts: [
        { name: 'Texto', data: await font('inter-500'), weight: 500, style: 'normal' },
        { name: 'Marca', data: await font(FONT[carta.font]), weight: 700, style: 'normal' },
      ],
      // The link carries ?v=<last change>: a new logo or colour is a new image.
      headers: { 'Cache-Control': query.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300' },
    },
  );
}
