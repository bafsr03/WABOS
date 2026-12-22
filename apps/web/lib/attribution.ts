/**
 * Carries the visitor's first-touch campaign tags from wabos.co into the app.
 *
 * The dashboard records utm_* on the business at signup (migration 0017), but
 * it only sees what is in ITS OWN first URL. Facebook sends people to
 * wabos.co?utm_source=facebook&…; without this, the hop to
 * app.wabos.co/register drops the tags and every ad signup looks like direct
 * traffic. So: snapshot the tags on the first page of the visit, and append
 * them to every link into the app when it is clicked.
 *
 * No tags but an external referrer (a shared link on Facebook, a Google
 * result) → derive a source from the referrer so organic traffic isn't lost
 * either. sessionStorage: attribution belongs to this visit.
 */

const KEY = 'wabos_utm';
const FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
type Utm = Partial<Record<(typeof FIELDS)[number], string>>;

const clean = (v: string | null) => (v ?? '').trim().slice(0, 200) || undefined;

function fromReferrer(ref: string): Utm | undefined {
  try {
    const host = new URL(ref).hostname.replace(/^(www|m|l|lm)\./, '');
    if (!host || host === window.location.hostname) return undefined;
    const source =
      /facebook\.com|fb\.com|fb\.me/.test(host) ? 'facebook'
      : /instagram\.com/.test(host) ? 'instagram'
      : /google\./.test(host) ? 'google'
      : /tiktok\.com/.test(host) ? 'tiktok'
      : /whatsapp\.com|wa\.me/.test(host) ? 'whatsapp'
      : host;
    return { utm_source: source, utm_medium: 'referral' };
  } catch {
    return undefined;
  }
}

export function captureUtm(): void {
  if (typeof window === 'undefined') return;
  try {
    if (sessionStorage.getItem(KEY)) return;
    const params = new URLSearchParams(window.location.search);
    let utm: Utm = {};
    for (const f of FIELDS) {
      const v = clean(params.get(f));
      if (v) utm[f] = v;
    }
    // A Facebook ad click always carries fbclid, even when the advertiser
    // forgot the URL parameters.
    if (!utm.utm_source && params.get('fbclid')) utm = { utm_source: 'facebook', utm_medium: 'paid_social' };
    if (!utm.utm_source && document.referrer) utm = fromReferrer(document.referrer) ?? {};
    sessionStorage.setItem(KEY, JSON.stringify(utm));
  } catch { /* private mode: this visit goes unattributed */ }
}

/** `href` with the stored tags appended (never overwriting tags already on it). */
export function withUtm(href: string): string {
  try {
    const utm = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Utm;
    const url = new URL(href);
    for (const [k, v] of Object.entries(utm)) {
      if (v && !url.searchParams.has(k)) url.searchParams.set(k, v);
    }
    return url.toString();
  } catch {
    return href;
  }
}
