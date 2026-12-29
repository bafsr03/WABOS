/**
 * Single source of truth for what we advertise.
 *
 * Every number here mirrors apps/engine/src/modules/entitlements.ts (LIMITS,
 * ~line 26) and MUST be changed in lockstep with it. The old pricing page kept
 * a hand-maintained parallel array that drifted into advertising features the
 * product never had (seats, appointments, pipelines, retention tiers) — hence
 * one shared array here, consumed by the cards, the comparison table AND the
 * Offer JSON-LD, so the visible price and the structured data cannot diverge.
 *
 * New signups land on the engine's `free` tier, which has no expiry. It is not
 * in PLANS (nothing to check out) but it is shown: FREE below.
 */

export const FREE = { contacts: 100, products: 20, aiMessages: 200 };

/** A year in one payment: 5% less, in whole soles. Same rule as the engine's yearPrice (manual-plans.ts). */
export const yearPrice = (monthly: number) => Math.floor(monthly * 12 * 95 / 100);

export interface Plan {
  id: 'basico' | 'avanzado' | 'pro' | 'enterprise';
  name: string;
  /** Monthly price in PEN. */
  monthly: number;
  /** Show "Desde" before the price (enterprise is quoted, not fixed). */
  from?: boolean;
  blurb: string;
  popular?: boolean;
  cta: string;
  /** null = ilimitado */
  contacts: number | null;
  agents: number | null;
  products: number | null;
  aiMessages: number | null;
  numbers: number | null;
  /** The gated feature — GATED_FEATURES = ['style_analysis']. */
  styleAnalysis: boolean;
  /** Extras that are true but not a numeric limit. */
  extras: string[];
}

export const PLANS: Plan[] = [
  {
    id: 'basico',
    name: 'Básico',
    monthly: 39,
    blurb: 'Para el negocio que ya recibe pedidos.',
    cta: 'Empezar',
    contacts: 1000, agents: 1, products: 200, aiMessages: 1000, numbers: 1,
    styleAnalysis: false,
    extras: ['Carta digital sin la marca de WABOS', 'Pedidos, punto de venta y caja', 'Cobros verificados'],
  },
  {
    id: 'avanzado',
    name: 'Avanzado',
    monthly: 79,
    popular: true,
    blurb: 'Para negocios que ya venden por WhatsApp.',
    cta: 'Empezar',
    contacts: 5000, agents: 3, products: 1000, aiMessages: 3000, numbers: 1,
    styleAnalysis: true,
    // Extras must not restate a limit row above them, or the card reads twice.
    extras: ['Todo lo de Básico', 'ADN de voz: la IA aprende cómo escribes'],
  },
  {
    id: 'pro',
    name: 'Pro',
    monthly: 139,
    blurb: 'Para operaciones con volumen real.',
    cta: 'Empezar',
    contacts: 20000, agents: 5, products: 5000, aiMessages: 6000, numbers: 1,
    styleAnalysis: true,
    // No "soporte prioritario" here: there is no support-tier logic in the
    // product, and it isn't a commitment we can assert on the customer's behalf.
    extras: ['Todo lo de Avanzado', 'Un segundo número a pedido (escríbenos y lo coordinamos)'],
  },
  {
    id: 'enterprise',
    name: 'Empresarial',
    monthly: 379,
    from: true,
    blurb: 'Varias sucursales o requisitos a medida.',
    cta: 'Hablemos',
    contacts: null, agents: null, products: null, aiMessages: null, numbers: null,
    styleAnalysis: true,
    extras: ['Todo sin límites', 'Límites a tu medida', 'Configuración acompañada'],
  },
];


const num = (v: number | null) => (v === null ? 'Ilimitado' : v.toLocaleString('es-PE'));

/**
 * Comparison rows derived from PLANS — never hand-maintained.
 * Volume rows first, then the gated features, then everything that is
 * included in every plan (which is the actual story: we gate scale, not features).
 */
export const COMPARE_LIMITS: { label: string; get: (p: Plan) => string }[] = [
  { label: 'Contactos (CRM)', get: (p) => num(p.contacts) },
  { label: 'Agentes IA', get: (p) => num(p.agents) },
  { label: 'Productos en catálogo', get: (p) => num(p.products) },
  { label: 'Respuestas IA / mes', get: (p) => num(p.aiMessages) },
  { label: 'Números de WhatsApp', get: (p) => num(p.numbers) },
];

export const COMPARE_GATED: { label: string; get: (p: Plan) => boolean }[] = [
  { label: 'ADN de voz (la IA aprende tu estilo)', get: (p) => p.styleAnalysis },
];

/** True on every tier. Listed explicitly so nobody wonders what's missing. */
export const INCLUDED_EVERYWHERE = [
  'Carta digital con tu logo, tus colores, enlace y QR',
  'Pantalla de pedidos con delivery o recojo',
  'Inbox de WhatsApp en tiempo real',
  'Empleado IA con tu catálogo y tus FAQs',
  'Verificación de comprobantes Yape / Plin',
  'Recordatorios de cobro automáticos',
  'Punto de venta y caja',
  'Analítica con ganancia neta real',
  'Catálogo con importación CSV',
  'Campañas con espaciado anti-bloqueo',
  'Base de conocimiento',
  'Cierre de día por WhatsApp',
  'Copias de seguridad automáticas',
  'App instalable (PWA) con notificaciones',
];
