import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Shared Open Graph card. Node runtime only — it reads the logo off disk, so
 * do NOT add `export const runtime = 'edge'` to any consumer.
 */
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_CONTENT_TYPE = 'image/png';

export async function renderOg({
  title, subtitle, footer,
}: { title: string; subtitle?: string; footer?: string }) {
  const logo = await readFile(join(process.cwd(), 'public/logo.png'));
  const logoSrc = `data:image/png;base64,${logo.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px',
          // The films' end-card light: off-white with soft indigo and green.
          background: '#f7f7f8',
          backgroundImage:
            'radial-gradient(800px 520px at 88% -8%, rgba(91,75,255,0.16), transparent 62%), radial-gradient(700px 460px at 0% 110%, rgba(155,141,255,0.14), transparent 60%), radial-gradient(520px 360px at 70% 115%, rgba(37,211,102,0.08), transparent 60%)',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} width={64} height={64} style={{ borderRadius: 16 }} alt="" />
          <div style={{ display: 'flex', fontSize: 40, fontWeight: 800, color: '#0b0b0f', letterSpacing: -1.6 }}>WABOS</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ fontSize: 66, fontWeight: 800, color: '#0b0b0f', lineHeight: 1.04, letterSpacing: -2.6, maxWidth: 960 }}>
            {title}
          </div>
          {subtitle && (
            <div style={{ fontSize: 30, color: '#5f5f68', maxWidth: 860 }}>{subtitle}</div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 24, color: '#5f5f68' }}>
          <div style={{ width: 12, height: 12, borderRadius: 999, background: '#5b4bff' }} />
          {footer ?? 'Vende, cobra y cuadra tu caja en WhatsApp · wabos.co'}
        </div>
      </div>
    ),
    { ...OG_SIZE },
  );
}
