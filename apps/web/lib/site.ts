/** Where the logged-in dashboard lives. Override with NEXT_PUBLIC_APP_URL in prod. */
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
export const LOGIN_URL = `${APP_URL}/login`;
export const REGISTER_URL = `${APP_URL}/register`;
/** From the sales page: the app starts with products and a first sale, not with the carta. */
export const REGISTER_SHOP_URL = `${REGISTER_URL}?para=tienda`;

/** This marketing site's own origin — canonicals, sitemap, robots, JSON-LD. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://wabos.co').replace(/\/$/, '');

export const SUPPORT_EMAIL = 'support@wabos.co';

/**
 * The public demo number: a real WABOS tenant (a stocked demo store) that
 * anyone can message without signing up.
 *
 * This audience does not read landing pages or watch product videos — it texts
 * a number. Letting a prospect experience the AI answering *them*, in their own
 * WhatsApp, in about thirty seconds, is the strongest thing this site can do,
 * so the CTA sits in the hero next to "Empezar ahora".
 *
 * Digits only, country code included (a Peruvian mobile is 51 + 9 digits).
 * Unset → every demo CTA disappears rather than linking somewhere broken, so
 * the site is safe to deploy before the demo number exists.
 */
const DEMO_WA_PHONE = (process.env.NEXT_PUBLIC_DEMO_WA_PHONE ?? '').replace(/\D/g, '');

/** Opens the chat pre-typed, so the visitor only has to hit send. */
const DEMO_WA_MESSAGE = 'Hola, quiero probar cómo responde el empleado IA de WABOS 👋';

export const DEMO_WA_URL = DEMO_WA_PHONE
  ? `https://wa.me/${DEMO_WA_PHONE}?text=${encodeURIComponent(DEMO_WA_MESSAGE)}`
  : null;

export const NAV_LINKS = [
  { href: '/features', label: 'Producto' },
  { href: '/pricing', label: 'Precios' },
  { href: '/about', label: 'Nosotros' },
] as const;

export const FOOTER_SECTIONS = [
  {
    title: 'Producto',
    links: [
      { href: '/features', label: 'Funciones' },
      { href: '/pricing', label: 'Precios' },
      { href: '/ventas', label: 'Ventas y ganancia' },
      { href: '/features#carta', label: 'Carta digital' },
      { href: '/features#ia', label: 'Empleado IA' },
      { href: '/features#cobros', label: 'Cobros verificados' },
    ],
  },
  {
    title: 'Capacidades',
    links: [
      { href: '/features#pos', label: 'Punto de venta' },
      { href: '/features#analitica', label: 'Analítica' },
      { href: '/features#catalogo', label: 'Catálogo' },
      { href: '/features#crm', label: 'CRM' },
      { href: '/features#campanas', label: 'Campañas' },
    ],
  },
  {
    title: 'Empresa',
    links: [
      { href: '/about', label: 'Nosotros' },
      { href: '/contacto', label: 'Contacto' },
      { href: '/legal/privacidad', label: 'Privacidad' },
      { href: '/legal/terminos', label: 'Términos' },
    ],
  },
] as const;
