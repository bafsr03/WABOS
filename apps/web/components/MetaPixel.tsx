import Script from 'next/script';
import { META_PIXEL_ID } from '@/lib/analytics';

/**
 * Meta Pixel base code, loaded only when NEXT_PUBLIC_META_PIXEL_ID is set.
 *
 * beforeInteractive: the snippet is a tiny stub that queues calls and loads
 * fbevents.js async, so it costs nothing up front — and it guarantees fbq
 * exists before <Analytics> sends the first PageView after hydration.
 *
 * It only INITIALISES the pixel. Every PageView — the first one included — is
 * sent by <Analytics> on route change, so App Router navigations are counted
 * and the first load is not counted twice.
 */
export function MetaPixel() {
  if (!META_PIXEL_ID) return null;
  return (
    <Script id="meta-pixel" strategy="beforeInteractive">
      {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${META_PIXEL_ID}');`}
    </Script>
  );
}
