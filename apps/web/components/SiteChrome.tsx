import { Suspense } from 'react';
import Nav from '@/components/Nav';
import Footer from '@/components/Footer';
import { MotionProvider } from '@/components/motion/MotionProvider';
import { JsonLd } from '@/components/seo/JsonLd';
import { Analytics } from '@/components/Analytics';
import { MetaPixel } from '@/components/MetaPixel';
import { graph, organizationSchema, websiteSchema } from '@/lib/seo';

/**
 * Everything that makes a page a page of wabos.co: nav, footer, structured data
 * and our tracking. It is not in the root layout because the cartas digitales
 * (app/carta) share that layout and belong to the stores: their diners must not
 * see our nav, nor be counted by our pixel.
 */
export default function SiteChrome({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={graph(organizationSchema(), websiteSchema())} />
      <MetaPixel />
      {/* Reveal wrappers ship with opacity:0 and are animated in on scroll.
          Without JS that content would never appear, so pin it visible. */}
      <noscript>
        <style>{'[data-reveal],.rise-word,.hero-in,.hero-lift{opacity:1 !important;transform:none !important;filter:none !important;animation:none !important}'}</style>
      </noscript>
      {/* Suspense keeps useSearchParams() from forcing the whole static site
          to render dynamically just so pageviews can be counted. */}
      <Suspense fallback={null}><Analytics /></Suspense>
      <MotionProvider>
        <Nav />
        <main>{children}</main>
        <Footer />
      </MotionProvider>
    </>
  );
}
