import posthog from 'posthog-js';

/**
 * Product analytics — the app half of the acquisition funnel.
 *
 * A deliberate copy of apps/web/lib/analytics.ts rather than a shared package:
 * there is no packages/ workspace, the file is small, and the two apps ship
 * separately. The event union is the contract — keep both copies identical so
 * one PostHog funnel spans the marketing site and the app.
 *
 * Counts here are for the steps between landing and activation. Everything
 * from "connected WhatsApp" onward also exists server-side in the admin console
 * (getAdminOverview's `funnel`), and that copy is authoritative — it survives
 * ad-blockers. Treat these events as the shape of the funnel, not the truth of
 * it.
 *
 * Unset key → every call here is a no-op. That is the normal state until a
 * PostHog project exists, and the site must never break because of it.
 */

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY ?? '';
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';

export const analyticsEnabled = Boolean(KEY);

let started = false;

export function initAnalytics(): void {
  if (!KEY || started || typeof window === 'undefined') return;
  started = true;
  posthog.init(KEY, {
    api_host: HOST,
    // Pageviews are sent by hand from a route-change listener: this is an App
    // Router SPA, so PostHog's own automatic pageview only ever fires once.
    capture_pageview: false,
    capture_pageleave: true,
    persistence: 'localStorage+cookie',
  });
}

/** One funnel step. Keep the names in sync with the marketing site's copy. */
export type AnalyticsEvent =
  | 'demo_clicked'        // tapped "Pruébalo en WhatsApp" (marketing site)
  | 'register_started'    // submitted the signup form
  | 'register_done'       // account + business created
  | 'wa_connected'        // linked a WhatsApp number  ← activation
  | 'checkout_started'    // opened the billing provider's checkout
  | 'subscribed';         // came back from checkout on a paid tier

export function track(event: AnalyticsEvent, props?: Record<string, unknown>): void {
  if (!KEY || typeof window === 'undefined') return;
  posthog.capture(event, props);
}

export function trackPageview(path: string): void {
  if (!KEY || typeof window === 'undefined') return;
  posthog.capture('$pageview', { $current_url: window.location.origin + path });
}
