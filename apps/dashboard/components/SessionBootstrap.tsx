'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { captureAttribution } from '@/lib/attribution';
import { initAnalytics, trackPageview } from '@/lib/analytics';

/**
 * Session bootstrap: snapshots first-touch attribution and starts analytics.
 *
 * Mounted in the root layout rather than on /register because document.referrer
 * only survives the first document load — by the time a visitor has browsed to
 * the signup form it is gone. Renders nothing.
 */
export function SessionBootstrap() {
  const pathname = usePathname();

  useEffect(() => {
    captureAttribution();
    initAnalytics();
  }, []);

  // The app is behind a login and full of per-conversation routes, so paths are
  // reported as-is with no query string — ids and tokens do not belong in
  // analytics.
  useEffect(() => { trackPageview(pathname); }, [pathname]);

  return null;
}
