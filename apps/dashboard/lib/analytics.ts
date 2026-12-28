import posthog from 'posthog-js';
import { PLAN_PRICE } from './plans';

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
  resendPixelEvents();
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
  | 'carta_published'     // published the store's page  ← activation
  | 'wa_code_requested'   // asked for the code that links with a single phone
  | 'wa_connected'        // linked a WhatsApp number (optional)
  | 'checkout_started'    // opened the billing provider's checkout
  | 'subscribed';         // came back from checkout on a paid tier

export function track(event: AnalyticsEvent, props?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  metaPixel(event, props);
  if (!KEY) return;
  posthog.capture(event, props);
}

/* ── Meta Pixel: only the conversion events Facebook optimises on ───────────
 *
 * The marketing site carries the full Pixel. Here it is loaded lazily, on the
 * first conversion only, and with autoConfig off, so it never scrapes buttons
 * or form fields on screens that hold customers' data — it sees exactly the
 * events below and nothing else. Unset NEXT_PUBLIC_META_PIXEL_ID → no-op.
 */
const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID ?? '';
const ANNUAL_MONTHS_CHARGED = 10; // keep in step with apps/web/lib/plans.ts
const CHECKOUT_KEY = 'wabos_checkout';

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; push: unknown; loaded: boolean; version: string };

function fbq(...args: unknown[]): void {
  const w = window as unknown as { fbq?: Fbq; _fbq?: Fbq };
  if (!w.fbq) {
    const n = function (...a: unknown[]) { n.callMethod ? n.callMethod(...a) : n.queue.push(a); } as Fbq;
    n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
    w.fbq = n; w._fbq = n;
    const s = document.createElement('script');
    s.async = true; s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    // Loaded and still here two seconds later: what was waiting has been sent.
    s.onload = () => setTimeout(() => sessionStorage.removeItem(PENDING_KEY), 2000);
    document.head.appendChild(s);
    n('set', 'autoConfig', false, PIXEL_ID);
    n('init', PIXEL_ID);
  }
  w.fbq(...args);
}

// Signing up and paying both leave the page at once, before the Pixel's script
// has arrived, and the event died with the page: no ad ever got its sign-up.
// Each event is also written down, and the next page of the app sends it again.
const PENDING_KEY = 'wabos_pixel_pending';

function send(...args: unknown[]): void {
  const waiting = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? '[]') as unknown[];
  const loaded = Boolean((window as unknown as { fbq?: Fbq }).fbq?.callMethod);
  if (!loaded) sessionStorage.setItem(PENDING_KEY, JSON.stringify([...waiting, args]));
  fbq(...args);
}

function resendPixelEvents(): void {
  if (!PIXEL_ID || typeof window === 'undefined') return;
  try {
    const waiting = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? '[]') as unknown[][];
    sessionStorage.removeItem(PENDING_KEY); // one retry only: better a lost event than one counted ten times
    for (const args of waiting) fbq(...args);
  } catch { /* analytics must never break the app */ }
}

function checkoutValue(tier: unknown, interval: unknown): number | undefined {
  const m = PLAN_PRICE[String(tier)];
  if (!m) return undefined;
  return interval === 'year' ? m * ANNUAL_MONTHS_CHARGED : m;
}

function metaPixel(event: AnalyticsEvent, props?: Record<string, unknown>): void {
  if (!PIXEL_ID) return;
  try {
    if (event === 'register_done') send('track', 'CompleteRegistration', { currency: 'PEN', value: 0 });
    else if (event === 'carta_published') send('trackCustom', 'CartaPublished');
    else if (event === 'wa_connected') send('trackCustom', 'WhatsAppConnected');
    else if (event === 'checkout_started') {
      const value = checkoutValue(props?.tier, props?.interval);
      sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify({ tier: props?.tier, interval: props?.interval }));
      send('track', 'InitiateCheckout', value ? { currency: 'PEN', value } : { currency: 'PEN' });
    } else if (event === 'subscribed') {
      const c = JSON.parse(sessionStorage.getItem(CHECKOUT_KEY) ?? 'null') as { tier?: string; interval?: string } | null;
      sessionStorage.removeItem(CHECKOUT_KEY);
      const value = c ? checkoutValue(c.tier, c.interval) : undefined;
      send('track', 'Subscribe', value ? { currency: 'PEN', value, predicted_ltv: value } : { currency: 'PEN' });
    }
  } catch { /* analytics must never break the app */ }
}

export function trackPageview(path: string): void {
  if (!KEY || typeof window === 'undefined') return;
  posthog.capture('$pageview', { $current_url: window.location.origin + path });
}
