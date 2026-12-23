import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { SITE_URL } from '@/lib/site';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const title = 'WABOS — Vende, cobra y cuadra tu caja en WhatsApp';
const description =
  'Tu tienda en WhatsApp: un empleado IA que contesta con tu catálogo, cada captura de Yape o Plin comparada con la notificación real del pago, y la caja y el stock cuadrados al cierre del día. Con el mismo número que ya usas.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: title,
    template: '%s — WABOS',
  },
  description,
  alternates: { canonical: '/' },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 },
  },
  openGraph: {
    title,
    description,
    type: 'website',
    locale: 'es_PE',
    siteName: 'WABOS',
    url: '/',
  },
  twitter: { card: 'summary_large_image', title, description },
};

// Bare on purpose: the marketing chrome lives in components/SiteChrome, because
// the cartas digitales share this layout.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={inter.variable} suppressHydrationWarning>
      <body className="min-h-screen bg-bg text-fg antialiased">{children}</body>
    </html>
  );
}
