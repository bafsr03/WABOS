import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Inter } from 'next/font/google';
import './globals.css';
import Nav from '@/components/Nav';
import Footer from '@/components/Footer';
import { MotionProvider } from '@/components/motion/MotionProvider';
import { JsonLd } from '@/components/seo/JsonLd';
import { Analytics } from '@/components/Analytics';
import { MetaPixel } from '@/components/MetaPixel';
import { SITE_URL } from '@/lib/site';
import { graph, organizationSchema, websiteSchema } from '@/lib/seo';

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

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={inter.variable} suppressHydrationWarning>
      <head>
        <JsonLd data={graph(organizationSchema(), websiteSchema())} />
        <MetaPixel />
        {/* Reveal wrappers ship with opacity:0 and are animated in on scroll.
            Without JS that content would never appear, so pin it visible. */}
        <noscript>
          <style>{'[data-reveal],.rise-word,.hero-in,.hero-lift{opacity:1 !important;transform:none !important;filter:none !important;animation:none !important}'}</style>
        </noscript>
      </head>
      <body className="min-h-screen bg-bg text-fg antialiased">
        {/* Suspense keeps useSearchParams() from forcing the whole static site
            to render dynamically just so pageviews can be counted. */}
        <Suspense fallback={null}><Analytics /></Suspense>
        <MotionProvider>
          <Nav />
          <main>{children}</main>
          <Footer />
        </MotionProvider>
      </body>
    </html>
  );
}
