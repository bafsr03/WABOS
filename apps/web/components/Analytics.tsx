'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { initAnalytics, track, trackPageview } from '@/lib/analytics';
import { captureUtm, withUtm } from '@/lib/attribution';
import { APP_URL } from '@/lib/site';

/**
 * Boots analytics, reports one pageview per App Router navigation, and carries
 * the visit's campaign tags into the app.
 *
 * useSearchParams() opts this subtree into client-side rendering, which is why
 * the caller wraps it in <Suspense> — without that the whole static site would
 * be forced dynamic just to count pageviews.
 */
export function Analytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    captureUtm();
    initAnalytics();

    // One delegated listener instead of a client wrapper around every CTA:
    // most links into the app are server-rendered <a>s. Rewriting the href at
    // click time (capture phase, before the browser follows it) appends the
    // stored utm_* tags; middle-click is covered by auxclick.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || !a.href.startsWith(APP_URL)) return;
      a.href = withUtm(a.href);
      if (a.pathname.startsWith('/register')) {
        track('register_clicked', { placement: a.dataset.placement ?? a.textContent?.trim().slice(0, 40) });
      }
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onClick, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('auxclick', onClick, true);
    };
  }, []);

  useEffect(() => {
    const qs = searchParams.toString();
    // UTMs live in the query string, so it has to be part of the reported URL:
    // dropping it would make every campaign look like direct traffic.
    trackPageview(qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, searchParams]);

  return null;
}
