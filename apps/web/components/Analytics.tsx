'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { initAnalytics, trackPageview } from '@/lib/analytics';

/**
 * Boots PostHog and reports one pageview per App Router navigation.
 *
 * useSearchParams() opts this subtree into client-side rendering, which is why
 * the caller wraps it in <Suspense> — without that the whole static site would
 * be forced dynamic just to count pageviews.
 */
export function Analytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => { initAnalytics(); }, []);

  useEffect(() => {
    const qs = searchParams.toString();
    // UTMs live in the query string, so it has to be part of the reported URL:
    // dropping it would make every campaign look like direct traffic.
    trackPageview(qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, searchParams]);

  return null;
}
