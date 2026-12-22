import posthog from 'posthog-js';

/**
 * Marketing-site analytics: PostHog for the funnel, Meta Pixel for Facebook.
 *
 * Everything from "connected WhatsApp" onward is visible server-side in the
 * admin console (getAdminOverview's `funnel`), and that data is better. What
 * the server cannot see is the top of the funnel — who reached the page, who
 * watched the film, who tapped through — which is what this covers.
 *
 * Both are opt-in by env: unset key → every call here is a no-op, and the site
 * must never break because of it.
 */

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY ?? '';
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';
export const META_PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID ?? '').replace(/\D/g, '');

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

/** One funnel step. Keep the names in sync with the dashboard's copy of this file. */
export type AnalyticsEvent =
  | 'demo_clicked'        // tapped "Pruébalo en WhatsApp" (marketing site)
  | 'register_clicked'    // tapped a link into app.wabos.co/register (marketing site)
  | 'film_unmute'         // turned the sound on in a film (marketing site)
  | 'film_complete'       // watched a film to the end (marketing site)
  | 'register_started'    // submitted the signup form
  | 'register_done'       // account + business created
  | 'wa_connected'        // linked a WhatsApp number  ← activation
  | 'checkout_started'    // opened the billing provider's checkout
  | 'subscribed';         // came back from checkout on a paid tier

/**
 * The same steps, in Meta's vocabulary. Standard events are what Ads Manager
 * can optimise for and build audiences from; the rest go as custom events.
 */
const PIXEL_EVENT: Partial<Record<AnalyticsEvent, { name: string; custom?: boolean }>> = {
  demo_clicked: { name: 'Contact' },
  register_clicked: { name: 'Lead' },
  film_unmute: { name: 'FilmUnmute', custom: true },
  film_complete: { name: 'FilmComplete', custom: true },
};

type Fbq = (cmd: string, name: string, props?: Record<string, unknown>) => void;

export function pixel(name: string, props?: Record<string, unknown>, custom = false): void {
  if (!META_PIXEL_ID || typeof window === 'undefined') return;
  const fbq = (window as unknown as { fbq?: Fbq }).fbq;
  fbq?.(custom ? 'trackCustom' : 'track', name, props);
}

export function track(event: AnalyticsEvent, props?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  if (KEY) posthog.capture(event, props);
  const p = PIXEL_EVENT[event];
  if (p) pixel(p.name, props, p.custom);
}

export function trackPageview(path: string): void {
  if (typeof window === 'undefined') return;
  if (KEY) posthog.capture('$pageview', { $current_url: window.location.origin + path });
  // The Pixel's own snippet sends the first PageView; later App Router
  // navigations have to be reported by hand.
  pixel('PageView');
  if (path.startsWith('/pricing')) pixel('ViewContent', { content_name: 'pricing' });
}
