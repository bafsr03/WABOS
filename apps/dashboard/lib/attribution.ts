/**
 * First-touch signup attribution.
 *
 * The engine stores utm_* / referrer / landing_path on the business row at
 * creation (migration 0017) so the admin console can say where a customer came
 * from. This module is the browser half: it snapshots the acquisition context
 * on the session's FIRST load and keeps it until the signup form is submitted,
 * which may be several navigations later.
 *
 * Two details that make it "first-touch" rather than "whatever was in the URL
 * when they happened to sign up":
 *   - It writes once per session and never overwrites. A visitor who arrives
 *     from Instagram and later clicks an internal link is still credited to
 *     Instagram.
 *   - document.referrer is only meaningful on the first document load of a
 *     session, so capture() must run from the root layout, not from the form.
 *
 * sessionStorage (not localStorage) on purpose: attribution belongs to this
 * visit. Everything degrades to "no attribution" in private mode, which the
 * engine treats exactly like direct traffic.
 */

const KEY = 'wabos_attribution';

const FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

export interface Attribution {
  utm_source?: string; utm_medium?: string; utm_campaign?: string;
  utm_content?: string; utm_term?: string;
  referrer?: string; landing_path?: string;
}

/** Values end up in an admin table and a GROUP BY — keep them short and clean. */
const MAX_LEN = 200;
const clean = (v: string | null | undefined): string | undefined => {
  const t = (v ?? '').trim();
  return t ? t.slice(0, MAX_LEN) : undefined;
};

/**
 * Snapshot the acquisition context, once per session. Safe to call on every
 * mount — subsequent calls are no-ops.
 */
export function captureAttribution(): void {
  if (typeof window === 'undefined') return;
  try {
    if (sessionStorage.getItem(KEY)) return;

    const params = new URLSearchParams(window.location.search);
    const attribution: Attribution = {};
    for (const f of FIELDS) {
      const v = clean(params.get(f));
      if (v) attribution[f] = v;
    }

    // Only external referrers are worth recording; our own pages are noise.
    const ref = clean(document.referrer);
    if (ref && !ref.startsWith(window.location.origin)) attribution.referrer = ref;

    attribution.landing_path = clean(window.location.pathname);

    sessionStorage.setItem(KEY, JSON.stringify(attribution));
  } catch { /* private mode — this visit is simply unattributed */ }
}

/** The captured context, or undefined when there is nothing to report. */
export function getAttribution(): Attribution | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Attribution;
    return Object.keys(parsed).length ? parsed : undefined;
  } catch {
    return undefined;
  }
}
