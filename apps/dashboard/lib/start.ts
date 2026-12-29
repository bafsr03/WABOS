// What a new account should do first. wabos.co/ventas sends people here with
// ?para=tienda: they came for sales and profit, so they start with products and
// a first sale instead of the carta. sessionStorage, because Google's sign-in
// leaves the page and comes back in the same tab.
const KEY = 'wabos_para';

/** Call on /register. True when this visit came for sales. */
export function rememberStart(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('para') === 'tienda') sessionStorage.setItem(KEY, 'tienda');
    return sessionStorage.getItem(KEY) === 'tienda';
  } catch { return false; }
}

export function startUrl(): string {
  try { return sessionStorage.getItem(KEY) === 'tienda' ? '/start?para=tienda' : '/start'; } catch { return '/start'; }
}
