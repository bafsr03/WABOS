import { notifyOwner, queueNotice } from '../modules/owner-notices.js';
import { activateManualPlan, MANUAL_TIERS } from '../modules/manual-plans.js';
import { eraseContact } from '../modules/reset.js';
import { isAllowedModel } from '../ai/pricing.js';
import { cancelIfSubscribed } from '../modules/billing/index.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import QRCode from 'qrcode';
import { z } from 'zod';
import './zod-es.js'; // Spanish validation messages (side effect: sets zod's global error map)
import { config } from '../config.js';
import { logger } from '../logger.js';
import { bus, type WabosEvent } from '../events.js';
import { one, many, none, getAllSettings, getSetting, setSetting } from '../db/index.js';
import { DEFAULT_BUSINESS_ID, runWithBusiness, currentBusinessId } from '../context.js';
import { registerUser, loginUser, loginWithGoogle, deleteAccount, verifyToken, resolveBusinessForUser, getUser, listUserBusinesses, createBusinessForUser, requestPasswordReset, resetPassword, changePassword } from '../modules/auth.js';
import { sendPasswordReset } from '../modules/mailer.js';
import { waState, waLogout, waChangeNumber, waSessionOpen, waSessionClose, waPurge, waPairWithCode } from '../wa/state.js';
import { registerInternalRoutes } from '../wa/internal-routes.js';
import { runsWhatsapp } from '../roles.js';
import { sendText } from '../wa/outbound.js';
import { isAiAvailable } from '../ai/employee.js';
import {
  listConversations, listMessages, getConversation,
  setConversationMode, markConversationRead, upsertContactByJid, getOrCreateConversation,
} from '../modules/store.js';
import { createBroadcast, getBroadcast, listBroadcasts } from '../modules/broadcasts.js';
import { listAgents, getAgent, createAgent, updateAgent, deleteAgent, setConversationAgent } from '../modules/agents.js';
import {
  listCollections, createCollection, updateCollection, deleteCollection,
  listDocuments, createDocument, updateDocument, deleteDocument,
} from '../modules/knowledge.js';
import {
  createCharge, getCharge, listCharges, setChargeStatus,
  listReceipts, getMedia, getReceipt,
} from '../modules/charges.js';
import { approveReceipt, rejectReceipt, rekickPendingReceipts } from '../workers/receipt-verifier.js';
import { remindNow } from '../workers/collections.js';
import { insertNotification, listNotifications } from '../modules/payment-notifications.js';
import { testImapConnection } from '../workers/payment-email-poller.js';
import { getAnalytics } from '../modules/analytics.js';
import { createSale, voidSale, deleteSale, listSales, getDaySummary, getSalesSettings, attachSaleItems } from '../modules/sales.js';
import { listSalesHistory, getSalesHistorySummary } from '../modules/sales-history.js';
import {
  addCashMovement, listCashMovements, getCashPosition,
  getCashSession, suggestOpening, openCashDay, closeCashDay, reopenCashDay,
} from '../modules/ledger.js';
import { composeDigest } from '../modules/digest.js';
import { sendDigestNow } from '../workers/digest.js';
import { runBackup, latestBackup } from '../workers/backup.js';
import { saveSubscription, removeSubscription, isPushConfigured, vapidPublicKey, saveDeviceToken, removeDeviceToken } from '../modules/push.js';
import { getPaymentSettings } from '../modules/charges.js';
import { featureFlags, getPlanTier, isFeatureEnabled, assertWithinLimit, getAiUsage, isAiSpendWithinLimit } from '../modules/entitlements.js';
import { isAdminUser, getAdminOverview, setCartaBlocked } from '../modules/admin.js';
import { confirmFlowPayment } from '../modules/billing/flow.js';
import { autoRenewStatus, startAutoRenew, finishAutoRenew, stopAutoRenew } from '../modules/billing/flow-renewals.js';
import { createCheckoutSession, createPortalSession, handleWebhook, isBillingAvailable, changePlan, cancelSubscription, resumeSubscription, syncSubscriptionFromProvider } from '../modules/billing/index.js';
import { startAgentTest, sendTestMessage, deleteTestConversation, sendTestReceipt, injectTestNotification, simulateOwnerReply, NOT_A_TEST, AI_UNAVAILABLE, AI_FAILED } from '../modules/agent-testing.js';
import {
  createStyleAnalysis, getStyleAnalysis, getLatestStyleAnalysis,
  hasActiveStyleAnalysis, applyStyleProfile,
} from '../modules/style.js';
import { isAnalyzerAvailable } from '../ai/style-analyzer.js';
import { isIdentifierAvailable, identifyProduct, type CatalogEntry } from '../ai/product-identifier.js';
import { recordAiUsage } from '../modules/usage.js';
import {
  createImport, getLatestImport, getActiveImport, stopImport, startOnDemandBackfill,
} from '../modules/history-import.js';
import { mediaAbsolutePath } from '../wa/media.js';
import { templateCsv, importProductsCsv, PRODUCT_CSV_COLUMNS } from '../modules/products-csv.js';
import {
  adjustStock, logStockMovement, listStockMovements, listLowStock, getInventorySummary,
  createStockEntry, voidStockEntry, listStockEntries, getStockEntry,
} from '../modules/inventory.js';
import { getKardex, getRestockInsights, setMinStock } from '../modules/kardex.js';
import { suggestSku, findSkuOwner, type SkuProduct } from '../modules/sku.js';
import {
  CartaError, cartaInput, cartaTexts, cartaProductInput, getCarta, getPublicCarta, getPublicCartaLogo,
  isCartaPublished, saveCarta, saveCartaProduct,
} from '../modules/carta.js';
import { LOGO_RE, brandInput, getBrand, saveBrand, setBrandImage } from '../modules/brand.js';
import {
  OrderError, orderInput, registerOrder, confirmOrder, listOrders, countNewOrders, acceptOrder, payOrder, finishOrder, cancelOrder,
  cancelOrderOfCharge, deleteOrder,
} from '../modules/carta-orders.js';
import { pricesFor, yearPrice } from '../modules/manual-plans.js';
import { accountInput, disconnectSunat, getSaleSunat, getSunatAccount, issueDocument, issueInput, refreshDocument, saveSunatAccount, voidDocument } from '../modules/sunat.js';
import { DocumentError, getDocumentProfile, saveDocumentProfile, getSaleDocument, saveSaleDocument, profileInput, documentInput } from '../modules/documents.js';
import { isStorageConfigured, uploadProductImage, uploadImage } from '../modules/storage.js';
import { safeEqual, clientIp, csvCell, safeMediaType } from '../security/index.js';
import { RateLimiter, TOO_MANY } from '../security/rate-limit.js';
import { role } from '../roles.js';
import fs from 'node:fs';

/**
 * What a 500 may tell the client. Our own thrown messages are written for the
 * owner and stay; anything from underneath — Postgres (SQL, constraint and
 * column names), Node system calls (file paths, internal host:port), HTTP
 * clients such as the Anthropic SDK — is logged with a ref and replaced.
 */
export function publicErrorMessage(err: unknown): string {
  const e = err as any;
  if (!(err instanceof Error)) return 'Error interno';
  const fromBelow = typeof e.routine === 'string' || typeof e.severity === 'string' // pg
    || typeof e.syscall === 'string' || typeof e.errno === 'number'               // node system error
    || e.headers !== undefined || typeof e.status === 'number'                     // HTTP client errors
    || err.name !== 'Error';                                                       // TypeError, ZodError, SDK classes…
  if (fromBelow) return 'Error interno';
  if (/(\/[\w.-]+){2,}|\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b|\b(SELECT|INSERT|UPDATE|DELETE)\b/.test(err.message)) return 'Error interno';
  return err.message.slice(0, 300);
}

/** The dashboard's «Generar» button makes 32 hex characters. */
const MIN_WEBHOOK_SECRET = 24;

const contactHits = new Map<string, number[]>();
let contactGlobal: number[] = [];
const CONTACT_WINDOW = 60 * 60_000;
const CONTACT_PER_IP = 5;
const CONTACT_GLOBAL = 50;

/** Second line of defence — the web tier limits too, but must not be trusted. */
function contactRateLimited(ip: string): boolean {
  const now = Date.now();
  contactGlobal = contactGlobal.filter((t) => now - t < CONTACT_WINDOW);
  if (contactGlobal.length >= CONTACT_GLOBAL) return true;

  const seen = (contactHits.get(ip) ?? []).filter((t) => now - t < CONTACT_WINDOW);
  if (seen.length >= CONTACT_PER_IP) { contactHits.set(ip, seen); return true; }

  seen.push(now);
  contactHits.set(ip, seen);
  contactGlobal.push(now);
  if (contactHits.size > 5000) {
    for (const [k, v] of contactHits) if (!v.some((t) => now - t < CONTACT_WINDOW)) contactHits.delete(k);
  }
  return false;
}

/**
 * The only /api routes reachable without a session. Exact route patterns —
 * anything not listed here requires a valid bearer token.
 *   - auth entry points (register/login/google/forgot/reset),
 *   - webhooks, which authenticate with their own secret or signature,
 *   - the marketing contact form (tenant-less, rate-limited on its own),
 *   - the carta digital, which is public by design: it shows only what a published
 *     carta shows (modules/carta.ts) and takes orders (modules/carta-orders.ts).
 */
const PUBLIC_API_ROUTES = new Set([
  '/api/up',
  '/api/auth/register',
  '/api/auth/login',
  '/api/auth/google',
  '/api/auth/forgot',
  '/api/auth/reset',
  '/api/webhooks/payment',
  '/api/webhooks/billing',
  '/api/webhooks/flow',
  '/api/billing/flow/return',
  '/api/billing/flow/linked',
  '/api/public/contact',
  '/api/public/carta/:slug',
  '/api/public/carta/:slug/logo',
  '/api/public/carta/:slug/orders',
]);

/**
 * CORS allow-list. ALLOWED_ORIGIN (comma-separated) wins; without it production
 * falls back to the dashboard's own origin instead of reflecting any origin.
 * Auth is a bearer header, not a cookie, so this is defence in depth — but an
 * unset variable must not quietly mean "every website".
 */
export function corsOrigin(env: NodeJS.ProcessEnv = process.env): string | string[] | boolean {
  const list = config.allowedOrigin.split(',').map((o) => o.trim()).filter(Boolean);
  if (list.length) return list.length === 1 ? list[0] : list;
  if (env.NODE_ENV !== 'production') return true;
  try { return new URL(config.dashboardUrl).origin; } catch { return false; }
}

/** Path part of a raw URL, percent-decoded (best effort) — only used for 404s. */
function decodedPath(url: string): string {
  const path = url.split('?')[0];
  try { return decodeURIComponent(path); } catch { return path; }
}

// Builds the fully-wired Fastify instance WITHOUT binding a port, so tests can
// drive it via app.inject(). startApi() below is the production entrypoint.
// Everything a tenant types that ends up in a prompt is paid for by us.
const MAX_AI_TEXT = 20_000;
const MAX_FREE_WORKSPACES = 3;

export async function buildApi() {
  // 12 MB body limit: a 5 MB product image base64-encodes to ~6.7 MB, plus CSV
  // imports. Default is 1 MB, which those would exceed.
  const app = Fastify({ logger: false, bodyLimit: 12 * 1024 * 1024 });
  // ...but only for signed-in callers. Anonymous routes (login, webhooks, the
  // contact form) take small JSON, and a 12 MB body anyone can send is a cheap
  // way to tie up the parser. Must be added before any route is registered.
  app.addHook('onRoute', (opts) => {
    if (PUBLIC_API_ROUTES.has(opts.url) && opts.bodyLimit === undefined) opts.bodyLimit = 256 * 1024;
  });
  // Production locks the origin to the dashboard URL; dev leaves it permissive.
  await app.register(cors, { origin: corsOrigin() });
  await app.register(websocket);

  // The whatsapp backend exposes an internal, key-gated surface (send + session
  // control) that the store backend calls over the Docker network. Only the
  // split whatsapp role needs it: in ROLE=all the store code takes the local
  // path, so mounting it there would only add an unused way to send WhatsApp
  // messages from any tenant's number.
  if (role === 'whatsapp') registerInternalRoutes(app);

  // Parse JSON as usual but keep the raw bytes on the request — the billing
  // webhook needs the exact payload to verify its signature.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    (req as any).rawBody = body;
    const text = (body as Buffer).toString('utf8');
    try {
      done(null, text.length ? JSON.parse(text) : {});
    } catch (err) {
      done(err as Error);
    }
  });

  // ---- auth ----------------------------------------------------------------
  // Callback-style hook so we can bind the tenant with als.run(store, done):
  // calling Fastify's `done` INSIDE runWithBusiness makes the whole downstream
  // request (all route handlers) inherit the AsyncLocalStorage context. (enterWith
  // from an async hook does NOT propagate to the handler.)
  //
  // The decision is made on the MATCHED ROUTE PATTERN, never on the raw URL.
  // The router percent-decodes paths, so `/%61pi/products` runs the
  // `/api/products` handler while `req.url` does not start with `/api/` — a
  // raw-URL prefix check skipped authentication for it entirely (and the
  // handler then ran as the default business). Unmatched URLs have no route
  // pattern; under /api they still answer 401 to anonymous callers (so the
  // route list can't be probed), then Fastify's 404 once authenticated.
  app.addHook('onRequest', (req, reply, done) => {
    const route = req.routeOptions?.url ?? (decodedPath(req.url).startsWith('/api/') ? '/api/*unmatched' : '');
    if (!route.startsWith('/api/')) return done(); // /ws and /internal/* authenticate themselves
    if (PUBLIC_API_ROUTES.has(route)) return done();

    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';

    // Legacy bypass: the static dashboard token maps to the original business
    // (STAND 120), so its existing session keeps working post-cutover. An unset
    // DASHBOARD_TOKEN disables it (safeEqual never matches an empty secret).
    if (safeEqual(token, config.dashboardToken)) {
      return runWithBusiness(DEFAULT_BUSINESS_ID, done);
    }

    // Otherwise it's a user JWT → resolve the acting business from membership.
    (async () => {
      const uid = token ? await verifyToken(token) : null;
      if (!uid) { reply.code(401).send({ error: 'Unauthorized' }); return; }
      const requested = req.headers['x-business-id'] ? Number(req.headers['x-business-id']) : undefined;
      const businessId = await resolveBusinessForUser(uid, requested);
      if (!businessId) { reply.code(403).send({ error: 'No tienes acceso a este negocio', code: 'NOT_A_MEMBER' }); return; }
      (req as any).uid = uid;
      runWithBusiness(businessId, done);
    })().catch(done);
  });

  // ---- public (unauthenticated) routes ---------------------------------------
  // Carta digital, read by apps/web over the internal network. 404 covers every
  // "not visible" case, so an unpublished carta can't be told from a missing one.
  const previewOf = (req: any) => (typeof req.query?.preview === 'string' ? req.query.preview : '');
  app.get('/api/public/carta/:slug', async (req, reply) => {
    const carta = await getPublicCarta((req.params as any).slug, previewOf(req));
    return carta ?? reply.code(404).send({ error: 'Carta no encontrada' });
  });
  app.get('/api/public/carta/:slug/logo', async (req, reply) => {
    const logo = await getPublicCartaLogo((req.params as any).slug, previewOf(req));
    if (!logo) return reply.code(404).send({ error: 'Logo no encontrado' });
    return reply.header('Content-Type', logo.type).send(logo.data);
  });

  // Contact form on wabos.co. The marketing site forwards to this over the
  // internal network; it is NOT called by a browser (the engine's CORS is locked
  // to the dashboard origin).
  app.post('/api/public/contact', async (req, reply) => {
    if (config.contactSecret && req.headers['x-wabos-contact'] !== config.contactSecret) {
      return reply.code(401).send({ error: 'Unauthorized' });
    }

    const ip = clientIp(req);
    if (contactRateLimited(ip)) {
      return reply.code(429).send({ error: 'Demasiados intentos' });
    }

    const body = z.object({
      nombre: z.string().trim().min(2).max(80),
      email: z.string().trim().email().max(160),
      mensaje: z.string().trim().min(10).max(2000),
      negocio: z.string().trim().max(120).optional().default(''),
      telefono: z.string().trim().max(30).optional().default(''),
    }).parse(req.body);

    const lines = [
      `Nombre: ${body.nombre}`,
      `Correo: ${body.email}`,
      body.negocio ? `Negocio: ${body.negocio}` : null,
      body.telefono ? `Teléfono: ${body.telefono}` : null,
      '',
      body.mensaje,
    ].filter(Boolean).join('\n');

    // Saved before answering; ops/watchdog.sh emails it to the owner within a
    // minute. If it can't be saved the visitor sees an error, never a false "sent".
    await queueNotice(`Mensaje desde wabos.co\n\n${lines}`);
    return { ok: true };
  });

  // ---- abuse limits ---------------------------------------------------------
  // Per buildApi() so each test app starts clean. Keys are the client IP
  // (security/clientIp) and, where an account is named, the email too — IP
  // headers can be forged by a client that reaches the engine directly, the
  // per-account counter cannot. Login and webhooks count FAILURES only.
  const limits = {
    // Per-IP limits are loose on purpose: Peruvian mobile carriers put many
    // subscribers behind one CGNAT address. The per-account limits are tight.
    loginIp: new RateLimiter(60, 15 * 60_000),
    loginEmail: new RateLimiter(10, 15 * 60_000),
    register: new RateLimiter(30, 60 * 60_000),
    google: new RateLimiter(60, 15 * 60_000),
    forgotIp: new RateLimiter(30, 60 * 60_000),
    forgotEmail: new RateLimiter(3, 60 * 60_000),
    reset: new RateLimiter(20, 15 * 60_000),
    changePassword: new RateLimiter(10, 15 * 60_000),
    webhookFail: new RateLimiter(20, 15 * 60_000),
    // Each code makes WhatsApp notify that phone: nobody may be pestered with them.
    pairBiz: new RateLimiter(8, 60 * 60_000),
    pairPhone: new RateLimiter(8, 60 * 60_000),
    // AI-spending endpoints, per business (they also check the spend ceiling).
    aiTest: new RateLimiter(120, 60 * 60_000),
    aiVision: new RateLimiter(600, 60 * 60_000),
  };
  const tooMany = (reply: any, limiter: RateLimiter, key: string) =>
    reply.code(429).header('Retry-After', String(limiter.retryAfter(key))).send({ error: TOO_MANY });
  const AI_SPEND_REACHED = 'Llegaste al límite de uso de IA de tu plan este mes.';

  // The page registers the order as the customer leaves for WhatsApp. With a
  // linked number nobody is told until the message arrives; without one the
  // order goes straight to the Pedidos screen.
  const orderLimit = new RateLimiter(40, 10 * 60_000);
  app.post('/api/public/carta/:slug/orders', async (req, reply) => {
    if (orderLimit.hit(clientIp(req))) return reply.code(429).send({ error: TOO_MANY });
    return { registered: await registerOrder((req.params as any).slug, previewOf(req), orderInput.parse(req.body ?? {}), async () => (await waState()).status === 'connected') };
  });

  // ---- auth routes ----------------------------------------------------------
  // First-touch attribution, sent by the dashboard's signup forms. Optional and
  // strictly advisory: a bad or absent blob must never block a registration, so
  // every field is optional and over-long values are trimmed rather than
  // rejected (auth.cleanAttribution caps them again before they hit the DB).
  const attributionSchema = z.object({
    utm_source: z.string().max(300).optional(),
    utm_medium: z.string().max(300).optional(),
    utm_campaign: z.string().max(300).optional(),
    utm_content: z.string().max(300).optional(),
    utm_term: z.string().max(300).optional(),
    referrer: z.string().max(300).optional(),
    landing_path: z.string().max(300).optional(),
  }).optional().catch(undefined);

  app.post('/api/auth/register', async (req, reply) => {
    const ip = clientIp(req);
    if (limits.register.hit(ip)) return tooMany(reply, limits.register, ip);
    const body = z.object({
      email: z.string().email(),
      password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(256),
      business_name: z.string().min(1).max(120),
      attribution: attributionSchema,
    }).parse(req.body);
    try {
      const result = await registerUser(body.email, body.password, body.business_name, body.attribution);
      return reply.code(201).send(result);
    } catch (err: any) {
      if (err.code === 'EMAIL_TAKEN') return reply.code(409).send({ error: err.message });
      throw err;
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1).max(256) }).parse(req.body);
    const ip = clientIp(req);
    const email = body.email.trim().toLowerCase();
    if (limits.loginIp.isLimited(ip)) return tooMany(reply, limits.loginIp, ip);
    if (limits.loginEmail.isLimited(email)) return tooMany(reply, limits.loginEmail, email);
    try {
      const result = await loginUser(body.email, body.password);
      limits.loginEmail.reset(email);
      return result;
    } catch (err: any) {
      if (err.code === 'INVALID_CREDENTIALS') {
        limits.loginIp.hit(ip);
        limits.loginEmail.hit(email);
        return reply.code(401).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/auth/google', async (req, reply) => {
    const ip = clientIp(req);
    if (limits.google.hit(ip)) return tooMany(reply, limits.google, ip);
    const body = z.object({ credential: z.string().min(1).max(8192), attribution: attributionSchema }).parse(req.body);
    try {
      return await loginWithGoogle(body.credential, body.attribution);
    } catch (err: any) {
      if (err.code === 'INVALID_CREDENTIALS') return reply.code(401).send({ error: err.message });
      if (err.code === 'GOOGLE_NOT_CONFIGURED') return reply.code(503).send({ error: err.message });
      throw err;
    }
  });

  // Request a reset link. Always 200 (never reveal whether the email exists).
  app.post('/api/auth/forgot', async (req, reply) => {
    const body = z.object({ email: z.string().email() }).parse(req.body);
    const ip = clientIp(req);
    if (limits.forgotIp.hit(ip)) return tooMany(reply, limits.forgotIp, ip);
    // Per-address cap answers 200 like any other request (no enumeration) but
    // stops anyone from flooding a mailbox with reset emails.
    if (limits.forgotEmail.hit(body.email.trim().toLowerCase())) return { ok: true };
    const result = await requestPasswordReset(body.email);
    if (result) {
      const link = `${config.dashboardUrl}/reset?token=${result.token}`;
      // Not awaited: a slower answer would reveal which addresses have an account.
      void sendPasswordReset(result.user.email, link).catch(async (err) => {
        logger.error({ err }, 'reset email failed');
        await notifyOwner(`No se pudo enviar el correo para restablecer la contraseña a ${result.user.email}. Escríbele para ayudarle.`, `reset-mail:${result.user.email}:${new Date().toISOString().slice(0, 10)}`);
      });
    }
    return { ok: true };
  });

  // Consume a reset token and set a new password.
  app.post('/api/auth/reset', async (req, reply) => {
    const ip = clientIp(req);
    if (limits.reset.hit(ip)) return tooMany(reply, limits.reset, ip);
    const body = z.object({ token: z.string().min(1).max(200), password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(256) }).parse(req.body);
    const ok = await resetPassword(body.token, body.password);
    if (!ok) return reply.code(400).send({ error: 'El enlace es inválido o expiró. Solicita uno nuevo.' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const uid = (req as any).uid as number | undefined;
    if (!uid) {
      // Legacy-token session: no user row, just the bound business.
      const b = await one('SELECT id, name, plan_tier FROM businesses WHERE id = $1', [currentBusinessId()]);
      return { user: null, businesses: b ? [{ ...b, role: 'owner' }] : [] };
    }
    return { user: await getUser(uid), businesses: await listUserBusinesses(uid) };
  });

  // Change password for the logged-in user (verifies the current one). Authed —
  // goes through the onRequest hook, so (req as any).uid is set.
  app.post('/api/auth/change-password', async (req, reply) => {
    const uid = (req as any).uid as number | undefined;
    if (!uid) return reply.code(401).send({ error: 'Unauthorized' });
    const body = z.object({
      current_password: z.string().min(1).max(256),
      new_password: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(256),
    }).parse(req.body);
    const key = String(uid);
    if (limits.changePassword.isLimited(key)) return tooMany(reply, limits.changePassword, key);
    try {
      const { token } = await changePassword(uid, body.current_password, body.new_password);
      return { ok: true, token }; // other sessions are now signed out; this one continues with `token`
    } catch (err: any) {
      if (err.code === 'INVALID_CREDENTIALS') {
        limits.changePassword.hit(key); // a stolen session must not brute-force the current password
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  // Create an additional workspace owned by the current user (the "+ Nuevo
  // espacio" action in the switcher). Legacy-token sessions can't own new ones.
  app.post('/api/businesses', async (req, reply) => {
    const uid = (req as any).uid as number | undefined;
    if (!uid) return reply.code(400).send({ error: 'Esta sesión no puede crear espacios' });
    const body = z.object({ name: z.string().min(1).max(120) }).parse(req.body);
    const free = await one<{ n: number }>(
      `SELECT count(*)::int AS n FROM memberships m JOIN businesses b ON b.id = m.business_id
       WHERE m.user_id = $1 AND b.plan_tier = 'free'`, [uid]);
    if ((free?.n ?? 0) >= MAX_FREE_WORKSPACES) {
      return reply.code(402).send({ error: `Puedes tener hasta ${MAX_FREE_WORKSPACES} negocios en el plan gratis. Mejora el plan de uno para agregar otro.` });
    }
    return reply.code(201).send(await createBusinessForUser(uid, body.name));
  });

  // ---- billing (Merchant of Record) -----------------------------------------
  // A provider outage or a bad key must not paste Lemon Squeezy's raw JSON into
  // the owner's toast. The detail goes to the log; the owner gets a retry hint.
  const billingFailed = (reply: any, err: unknown) => {
    logger.error({ err }, 'billing provider call failed');
    return reply.code(502).send({ error: 'No pudimos conectar con la plataforma de pagos. Intenta de nuevo en unos minutos; si sigue fallando, escríbenos.' });
  };

  app.post('/api/billing/checkout', async (req, reply) => {
    const body = z.object({
      tier: z.enum(['basico', 'avanzado', 'pro']),
      interval: z.enum(['month', 'year']).default('month'),
    }).parse(req.body);
    try {
      return { url: await createCheckoutSession(body.tier, body.interval) };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'BAD_PLAN' || err.statusCode === 400) return reply.code(400).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  app.post('/api/billing/portal', async (_req, reply) => {
    try {
      return { url: await createPortalSession() };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'NO_SUBSCRIPTION') return reply.code(409).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  // Switch an EXISTING subscription to another plan/interval (proration handled
  // by Lemon Squeezy — no new subscription). Use this instead of /checkout when
  // the business already has a subscription.
  app.post('/api/billing/change', async (req, reply) => {
    const body = z.object({
      tier: z.enum(['basico', 'avanzado', 'pro']),
      interval: z.enum(['month', 'year']).default('month'),
    }).parse(req.body);
    try {
      await changePlan(body.tier, body.interval);
      return { ok: true };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'NO_SUBSCRIPTION') return reply.code(409).send({ error: err.message });
      if (err.code === 'BAD_PLAN') return reply.code(400).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  app.post('/api/billing/cancel', async (_req, reply) => {
    try {
      await cancelSubscription();
      return { ok: true };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'NO_SUBSCRIPTION') return reply.code(409).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  app.post('/api/billing/resume', async (_req, reply) => {
    try {
      await resumeSubscription();
      return { ok: true };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'NO_SUBSCRIPTION') return reply.code(409).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  // Monthly charge to a Yape or card the owner links on Flow's page. Turning it on
  // answers with that page's address; turning it off is immediate.
  app.post('/api/billing/auto-renew', async (req, reply) => {
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    try {
      if (on) return { url: await startAutoRenew(currentBusinessId()) };
      await stopAutoRenew(currentBusinessId());
      return { ok: true };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      if (err.code === 'NO_SUBSCRIPTION') return reply.code(409).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  // Webhook-independent reconcile — pull the subscription from the provider and
  // apply it. Called after checkout (and by a manual "refresh" in the UI) so the
  // plan reflects even if the webhook was missed.
  app.post('/api/billing/sync', async (_req, reply) => {
    try {
      return { ok: true, found: await syncSubscriptionFromProvider() };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      return billingFailed(reply, err);
    }
  });

  // Permanently delete the account + all owned businesses and their data. Only
  // available to real user sessions (not the legacy dashboard token).
  app.delete('/api/account', async (req, reply) => {
    const uid = (req as any).uid as number | undefined;
    if (!uid) return reply.code(400).send({ error: 'Esta sesión no puede eliminar la cuenta' });
    const businesses = await listUserBusinesses(uid);
    // Stop the billing first: once the row is gone nobody can cancel it from here.
    try {
      for (const b of businesses) await runWithBusiness(b.id, cancelIfSubscribed);
    } catch (err) {
      logger.error({ err, uid }, 'account deletion stopped: subscription could not be cancelled');
      return reply.code(502).send({ error: 'No pudimos cancelar tu suscripción, así que no eliminamos la cuenta. Intenta de nuevo en unos minutos o escríbenos.' });
    }
    for (const b of businesses) await waPurge(b.id); // stop socket + delete creds
    await deleteAccount(uid);
    return { ok: true };
  });

  // ---- realtime ------------------------------------------------------------
  app.get('/ws', { websocket: true }, async (socket, req) => {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const token = params.get('token') ?? '';
    const requested = params.get('businessId') ? Number(params.get('businessId')) : undefined;
    // Resolve the socket's business: legacy token → STAND 120, else a user JWT
    // scoped to the requested workspace (membership enforced) or their first one.
    let businessId: number | null = null;
    // safeEqual: an empty ?token= must never match an unset DASHBOARD_TOKEN.
    if (safeEqual(token, config.dashboardToken)) businessId = DEFAULT_BUSINESS_ID;
    else {
      const uid = token ? await verifyToken(token) : null;
      if (uid) businessId = await resolveBusinessForUser(uid, requested);
    }
    if (!businessId) { socket.close(4001, 'Unauthorized'); return; }

    // Only forward events belonging to this socket's business. Events are stamped
    // with businessId at emit time (see events.ts); untenanted events pass through.
    const forward = (event: WabosEvent) => {
      const evBiz = (event as any).businessId;
      if (evBiz !== undefined && evBiz !== businessId) return;
      try { socket.send(JSON.stringify(event)); } catch { /* client gone */ }
    };
    bus.on('event', forward);
    socket.on('close', () => bus.off('event', forward));
    const wa = await waState(businessId);
    forward({ type: 'wa.status', businessId, status: wa.status, qr: wa.qr, me: wa.me });
  });

  // ---- whatsapp connection -------------------------------------------------
  // For the container healthcheck and an outside uptime monitor. A stuck pool
  // makes the query fail within its timeout, which is exactly what must show.
  app.get('/api/up', async (_req, reply) => {
    try { await one('SELECT 1'); return { ok: true }; } catch { return reply.code(503).send({ ok: false }); }
  });

  app.get('/api/status', async () => {
    const wa = await waState();
    const usage = await getAiUsage();
    const planPrices = await pricesFor(currentBusinessId());
    const biz = await one<{ subscription_status: string | null; current_period_end: number | null }>(
      'SELECT subscription_status, current_period_end FROM businesses WHERE id = $1', [currentBusinessId()]);
    return {
      ...wa,
      qrDataUrl: wa.qr ? await QRCode.toDataURL(wa.qr, { margin: 1, width: 320 }) : null,
      aiAvailable: isAiAvailable(),
      planTier: await getPlanTier(),
      planPrices,
      yearPrices: { basico: yearPrice(planPrices.basico), avanzado: yearPrice(planPrices.avanzado), pro: yearPrice(planPrices.pro) },
      autoRenew: await autoRenewStatus(currentBusinessId()),
      cartaPublished: await isCartaPublished(),
      newOrders: await countNewOrders(),
      features: await featureFlags(),
      accountPhone: await getSetting('account_phone', ''),
      billingAvailable: isBillingAvailable(),
      billingProvider: config.billingProvider,
      subscriptionStatus: biz?.subscription_status ?? null,
      currentPeriodEnd: biz?.current_period_end ?? null,
      usage: {
        aiMessages: usage.messages,
        aiMessagesLimit: usage.limit === Number.POSITIVE_INFINITY ? null : usage.limit,
        period: usage.period,
      },
    };
  });

  // ---- platform admin (owner-only, cross-tenant ops console) ----------------
  // Gated by email ∈ config.adminEmails; unlike every other route this reads
  // across all businesses. Non-admins get 403 even with a valid session.
  app.get('/api/admin/overview', async (req, reply) => {
    if (!(await isAdminUser((req as any).uid))) {
      return reply.code(403).send({ error: 'Acceso restringido' });
    }
    return getAdminOverview();
  });

  // A plan paid by Yape or transfer, once the owner has seen the money arrive.
  app.post('/api/admin/plan', async (req, reply) => {
    const uid = (req as any).uid as number | undefined;
    if (!uid || !(await isAdminUser(uid))) return reply.code(403).send({ error: 'Acceso restringido' });
    const body = z.object({
      businessId: z.number().int().positive(),
      tier: z.enum(MANUAL_TIERS),
      months: z.number().int().min(1).max(12),
      amount: z.number().positive().max(100_000),
      operationNumber: z.string().trim().min(4).max(40),
    }).parse(req.body);
    return activateManualPlan({ ...body, userId: uid });
  });

  // Any shop can publish a page under our domain, so we can take one down.
  app.post('/api/admin/carta', async (req, reply) => {
    if (!(await isAdminUser((req as any).uid))) return reply.code(403).send({ error: 'Acceso restringido' });
    const body = z.object({ businessId: z.number().int().positive(), blocked: z.boolean() }).parse(req.body);
    if (!(await setCartaBlocked(body.businessId, body.blocked))) return reply.code(404).send({ error: 'Ese negocio no tiene carta' });
    logger.warn({ uid: (req as any).uid, ...body }, 'admin changed the visibility of a carta');
    return { ok: true };
  });

  app.post('/api/logout', async () => {
    await waLogout();
    return { ok: true };
  });

  // Change numbers: keep brand assets + CRM, reset the old number's chats/money,
  // then re-issue a QR for the new number.
  app.post('/api/change-number', async () => {
    await waChangeNumber();
    return { ok: true };
  });

  // Dashboard session lifecycle: closing the app session pauses the WhatsApp
  // socket but keeps the link + all data; logging back in resumes it.
  app.post('/api/session/close', async () => {
    await waSessionClose();
    return { ok: true };
  });

  // Link with a code typed in WhatsApp instead of scanning the QR.
  app.post('/api/session/pair', async (req, reply) => {
    const raw = z.object({ phone: z.string().max(30) }).parse(req.body).phone.replace(/\D/g, '');
    const phone = /^9\d{8}$/.test(raw) ? `51${raw}` : raw;
    if (!/^[1-9]\d{9,14}$/.test(phone) || (phone.startsWith('51') && !/^519\d{8}$/.test(phone))) {
      return reply.code(400).send({ error: 'Revisa el número: son 9 dígitos y empieza con 9.' });
    }
    const biz = String(currentBusinessId());
    if (limits.pairBiz.hit(biz)) return tooMany(reply, limits.pairBiz, biz);
    if (limits.pairPhone.hit(phone)) return tooMany(reply, limits.pairPhone, phone);
    return waPairWithCode(phone);
  });

  // `resume` = signing in: only shops that linked a number have a session to
  // resume. The others would get a QR socket nobody is looking at.
  app.post('/api/session/open', async (req) => {
    const { resume } = z.object({ resume: z.boolean().default(false) }).parse(req.body ?? {});
    if (resume && !(await getSetting('account_phone', ''))) return { ok: true };
    await waSessionOpen();
    return { ok: true };
  });

  // ---- conversations & messages ---------------------------------------------
  app.get('/api/conversations', async () => listConversations());

  app.get('/api/conversations/:id/messages', async (req, reply) => {
    const id = Number((req.params as any).id);
    const conversation = await getConversation(id); // scoped to the caller's business
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });
    return { conversation, messages: await listMessages(id, 200) };
  });

  app.post('/api/conversations/:id/messages', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({ text: z.string().min(1) }).parse(req.body);
    if (!(await getConversation(id))) return reply.code(404).send({ error: 'Conversación no encontrada' });
    // A manual reply means a human is handling this thread now
    await setConversationMode(id, 'human');
    const ok = await sendText({ conversationId: id, text: body.text, humanized: false });
    return { ok };
  });

  app.post('/api/conversations/:id/mode', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({ mode: z.enum(['ai', 'human']) }).parse(req.body);
    if (!(await getConversation(id))) return reply.code(404).send({ error: 'Conversation not found' });
    await setConversationMode(id, body.mode);
    return { ok: true };
  });

  app.post('/api/conversations/:id/agent', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({ agentId: z.number().int() }).parse(req.body);
    if (!(await getConversation(id))) return reply.code(404).send({ error: 'Conversación no encontrada' });
    if (!(await getAgent(body.agentId))) return reply.code(404).send({ error: 'Agente no encontrado' });
    await setConversationAgent(id, body.agentId);
    return { ok: true };
  });

  // ---- agents -----------------------------------------------------------------
  app.get('/api/agents', async () => listAgents());

  app.post('/api/agents', async (req, reply) => {
    const body = z.object({
      name: z.string().min(1),
      slug: z.string().optional(),
      description: z.string().max(MAX_AI_TEXT).optional(),
      persona: z.string().max(MAX_AI_TEXT).optional(),
      ai_tone: z.string().max(MAX_AI_TEXT).optional(),
      ai_instructions: z.string().max(MAX_AI_TEXT).optional(),
      model_default: z.string().refine((v) => !v || isAllowedModel(v), 'Modelo no disponible').optional(),
      model_sales: z.string().refine((v) => !v || isAllowedModel(v), 'Modelo no disponible').optional(),
      enabled: z.boolean().optional(),
    }).parse(req.body);
    await assertWithinLimit('agents');
    return reply.code(201).send(await createAgent(body));
  });

  app.patch('/api/agents/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({
      name: z.string().min(1).optional(),
      slug: z.string().optional(),
      description: z.string().max(MAX_AI_TEXT).optional(),
      persona: z.string().max(MAX_AI_TEXT).optional(),
      ai_tone: z.string().max(MAX_AI_TEXT).optional(),
      ai_instructions: z.string().max(MAX_AI_TEXT).optional(),
      model_default: z.string().refine((v) => !v || isAllowedModel(v), 'Modelo no disponible').optional(),
      model_sales: z.string().refine((v) => !v || isAllowedModel(v), 'Modelo no disponible').optional(),
      enabled: z.boolean().optional(),
    }).parse(req.body);
    const updated = await updateAgent(id, body);
    if (!updated) return reply.code(404).send({ error: 'Agente no encontrado' });
    return updated;
  });

  app.delete('/api/agents/:id', async (req, reply) => {
    const res = await deleteAgent(Number((req.params as any).id));
    if (!res.ok) return reply.code(res.error === 'Agent not found' ? 404 : 409).send({ error: res.error });
    return { ok: true };
  });

  // ---- agent testing (drive an agent in the Inbox without a real WhatsApp) ----
  // Create/reset a test conversation pinned to this agent; returns its id so the
  // dashboard can deep-link to /inbox?c=<id>.
  app.post('/api/agents/:id/test', async (req, reply) => {
    const agentId = Number((req.params as any).id);
    if (!(await getAgent(agentId))) return reply.code(404).send({ error: 'Agente no encontrado' });
    return reply.code(201).send(await startAgentTest(agentId));
  });

  // Send a message AS the customer into a test conversation and run the AI. The
  // reply is delivered socket-free and streams back over the websocket.
  app.post('/api/conversations/:id/test-messages', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({ text: z.string().min(1).max(4000) }).parse(req.body);
    const biz = String(currentBusinessId());
    if (limits.aiTest.hit(biz)) return tooMany(reply, limits.aiTest, biz);
    const result = await sendTestMessage(id, body.text);
    if (!result.ok) {
      const code = result.error === NOT_A_TEST ? 400 : result.error === AI_UNAVAILABLE ? 503 : result.error === AI_FAILED ? 502 : 404;
      return reply.code(code).send({ error: result.error });
    }
    return { ok: true };
  });

  // ---- payment test bench ----------------------------------------------------
  // Everything below drives the REAL receipt pipeline against a test thread, so
  // an owner can rehearse the ugly cases (wrong amount, reused operation number,
  // alert that never arrives, owner interrupting) before a customer finds them.

  // Upload a receipt image into a test conversation. Base64 in JSON, matching
  // how product images are uploaded — no multipart plugin needed.
  app.post('/api/conversations/:id/test-receipt', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({
      image_base64: z.string().min(1),
      mime: z.enum(['image/jpeg', 'image/png']).default('image/jpeg'),
    }).parse(req.body);

    const buffer = Buffer.from(body.image_base64.replace(/^data:[^,]+,/, ''), 'base64');
    if (buffer.length === 0) return reply.code(400).send({ error: 'La imagen está vacía.' });
    if (buffer.length > 5 * 1024 * 1024) return reply.code(413).send({ error: 'La imagen supera los 5 MB.' });
    const biz = String(currentBusinessId());
    if (limits.aiTest.hit(biz)) return tooMany(reply, limits.aiTest, biz);
    if (!(await isAiSpendWithinLimit())) return reply.code(429).send({ error: AI_SPEND_REACHED, code: 'AI_SPEND_LIMIT' });

    const result = await sendTestReceipt(id, { buffer, mime: body.mime });
    if (!result.ok) return reply.code(result.error === NOT_A_TEST ? 400 : 404).send({ error: result.error });
    return { ok: true, receiptId: result.receiptId };
  });

  // Simulate the merchant's Yape/Plin alert arriving.
  app.post('/api/test-bench/notification', async (req) => {
    const body = z.object({
      amount: z.number().positive(),
      provider: z.enum(['yape', 'plin', 'transfer', 'other']).default('yape'),
      operation_number: z.string().optional(),
      sender_name: z.string().optional(),
    }).parse(req.body);
    return injectTestNotification({
      amount: body.amount,
      provider: body.provider,
      operationNumber: body.operation_number ?? null,
      senderName: body.sender_name ?? null,
    });
  });

  // Simulate the owner typing in this thread from their own phone.
  app.post('/api/conversations/:id/test-owner-reply', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({ text: z.string().min(1) }).parse(req.body);
    const result = await simulateOwnerReply(id, body.text);
    if (!result.ok) return reply.code(result.error === NOT_A_TEST ? 400 : 404).send({ error: result.error });
    return { ok: true, paused: result.paused };
  });

  app.delete('/api/conversations/:id/test', async (req, reply) => {
    const id = Number((req.params as any).id);
    const result = await deleteTestConversation(id);
    if (!result.ok) return reply.code(result.error === NOT_A_TEST ? 400 : 404).send({ error: result.error });
    return { ok: true };
  });

  app.post('/api/conversations/:id/read', async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await getConversation(id))) return reply.code(404).send({ error: 'Conversation not found' });
    await markConversationRead(id);
    return { ok: true };
  });

  // ---- contacts & tags -------------------------------------------------------
  app.get('/api/contacts', async () => {
    return many(`
      SELECT c.*, (
        SELECT COALESCE(json_agg(json_build_object('id', t.id, 'name', t.name)), '[]'::json)
        FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id
        WHERE ct.contact_id = c.id AND t.business_id = c.business_id
      ) AS tags,
      (SELECT id FROM conversations WHERE contact_id = c.id) AS conversation_id
      FROM contacts c WHERE c.business_id = $1 AND c.is_test = 0 ORDER BY c.created_at DESC
    `, [currentBusinessId()]);
  });

  app.post('/api/contacts', async (req, reply) => {
    const body = z.object({
      phone: z.string().min(6).regex(/^\+?\d+$/, 'Digits only, e.g. 51987654321'),
      name: z.string().default(''),
    }).parse(req.body);
    await assertWithinLimit('contacts');
    const phone = body.phone.replace('+', '');
    const contact = await upsertContactByJid(`${phone}@s.whatsapp.net`, body.name || undefined);
    if (body.name) await none('UPDATE contacts SET name = $1 WHERE id = $2', [body.name, contact.id]);
    return reply.code(201).send(await one('SELECT * FROM contacts WHERE id = $1', [contact.id]));
  });

  app.patch('/api/contacts/:id', async (req) => {
    const id = Number((req.params as any).id);
    const body = z.object({ name: z.string().optional(), notes: z.string().optional() }).parse(req.body);
    if (body.name !== undefined) await none('UPDATE contacts SET name = $1 WHERE id = $2 AND business_id = $3', [body.name, id, currentBusinessId()]);
    if (body.notes !== undefined) await none('UPDATE contacts SET notes = $1 WHERE id = $2 AND business_id = $3', [body.notes, id, currentBusinessId()]);
    return one('SELECT * FROM contacts WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  });

  app.delete('/api/contacts/:id', async (req) => {
    await eraseContact(Number((req.params as any).id));
    return { ok: true };
  });

  app.get('/api/tags', async () => many('SELECT * FROM tags WHERE business_id = $1 ORDER BY name', [currentBusinessId()]));

  app.post('/api/contacts/:id/tags', async (req, reply) => {
    const contactId = Number((req.params as any).id);
    const body = z.object({ tag: z.string().min(1) }).parse(req.body);
    const tag = body.tag.trim().toLowerCase();
    const businessId = currentBusinessId();
    if (!(await one('SELECT 1 FROM contacts WHERE id = $1 AND business_id = $2', [contactId, businessId]))) {
      return reply.code(404).send({ error: 'Contact not found' });
    }
    await none('INSERT INTO tags (business_id, name) VALUES ($1, $2) ON CONFLICT (business_id, lower(name)) DO NOTHING', [businessId, tag]);
    const tagRow = (await one<{ id: number }>('SELECT id FROM tags WHERE business_id = $1 AND lower(name) = lower($2)', [businessId, tag]))!;
    await none('INSERT INTO contact_tags (contact_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [contactId, tagRow.id]);
    return { ok: true };
  });

  app.delete('/api/contacts/:id/tags/:tagId', async (req, reply) => {
    const { id, tagId } = req.params as any;
    const own = await one('SELECT 1 FROM contacts WHERE id = $1 AND business_id = $2', [Number(id), currentBusinessId()]);
    if (!own) return reply.code(404).send({ error: 'Contact not found' });
    await none(
      `DELETE FROM contact_tags WHERE contact_id = $1 AND tag_id = $2
         AND contact_id IN (SELECT id FROM contacts WHERE business_id = $3)`,
      [Number(id), Number(tagId), currentBusinessId()]);
    return { ok: true };
  });

  // ---- catalog ----------------------------------------------------------------
  app.get('/api/products', async () => many('SELECT * FROM products WHERE business_id = $1 ORDER BY created_at DESC', [currentBusinessId()]));

  // SKUs: the next consecutive code of a category's series (BWL012 → BWL013),
  // so nobody has to look up where they left off. See modules/sku.ts.
  const skuCatalog = () => many<SkuProduct & { name: string }>(
    "SELECT id, name, sku, category FROM products WHERE business_id = $1", [currentBusinessId()]);
  // One code, one product: the POS and the camera resolve a code to the first
  // product that has it, so a second one would be unreachable by code.
  const skuConflict = async (sku: string | null | undefined, excludeId?: number) => {
    if (!sku?.trim()) return null;
    const owner = findSkuOwner(sku, await skuCatalog(), excludeId);
    return owner ? { error: `El código ${sku.trim()} ya lo usa «${owner.name}».`, code: 'SKU_TAKEN', productId: owner.id } : null;
  };

  app.get('/api/products/next-sku', async (req) => {
    const q = z.object({
      category: z.string().max(120).default(''),
      exclude: z.coerce.number().int().positive().optional(),
    }).parse(req.query ?? {});
    const products = await skuCatalog();
    return {
      ...suggestSku(q.category, products, { excludeId: q.exclude }),
      // A shop that has never used codes gets an offer, not an auto-filled field.
      usesSkus: products.some((p) => p.id !== q.exclude && !!p.sku?.trim()),
    };
  });

  app.post('/api/products', async (req, reply) => {
    const body = z.object({
      name: z.string().min(1),
      description: z.string().default(''),
      price: z.number().nonnegative(),
      currency: z.string().default('PEN'),
      cost: z.number().nonnegative().nullable().optional(),
      sku: z.string().nullable().optional(),
      category: z.string().optional(),
      stock: z.number().int().nullable().optional(),
      trackStock: z.boolean().optional(),
      imagePath: z.string().nullable().optional(),
    }).parse(req.body);
    await assertWithinLimit('products'); // tier cap (402 PLAN_LIMIT when exceeded)
    const taken = await skuConflict(body.sku);
    if (taken) return reply.code(409).send(taken);
    const row = await one<any>(
      'INSERT INTO products (business_id, name, description, price, currency, cost, sku, category, stock, track_stock, image_path) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *',
      [currentBusinessId(), body.name, body.description, body.price, body.currency, body.cost ?? null, body.sku ?? null, body.category ?? '', body.stock ?? null, body.trackStock ? 1 : 0, body.imagePath ?? null]);
    // Opening quantity: nothing to adjust (it was inserted), just record its origin
    // so the movement history starts where the product does.
    if (row && body.trackStock && body.stock) {
      await logStockMovement({
        productId: row.id, productName: body.name, kind: 'count', origin: 'dashboard',
        qtyDelta: body.stock, stockAfter: body.stock, unitCost: body.cost ?? null,
        refType: 'product', refId: row.id, note: 'Stock inicial',
      });
    }
    return reply.code(201).send(row);
  });

  app.patch('/api/products/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({
      name: z.string().optional(),
      description: z.string().max(MAX_AI_TEXT).optional(),
      price: z.number().nonnegative().optional(),
      currency: z.string().optional(),
      active: z.boolean().optional(),
      cost: z.number().nonnegative().nullable().optional(),
      sku: z.string().nullable().optional(),
      category: z.string().optional(),
      stock: z.number().int().nullable().optional(),
      trackStock: z.boolean().optional(),
      imagePath: z.string().nullable().optional(),
    }).parse(req.body);
    const current = await one<any>('SELECT * FROM products WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
    if (!current) return reply.code(404).send({ error: 'Producto no encontrado' });
    // Only a changed code is checked: a duplicate saved before this guard
    // existed must not block editing the rest of the product.
    if (body.sku !== undefined && (body.sku ?? '').trim() !== (current.sku ?? '').trim()) {
      const taken = await skuConflict(body.sku, id);
      if (taken) return reply.code(409).send(taken);
    }
    const nextTrack = body.trackStock === undefined ? current.track_stock : body.trackStock ? 1 : 0;
    // `stock` is deliberately absent from this UPDATE — it moves through
    // adjustStock below so an edit from the catalog lands in the history too.
    await none('UPDATE products SET name = $1, description = $2, price = $3, currency = $4, active = $5, cost = $6, sku = $7, category = $8, track_stock = $9, image_path = $10 WHERE id = $11',
      [
        body.name ?? current.name,
        body.description ?? current.description,
        body.price ?? current.price,
        body.currency ?? current.currency,
        body.active === undefined ? current.active : body.active ? 1 : 0,
        body.cost === undefined ? current.cost : body.cost,
        body.sku === undefined ? current.sku : body.sku,
        body.category === undefined ? current.category : body.category,
        nextTrack,
        body.imagePath === undefined ? current.image_path : body.imagePath,
        id,
      ]);
    if (body.stock !== undefined && body.stock !== null && body.stock !== current.stock && nextTrack === 1) {
      await adjustStock({
        productId: id, setTo: body.stock, kind: 'count', origin: 'dashboard',
        enableTracking: true, refType: 'product', refId: id, note: 'Ajuste desde el catálogo',
      });
    }
    return one('SELECT * FROM products WHERE id = $1', [id]);
  });

  // Quick stock adjustment (delta or absolute) without touching the rest of the
  // product. `set` is a recount, `delta` is a correction — the history says which.
  app.post('/api/products/:id/stock', async (req, reply) => {
    const id = Number((req.params as any).id);
    const body = z.object({
      delta: z.number().int().optional(),
      set: z.number().int().nonnegative().optional(),
      note: z.string().max(200).optional(),
    }).parse(req.body ?? {});
    if (body.delta === undefined && body.set === undefined) {
      return reply.code(400).send({ error: 'Indica `delta` o `set`' });
    }
    const current = await one<any>('SELECT id FROM products WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
    if (!current) return reply.code(404).send({ error: 'Producto no encontrado' });
    await adjustStock({
      productId: id,
      ...(body.set !== undefined ? { setTo: body.set, kind: 'count' as const } : { qtyDelta: body.delta, kind: 'adjustment' as const }),
      origin: 'dashboard',
      enableTracking: true,
      note: body.note ?? '',
    });
    return one('SELECT * FROM products WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
  });

  app.delete('/api/products/:id', async (req) => {
    await none('DELETE FROM products WHERE id = $1 AND business_id = $2', [Number((req.params as any).id), currentBusinessId()]);
    return { ok: true };
  });

  // ---- catalog: bulk CSV import / export -------------------------------------
  // A ready-to-fill template so owners can organize their inventory in a
  // spreadsheet and push it back in one file.
  app.get('/api/products/template.csv', async (_req, reply) => {
    return reply.header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="plantilla-inventario.csv"')
      .send(templateCsv());
  });

  // Export the current catalog in the same column shape as the template, so an
  // export can be edited and re-imported round-trip.
  app.get('/api/products/export.csv', async (_req, reply) => {
    const rows = await many<any>(
      'SELECT sku, name, description, category, price, cost, currency, stock, track_stock, active FROM products WHERE business_id = $1 ORDER BY created_at DESC',
      [currentBusinessId()]);
    const csv = [PRODUCT_CSV_COLUMNS.join(','), ...rows.map((r) => PRODUCT_CSV_COLUMNS.map((c) => csvCell(r[c])).join(','))].join('\n');
    return reply.header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="inventario.csv"').send(csv);
  });

  // Import: the dashboard reads the chosen file client-side and posts its text as
  // JSON, so no multipart handling is needed. Upserts by SKU; reports per-row errors.
  app.post('/api/products/import', async (req) => {
    const body = z.object({ csv: z.string().min(1) }).parse(req.body);
    return importProductsCsv(body.csv);
  });

  // Upload a product photo to Cloudflare R2. The dashboard reads the file and
  // posts it base64-encoded (no multipart needed); we store the public R2 URL in
  // products.image_path so the catalog renders it straight from R2.
  app.post('/api/products/:id/image', async (req, reply) => {
    if (!isStorageConfigured()) return reply.code(503).send({ error: 'El almacenamiento de imágenes no está configurado' });
    const id = Number((req.params as any).id);
    const body = z.object({
      contentType: z.string().min(1),
      data: z.string().min(1), // base64 (no data: URI prefix)
    }).parse(req.body);
    const product = await one<any>('SELECT id FROM products WHERE id = $1 AND business_id = $2', [id, currentBusinessId()]);
    if (!product) return reply.code(404).send({ error: 'Producto no encontrado' });
    const buffer = Buffer.from(body.data, 'base64');
    if (buffer.length === 0) return reply.code(400).send({ error: 'Imagen vacía' });
    if (buffer.length > 5 * 1024 * 1024) return reply.code(413).send({ error: 'La imagen supera 5 MB' });
    try {
      const url = await uploadProductImage(currentBusinessId(), id, buffer, body.contentType);
      await none('UPDATE products SET image_path = $1 WHERE id = $2 AND business_id = $3', [url, id, currentBusinessId()]);
      return { imagePath: url };
    } catch (err: any) {
      if (err.code === 'BAD_IMAGE') return reply.code(400).send({ error: err.message });
      logger.error({ err }, 'product image upload failed');
      return reply.code(502).send({ error: 'No se pudo subir la imagen' });
    }
  });

  // ---- inventory: movements + recepciones -------------------------------------
  app.get('/api/inventory/summary', async () => getInventorySummary());
  app.get('/api/inventory/low-stock', async () => listLowStock());

  const stockKind = z.enum(['entry', 'sale', 'void', 'adjustment', 'count', 'import']);
  const stockOrigin = z.enum(['dashboard', 'pos', 'ai', 'import', 'system']);

  app.get('/api/stock/movements', async (req) => {
    const q = z.object({
      productId: z.coerce.number().int().optional(),
      kind: stockKind.optional(),
      origin: stockOrigin.optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      limit: z.coerce.number().int().positive().max(200).default(50),
      offset: z.coerce.number().int().nonnegative().default(0),
    }).parse(req.query ?? {});
    return listStockMovements(q);
  });

  app.get('/api/stock/entries', async (req) => {
    const q = z.object({
      limit: z.coerce.number().int().positive().max(200).default(50),
      offset: z.coerce.number().int().nonnegative().default(0),
    }).parse(req.query ?? {});
    return listStockEntries(q);
  });

  app.get('/api/stock/entries/:id', async (req, reply) => {
    const entry = await getStockEntry(Number((req.params as any).id));
    if (!entry) return reply.code(404).send({ error: 'Recepción no encontrada' });
    return entry;
  });

  app.post('/api/stock/entries', async (req, reply) => {
    const body = z.object({
      supplier: z.string().max(120).default(''),
      note: z.string().max(300).default(''),
      receivedAt: z.number().int().positive().optional(),
      postExpense: z.boolean().default(false),
      items: z.array(z.object({
        productId: z.number().int(),
        qty: z.number().positive(),
        unitCost: z.number().nonnegative(),
      })).min(1),
    }).parse(req.body);
    try {
      return reply.code(201).send(await createStockEntry(body));
    } catch (err: any) {
      if (['FRACTIONAL_STOCK', 'PRODUCT_NOT_FOUND', 'EMPTY_ENTRY'].includes(err?.code)) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/stock/entries/:id/void', async (req, reply) => {
    const res = await voidStockEntry(Number((req.params as any).id));
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  // Kardex valorizado (costo promedio ponderado) of one product, by period —
  // a calendar month unless asked otherwise.
  app.get('/api/inventory/kardex/:productId', async (req, reply) => {
    const q = z.object({
      period: z.enum(['month', 'prev', '30d', 'all']).optional(),
      month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).parse(req.query ?? {});
    const k = await getKardex(Number((req.params as any).productId), q);
    if (!k) return reply.code(404).send({ error: 'Producto no encontrado' });
    return k;
  });

  // What to restock and how much: pace of sales, days left, last supplier/cost.
  app.get('/api/inventory/restock', async () => getRestockInsights());

  // Stock mínimo per product; null goes back to the business-wide threshold.
  app.post('/api/products/:id/min-stock', async (req, reply) => {
    const body = z.object({ minStock: z.number().int().nonnegative().max(1_000_000).nullable() }).parse(req.body ?? {});
    if (!(await setMinStock(Number((req.params as any).id), body.minStock))) {
      return reply.code(404).send({ error: 'Producto no encontrado' });
    }
    return { ok: true };
  });

  // ---- FAQs ---------------------------------------------------------------------
  app.get('/api/faqs', async () => many('SELECT * FROM faqs WHERE business_id = $1 ORDER BY id', [currentBusinessId()]));

  app.post('/api/faqs', async (req, reply) => {
    const body = z.object({ question: z.string().min(1), answer: z.string().min(1) }).parse(req.body);
    const row = await one('INSERT INTO faqs (business_id, question, answer) VALUES ($1, $2, $3) RETURNING *',
      [currentBusinessId(), body.question, body.answer]);
    return reply.code(201).send(row);
  });

  app.delete('/api/faqs/:id', async (req) => {
    await none('DELETE FROM faqs WHERE id = $1 AND business_id = $2', [Number((req.params as any).id), currentBusinessId()]);
    return { ok: true };
  });

  // ---- knowledge base ---------------------------------------------------------
  app.get('/api/knowledge/collections', async () => listCollections());

  app.post('/api/knowledge/collections', async (req, reply) => {
    const body = z.object({ name: z.string().min(1), description: z.string().optional(), sort_order: z.number().int().optional() }).parse(req.body);
    return reply.code(201).send(await createCollection(body));
  });

  app.patch('/api/knowledge/collections/:id', async (req, reply) => {
    const body = z.object({ name: z.string().min(1).optional(), description: z.string().optional(), sort_order: z.number().int().optional() }).parse(req.body);
    const updated = await updateCollection(Number((req.params as any).id), body);
    if (!updated) return reply.code(404).send({ error: 'Colección no encontrada' });
    return updated;
  });

  app.delete('/api/knowledge/collections/:id', async (req, reply) => {
    if (!(await deleteCollection(Number((req.params as any).id)))) return reply.code(404).send({ error: 'Colección no encontrada' });
    return { ok: true };
  });

  app.get('/api/knowledge/documents', async (req) => {
    const collectionId = (req.query as any)?.collection_id;
    return listDocuments(collectionId !== undefined ? Number(collectionId) : undefined);
  });

  const documentBody = z.object({
    title: z.string().min(1),
    kind: z.enum(['policy', 'guide', 'brand', 'faq', 'other']).optional(),
    collection_id: z.number().int().nullable().optional(),
    summary: z.string().optional(),
    content: z.string().optional(),
    keywords: z.string().optional(),
    pinned: z.boolean().optional(),
    active: z.boolean().optional(),
  });

  app.post('/api/knowledge/documents', async (req, reply) => {
    return reply.code(201).send(await createDocument(documentBody.parse(req.body)));
  });

  app.patch('/api/knowledge/documents/:id', async (req, reply) => {
    const updated = await updateDocument(Number((req.params as any).id), documentBody.partial().parse(req.body));
    if (!updated) return reply.code(404).send({ error: 'Documento no encontrado' });
    return updated;
  });

  app.delete('/api/knowledge/documents/:id', async (req, reply) => {
    if (!(await deleteDocument(Number((req.params as any).id)))) return reply.code(404).send({ error: 'Documento no encontrado' });
    return { ok: true };
  });

  // ---- settings -------------------------------------------------------------------
  // The mailbox password never goes back to a browser: the page gets dots, and
  // sending the dots back leaves the stored one alone.
  const HIDDEN = '••••••••';
  const visibleSettings = async () => {
    const all = await getAllSettings();
    return all.payments_imap_pass ? { ...all, payments_imap_pass: HIDDEN } : all;
  };
  app.get('/api/settings', async () => ({ ...(await visibleSettings()), _aiAvailable: isAiAvailable() }));

  app.put('/api/settings', async (req, reply) => {
    const body = z.record(z.string()).parse(req.body);
    if (body.payments_imap_pass === HIDDEN) delete body.payments_imap_pass;
    // The payment webhook finds its tenant by this secret alone, across every
    // business, so a short one is guessable. Checked only when it changes, so
    // an older short secret never blocks saving unrelated settings.
    const secret = body.payments_webhook_secret;
    if (secret !== undefined && secret !== '' && secret !== (await getSetting('payments_webhook_secret', ''))
        && secret.trim().length < MIN_WEBHOOK_SECRET) {
      return reply.code(400).send({ error: `El secreto del webhook debe tener al menos ${MIN_WEBHOOK_SECRET} caracteres. Usa «Generar».` });
    }
    // Only what changes: the settings page sends every stored value back, and an
    // old one must not block saving the rest.
    const stored = await getAllSettings();
    const changed = Object.entries(body).filter(([key, value]) => stored[key] !== value);
    if (changed.some(([key, value]) => key.startsWith('ai_model') && value && !isAllowedModel(value))) {
      return reply.code(400).send({ error: 'Modelo de IA no disponible' });
    }
    if (changed.some(([, value]) => value.length > MAX_AI_TEXT)) {
      return reply.code(400).send({ error: `Cada campo admite hasta ${MAX_AI_TEXT} caracteres.` });
    }
    for (const [key, value] of Object.entries(body)) {
      if (key.startsWith('_')) continue;
      await setSetting(key, value);
    }
    return visibleSettings();
  });

  // ---- voice DNA (style analysis) ---------------------------------------------------
  const serializeAnalysis = (a: any) => a && { ...a, profile: a.profile ? JSON.parse(a.profile) : null };

  app.post('/api/style/analyze', async (_req, reply) => {
    if (!(await isFeatureEnabled('style_analysis'))) {
      return reply.code(402).send({ error: 'Función premium no disponible en tu plan' });
    }
    if (!isAnalyzerAvailable()) {
      return reply.code(409).send({ error: 'La IA no está configurada (falta ANTHROPIC_API_KEY)' });
    }
    if (await hasActiveStyleAnalysis()) {
      return reply.code(409).send({ error: 'Ya hay un análisis en curso' });
    }
    return reply.code(201).send(serializeAnalysis(await createStyleAnalysis()));
  });

  app.get('/api/style/latest', async () => serializeAnalysis(await getLatestStyleAnalysis()) ?? null);

  app.get('/api/style/:id', async (req, reply) => {
    const a = await getStyleAnalysis(Number((req.params as any).id));
    if (!a) return reply.code(404).send({ error: 'Análisis no encontrado' });
    return serializeAnalysis(a);
  });

  app.post('/api/style/:id/apply', async (req, reply) => {
    const body = z.object({ agentId: z.number().int().optional() }).parse(req.body ?? {});
    const applied = await applyStyleProfile(Number((req.params as any).id), body.agentId);
    if (!applied) return reply.code(409).send({ error: 'El análisis no está listo para aplicar' });
    return serializeAnalysis(applied);
  });

  // ---- whatsapp history import (opt-in) ---------------------------------------------
  app.get('/api/history/status', async () => {
    const row = (await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.business_id = $1', [currentBusinessId()]))!;
    return {
      import: await getLatestImport() ?? null,
      storedMessages: row.n,
      fullSync: (await getSetting('history_full_sync', '0')) === '1',
    };
  });

  app.post('/api/history/import', async (req, reply) => {
    const body = z.object({ mode: z.enum(['on_demand', 'full_rescan']) }).parse(req.body ?? {});
    if ((await waState()).status !== 'connected') {
      return reply.code(409).send({ error: 'WhatsApp no está conectado' });
    }
    if (await getActiveImport()) {
      return reply.code(409).send({ error: 'Ya hay una importación en curso' });
    }
    if (body.mode === 'on_demand') {
      const imp = await createImport('on_demand');
      void startOnDemandBackfill(imp.id); // fire-and-forget; progress streams over the bus
      return reply.code(201).send(imp);
    }
    // full_rescan: enable full sync and tell the client to re-link. The backlog
    // lands after logout → QR → reconnect and is ingested by the gated handler.
    await setSetting('history_full_sync', '1');
    await createImport('sync');
    return reply.code(201).send({ relink: true });
  });

  app.post('/api/history/stop', async () => ({ ok: true, import: await stopImport() ?? null }));

  // ---- broadcasts -------------------------------------------------------------------
  app.get('/api/broadcasts', async () => listBroadcasts());

  app.get('/api/broadcasts/:id', async (req, reply) => {
    const broadcast = await getBroadcast(Number((req.params as any).id));
    if (!broadcast) return reply.code(404).send({ error: 'Broadcast not found' });
    return broadcast;
  });

  app.post('/api/broadcasts', async (req, reply) => {
    const body = z.object({
      name: z.string().min(1),
      message: z.string().min(1),
      tagId: z.number().nullable().optional(),
    }).parse(req.body);
    if ((await waState()).status !== 'connected') {
      return reply.code(409).send({ error: 'Conecta tu WhatsApp en Conexión para enviar campañas.' });
    }
    try {
      return reply.code(201).send(await createBroadcast({ name: body.name, message: body.message, tagId: body.tagId ?? null }));
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // ---- payments: charges, receipts, media -------------------------------------------
  app.get('/api/charges', async (req) => {
    const query = z.object({
      status: z.enum(['pending', 'paid', 'review', 'rejected', 'expired', 'cancelled']).optional(),
    }).parse(req.query ?? {});
    return listCharges(query.status);
  });

  app.post('/api/charges', async (req, reply) => {
    const body = z.object({
      contactId: z.number().int().positive(),
      amount: z.number().positive(),
      currency: z.string().default('PEN'),
      concept: z.string().default(''),
      dueAt: z.number().int().nullable().optional(),
    }).parse(req.body);
    if (!(await one('SELECT id FROM contacts WHERE id = $1 AND business_id = $2', [body.contactId, currentBusinessId()]))) {
      return reply.code(404).send({ error: 'Contacto no encontrado' });
    }
    return reply.code(201).send(await createCharge({
      contactId: body.contactId,
      amount: body.amount,
      currency: body.currency,
      concept: body.concept,
      dueAt: body.dueAt ?? null,
    }));
  });

  app.post('/api/charges/:id/cancel', async (req, reply) => {
    const id = Number((req.params as any).id);
    const charge = await getCharge(id);
    if (!charge) return reply.code(404).send({ error: 'Cobro no encontrado' });
    if (charge.status === 'paid') return reply.code(409).send({ error: 'Ese cobro ya está pagado' });
    if (charge.status !== 'cancelled') await setChargeStatus(id, 'cancelled');
    if (charge.order_code) await cancelOrderOfCharge(id);
    return { ok: true };
  });

  // An order from the carta that was waiting for the owner (delivery cost, edited message).
  app.post('/api/charges/:id/confirm-order', async (req, reply) => {
    const id = z.coerce.number().int().positive().parse((req.params as any).id);
    const { deliveryFee } = z.object({ deliveryFee: z.number().min(0).max(10_000) }).parse(req.body ?? {});
    const done = await confirmOrder(id, deliveryFee);
    if (!done) return reply.code(409).send({ error: 'Ese pedido ya no está por confirmar' });
    const conversation = await getOrCreateConversation(done.charge.contact_id);
    return { ok: true, sent: await sendText({ conversationId: conversation.id, text: done.reply, fromAi: true, humanized: false }) };
  });

  app.post('/api/charges/:id/remind', async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await getCharge(id))) return reply.code(404).send({ error: 'Charge not found' });
    if ((await getCharge(id))?.needs_confirm) return reply.code(409).send({ error: 'Primero confirma el pedido: el cliente todavía no sabe el total' });
    const result = await remindNow(id);
    if (!result.ok) return reply.code(409).send({ error: result.error });
    return { ok: true };
  });

  app.get('/api/receipts', async (req) => {
    const query = z.object({
      outcome: z.enum(['pending', 'auto_verified', 'review', 'rejected', 'not_receipt', 'manual_verified', 'manual_rejected']).optional(),
    }).parse(req.query ?? {});
    return (await listReceipts(query.outcome)).map((r: any) => ({ ...r, reasons: JSON.parse(r.reasons) }));
  });

  app.post('/api/receipts/:id/approve', async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!(await getReceipt(id))) return reply.code(404).send({ error: 'Receipt not found' });
    const result = await approveReceipt(id);
    if (!result.ok) return reply.code(409).send({ error: result.error });
    return { ok: true };
  });

  app.post('/api/receipts/:id/reject', async (req, reply) => {
    const body = z.object({ reason: z.string().optional() }).parse(req.body ?? {});
    const id = Number((req.params as any).id);
    if (!(await getReceipt(id))) return reply.code(404).send({ error: 'Receipt not found' });
    const result = await rejectReceipt(id, body.reason);
    if (!result.ok) return reply.code(409).send({ error: result.error });
    return { ok: true };
  });

  app.get('/api/media/:id', async (req, reply) => {
    const media = await getMedia(Number((req.params as any).id));
    if (!media) return reply.code(404).send({ error: 'Archivo no encontrado' });
    const absPath = mediaAbsolutePath(media);
    if (!fs.existsSync(absPath)) return reply.code(404).send({ error: 'Archivo no encontrado' });
    const { type, inline } = safeMediaType(media.mime);
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!inline) reply.header('Content-Disposition', 'attachment');
    return reply.type(type).send(fs.createReadStream(absPath));
  });

  app.get('/api/payment-notifications', async () => listNotifications(50));

  // Setup aids for the payment bridges. Wiring a Yape alert into WABOS involves
  // a phone, an automation app and a secret, and until now the only way to tell
  // whether any of it worked was to make a real payment and hope. These two let
  // the owner prove the plumbing before a customer depends on it.

  // Drop a synthetic alert into the ledger, exactly as the webhook would.
  // It is a REAL row on purpose — the point is to watch it appear in /payments
  // and, if a screenshot is already waiting, to see it resolve the charge.
  app.post('/api/payment-notifications/test', async (req) => {
    const body = z.object({
      amount: z.number().positive().default(1),
      provider: z.enum(['yape', 'plin', 'transfer', 'other']).default('yape'),
      operation_number: z.string().optional(),
      sender_name: z.string().optional(),
    }).parse(req.body ?? {});

    const inserted = await insertNotification({
      source: 'manual',
      provider: body.provider,
      amount: body.amount,
      currency: 'PEN',
      operationNumber: body.operation_number ?? null,
      senderName: body.sender_name ?? 'Prueba WABOS',
      rawText: 'Notificación de prueba generada desde Ajustes.',
      externalId: `test:${Date.now()}`,
    });
    if (inserted) await rekickPendingReceipts();
    return { ok: true, notification: inserted };
  });

  // Connect to the configured mailbox and report what it can actually see.
  // Returns the parse of the most recent matching message so the owner can tell
  // "connected but nothing matched" from "wrong password" — two failures that
  // otherwise look identical from the outside.
  app.post('/api/payment-notifications/test-imap', async () => testImapConnection());


  app.get('/api/analytics', async (req) => {
    const query = z.object({
      range: z.coerce.number().int().min(1).max(365).default(30),
      channel: z.enum(['pos', 'whatsapp', 'ai']).optional(),
    }).parse(req.query ?? {});
    return getAnalytics(query.range, { channel: query.channel });
  });

  // ---- register: sales + cash ledger -----------------------------------------
  // Today's local date (business timezone) when no explicit day is given.
  const todayInBusinessTz = async () => {
    const { timezone } = await getSalesSettings();
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  };
  const dayQuery = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

  const salesChannel = z.enum(['pos', 'whatsapp', 'ai']);
  const dayChannelQuery = dayQuery.extend({ channel: salesChannel.optional() });

  app.get('/api/sales', async (req) => {
    const { day, channel } = dayChannelQuery.parse(req.query ?? {});
    return listSales(day ?? await todayInBusinessTz(), { channel });
  });

  app.get('/api/sales/day-summary', async (req) => {
    const { day, channel } = dayChannelQuery.parse(req.query ?? {});
    return getDaySummary(day ?? await todayInBusinessTz(), { channel });
  });

  // Sales history across days: what was sold, not only how much. The list pages
  // by cursor; the summary carries the period's totals, per-day and per-product.
  const historyQuery = z.object({
    range: z.enum(['today', 'yesterday', '7d', '30d', 'all']).optional(),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    q: z.string().max(100).optional(),
    method: z.string().max(40).optional(),
    channel: salesChannel.optional(),
  });
  // ---- pedidos: every order made on the carta ----------------------------------
  const orderRoute = (fn: (id: number, body: unknown) => Promise<unknown>) => async (req: any, reply: any) => {
    try { return await fn(z.coerce.number().int().positive().parse(req.params.id), req.body ?? {}); }
    catch (err) {
      if (err instanceof OrderError) return reply.code(err.status).send({ error: err.message, code: err.code });
      throw err;
    }
  };
  app.get('/api/orders', async (req) => listOrders(z.object({ view: z.enum(['open', 'closed']).default('open') }).parse(req.query).view));
  app.get('/api/orders/new-count', async () => ({ count: await countNewOrders() }));
  app.post('/api/orders/:id/accept', orderRoute(async (id, body) => {
    const { deliveryFee } = z.object({ deliveryFee: z.number().min(0).max(10_000).optional() }).parse(body);
    const { reply, contactId } = await acceptOrder(id, deliveryFee);
    if (!reply) return { reply: null, sent: false };
    if (!contactId) return { reply, sent: false }; // answered from the shop's own phone
    const conversation = await getOrCreateConversation(contactId);
    return { reply, sent: await sendText({ conversationId: conversation.id, text: reply, fromAi: true, humanized: false }) };
  }));
  app.post('/api/orders/:id/pay', orderRoute(async (id, body) => {
    const { method, done } = z.object({ method: z.string().min(1).max(40), done: z.boolean().default(false) }).parse(body);
    if (!(await getSalesSettings()).paymentMethods.some((m) => m.id === method)) throw new OrderError(400, 'BAD_METHOD', 'Elige cómo te pagaron.');
    await payOrder(id, method, done);
    return { ok: true };
  }));
  app.post('/api/orders/:id/done', orderRoute(async (id) => { await finishOrder(id); return { ok: true }; }));
  app.post('/api/orders/:id/cancel', orderRoute(async (id) => { await cancelOrder(id); return { ok: true }; }));
  app.delete('/api/orders/:id', orderRoute(async (id) => { await deleteOrder(id); return { ok: true }; }));

  // ---- carta digital -------------------------------------------------------------
  const cartaError = (reply: any, err: unknown) => {
    if (err instanceof CartaError) return reply.code(err.status).send({ error: err.message, code: err.code });
    throw err;
  };
  const cartaView = async () => {
    const carta = await getCarta();
    return { ...carta, qr: await QRCode.toDataURL(carta.url, { margin: 2, width: 1024, errorCorrectionLevel: 'M' }), canUpload: isStorageConfigured() };
  };
  app.get('/api/carta', async (_req, reply) => {
    try { return await cartaView(); } catch (err) { return cartaError(reply, err); }
  });
  app.put('/api/carta', async (req, reply) => {
    const body = cartaInput.parse(req.body ?? {});
    try { await saveCarta(body); return await cartaView(); } catch (err) { return cartaError(reply, err); }
  });

  // ---- marca: one place for the logo, the colours and the details (Ajustes → Marca) ----
  const brandView = async () => ({ ...(await getBrand()), canUpload: isStorageConfigured(), texts: await cartaTexts() });
  app.get('/api/brand', brandView);
  app.put('/api/brand', async (req) => { await saveBrand(brandInput.parse(req.body ?? {})); return brandView(); });
  app.put('/api/brand/logo', async (req) => {
    const { logo } = z.object({ logo: z.string().max(500_000, 'El logo es muy pesado').regex(LOGO_RE, 'Logo inválido').nullable() }).parse(req.body ?? {});
    await setBrandImage('logo', logo);
    return { url: logo };
  });
  app.put('/api/brand/photo/:slot', async (req, reply) => {
    const slot = z.enum(['cover', 'background']).parse((req.params as any).slot);
    const { image } = z.object({ image: z.object({ contentType: z.string().min(1), data: z.string().min(1) }).nullable() }).parse(req.body ?? {});
    try {
      if (!image) { await setBrandImage(slot, null); return { url: null }; }
      if (!isStorageConfigured()) return reply.code(503).send({ error: 'El almacenamiento de imágenes no está configurado' });
      const buffer = Buffer.from(image.data, 'base64');
      if (buffer.length === 0) return reply.code(400).send({ error: 'Imagen vacía' });
      if (buffer.length > 5 * 1024 * 1024) return reply.code(413).send({ error: 'La imagen supera 5 MB' });
      const url = await uploadImage(`cartas/${currentBusinessId()}/${slot === 'cover' ? 'portada' : 'fondo'}`, buffer, image.contentType);
      await setBrandImage(slot, url);
      return { url };
    } catch (err: any) {
      if (err instanceof CartaError) return cartaError(reply, err);
      if (err.code === 'BAD_IMAGE') return reply.code(400).send({ error: err.message });
      logger.error({ err }, 'brand photo upload failed');
      return reply.code(502).send({ error: 'No se pudo subir la imagen' });
    }
  });
  app.put('/api/carta/products/:id', async (req, reply) => {
    const body = cartaProductInput.parse(req.body ?? {});
    try { return await saveCartaProduct(z.coerce.number().int().positive().parse((req.params as any).id), body); } catch (err) { return cartaError(reply, err); }
  });

  // ---- comprobantes (nota de venta ours; boleta/factura through Nubefact) ----
  const docError = (reply: any, err: unknown) => {
    if (err instanceof DocumentError) return reply.code(err.status).send({ error: err.message, code: err.code });
    throw err;
  };
  app.get('/api/documents/profile', async () => getDocumentProfile());
  app.put('/api/documents/profile', async (req) => saveDocumentProfile(profileInput.parse(req.body ?? {})));
  app.get('/api/sales/:id/document', async (req, reply) => {
    const id = Number((req.params as any).id);
    try { return { ...(await getSaleDocument(id)), sunat: await getSaleSunat(id) }; } catch (err) { return docError(reply, err); }
  });
  app.get('/api/sunat', async () => getSunatAccount());
  app.put('/api/sunat', async (req, reply) => {
    const body = accountInput.parse(req.body ?? {});
    try { return await saveSunatAccount(body); } catch (err) { return docError(reply, err); }
  });
  app.delete('/api/sunat', async (_req, reply) => {
    try { await disconnectSunat(); return { ok: true }; } catch (err) { return docError(reply, err); }
  });
  app.post('/api/sales/:id/sunat', async (req, reply) => {
    const body = issueInput.parse(req.body ?? {});
    try { return await issueDocument(Number((req.params as any).id), body); } catch (err) { return docError(reply, err); }
  });
  app.post('/api/sunat/documents/:id/refresh', async (req, reply) => {
    try { return await refreshDocument(Number((req.params as any).id)); } catch (err) { return docError(reply, err); }
  });
  app.post('/api/sunat/documents/:id/void', async (req, reply) => {
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Escribe el motivo').max(100) }).parse(req.body ?? {});
    try { return await voidDocument(Number((req.params as any).id), reason); } catch (err) { return docError(reply, err); }
  });
  app.put('/api/sales/:id/document', async (req, reply) => {
    const body = documentInput.parse(req.body ?? {});
    try { return await saveSaleDocument(Number((req.params as any).id), body); } catch (err) { return docError(reply, err); }
  });

  app.get('/api/sales/history', async (req) => {
    const { cursor, limit, ...filter } = historyQuery.extend({
      cursor: z.string().max(40).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }).parse(req.query ?? {});
    return listSalesHistory(filter, { cursor, limit });
  });
  app.get('/api/sales/history/summary', async (req) => getSalesHistorySummary(historyQuery.parse(req.query ?? {})));

  app.post('/api/sales', async (req, reply) => {
    const body = z.object({
      items: z.array(z.object({
        productId: z.number().int().nullable().optional(),
        name: z.string().min(1),
        qty: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        unitCost: z.number().nonnegative().nullable().optional(),
      })).min(1),
      paymentMethod: z.string().min(1),
      discount: z.number().nonnegative().optional(),
      note: z.string().optional(),
      contactId: z.number().int().nullable().optional(),
    }).parse(req.body);
    try {
      const sale = await createSale({ ...body, channel: 'pos' });
      return reply.code(201).send(sale);
    } catch (err: any) {
      if (err?.code === 'BAD_REFERENCE') return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  // The register's camera: a photo of one product → which catalog item it is.
  // Candidates are ids only; the dashboard already holds the product rows.
  app.post('/api/pos/identify', async (req, reply) => {
    const body = z.object({
      image: z.string().min(1).max(4 * 1024 * 1024), // base64, no data: URI prefix
      mime: z.string().default('image/jpeg'),
    }).parse(req.body);
    if (!isIdentifierAvailable()) {
      return reply.code(409).send({ error: 'La IA no está configurada (falta ANTHROPIC_API_KEY)' });
    }
    const biz = String(currentBusinessId());
    if (limits.aiVision.hit(biz)) return tooMany(reply, limits.aiVision, biz);
    if (!(await isAiSpendWithinLimit())) return reply.code(429).send({ error: AI_SPEND_REACHED, code: 'AI_SPEND_LIMIT' });
    const catalog = await many<CatalogEntry>(
      `SELECT id, name, sku, category, description, image_path FROM products
        WHERE business_id = $1 AND active = 1 ORDER BY name LIMIT 2000`,
      [currentBusinessId()],
    );
    if (catalog.length === 0) return { candidates: [], code: null, description: '', hint: '' };
    try {
      const { usage, passes: _passes, ...result } = await identifyProduct(body.image, body.mime, catalog);
      // Tokens only: a scan is metered for cost, never against the auto-reply cap.
      await recordAiUsage(usage).catch(() => {});
      return result;
    } catch (err) {
      logger.error({ err }, 'product identification failed');
      return reply.code(502).send({ error: 'No se pudo identificar el producto. Intenta otra vez.' });
    }
  });

  // Assign products to a lineless WhatsApp/AI sale, so it finally moves stock.
  app.post('/api/sales/:id/items', async (req, reply) => {
    const body = z.object({
      items: z.array(z.object({
        productId: z.number().int().nullable().optional(),
        name: z.string().min(1),
        qty: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        unitCost: z.number().nonnegative().nullable().optional(),
      })).min(1),
    }).parse(req.body);
    const res = await attachSaleItems(Number((req.params as any).id), body.items);
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  app.post('/api/sales/:id/void', async (req, reply) => {
    const res = await voidSale(Number((req.params as any).id));
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  app.delete('/api/sales/:id', async (req, reply) => {
    const res = await deleteSale(Number((req.params as any).id));
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  app.get('/api/cash-movements', async (req) => {
    const { day } = dayQuery.parse(req.query ?? {});
    return listCashMovements(day ?? await todayInBusinessTz());
  });

  app.post('/api/cash-movements', async (req, reply) => {
    const body = z.object({
      kind: z.enum(['expense', 'income', 'adjustment']),
      amount: z.number().positive(),
      method: z.string().optional(),
      category: z.string().optional(),
      note: z.string().optional(),
    }).parse(req.body);
    const row = await addCashMovement(body);
    return reply.code(201).send(row);
  });

  app.get('/api/cash/position', async (req) => {
    const { day } = dayQuery.parse(req.query ?? {});
    return getCashPosition(day ?? await todayInBusinessTz());
  });

  // The cash day. `suggestedOpening` is what to prefill the apertura with, so the
  // shopkeeper confirms a number instead of inventing one.
  app.get('/api/cash/session', async (req) => {
    const { day } = dayQuery.parse(req.query ?? {});
    const d = day ?? await todayInBusinessTz();
    const suggestion = await suggestOpening(d);
    return {
      day: d, session: await getCashSession(d),
      suggestedOpening: suggestion.amount, suggestedFrom: suggestion.from, suggestedClosed: suggestion.closed,
    };
  });

  app.post('/api/cash/session/open', async (req, reply) => {
    const body = z.object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      amount: z.number().nonnegative(),
    }).parse(req.body ?? {});
    const res = await openCashDay({ day: body.day ?? await todayInBusinessTz(), amount: body.amount });
    if (!res.ok) return reply.code(400).send(res);
    return res.session;
  });

  app.post('/api/cash/session/close', async (req, reply) => {
    const body = z.object({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      counted: z.number().nonnegative(),
      note: z.string().max(300).optional(),
    }).parse(req.body ?? {});
    const res = await closeCashDay({ day: body.day ?? await todayInBusinessTz(), counted: body.counted, note: body.note });
    if (!res.ok) return reply.code(400).send(res);
    return res.session;
  });

  app.post('/api/cash/session/reopen', async (req, reply) => {
    const { day } = dayQuery.parse(req.body ?? {});
    const res = await reopenCashDay(day ?? await todayInBusinessTz());
    if (!res.ok) return reply.code(400).send(res);
    return res;
  });

  app.get('/api/sales/payment-methods', async () => (await getSalesSettings()).paymentMethods);

  // ---- daily digest (Cierre de día) ------------------------------------------
  app.get('/api/digest/preview', async () => composeDigest(await todayInBusinessTz()));

  app.post('/api/digest/send-now', async (_req, reply) => {
    const res = await sendDigestNow();
    return reply.send(res);
  });

  // ---- backups + data export -------------------------------------------------
  // Operator-level latest-backup status (no file paths leaked to tenants).
  app.get('/api/backups/latest', async () => {
    const b = await latestBackup();
    if (!b) return { configured: !!config.backupDir, latest: null };
    return { configured: !!config.backupDir, latest: { size_bytes: b.size_bytes, total_rows: b.total_rows, status: b.status, created_at: b.created_at } };
  });
  // Running one snapshots EVERY tenant's tables, so it is an operator action:
  // admin-only, like the rest of the cross-tenant console.
  app.post('/api/backups/run', async (req, reply) => {
    if (!(await isAdminUser((req as any).uid))) return reply.code(403).send({ error: 'Acceso restringido' });
    return reply.send(await runBackup());
  });

  // Per-business data export (self-serve). JSON bundle of the tenant's own rows.
  const EXPORT_TABLES = ['products', 'contacts', 'sales', 'cash_movements', 'charges',
    'stock_movements', 'stock_entries', 'cash_sessions'] as const;
  app.get('/api/export', async () => {
    const biz = currentBusinessId();
    const bundle: Record<string, any[]> = {};
    for (const t of EXPORT_TABLES) bundle[t] = await many(`SELECT * FROM ${t} WHERE business_id = $1 ORDER BY id`, [biz]);
    // Line-item tables have no business_id of their own — reach them through their parent.
    bundle.sale_items = await many(
      `SELECT si.* FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.business_id = $1 ORDER BY si.id`, [biz]);
    bundle.stock_entry_items = await many(
      `SELECT i.* FROM stock_entry_items i JOIN stock_entries e ON e.id = i.entry_id WHERE e.business_id = $1 ORDER BY i.id`, [biz]);
    return { exportedAt: Date.now(), businessId: biz, ...bundle };
  });

  // One table as CSV (for a spreadsheet).
  app.get('/api/export.csv', async (req, reply) => {
    const { table } = z.object({ table: z.enum(EXPORT_TABLES) }).parse(req.query ?? {});
    const rows = await many(`SELECT * FROM ${table} WHERE business_id = $1 ORDER BY id`, [currentBusinessId()]);
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const csv = [cols.join(','), ...rows.map((r: any) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
    return reply.header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${table}.csv"`).send(csv);
  });

  // ---- web push ---------------------------------------------------------------
  app.get('/api/push/vapid', async () => ({ enabled: isPushConfigured(), publicKey: vapidPublicKey() }));

  app.post('/api/push/subscribe', async (req, reply) => {
    if (!isPushConfigured()) return reply.code(503).send({ error: 'Las notificaciones no están configuradas' });
    const body = z.object({
      endpoint: z.string().url(),
      keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }).parse(req.body);
    await saveSubscription(body);
    return { ok: true };
  });

  app.post('/api/push/unsubscribe', async (req) => {
    const body = z.object({ endpoint: z.string() }).parse(req.body ?? {});
    await removeSubscription(body.endpoint);
    return { ok: true };
  });

  // Native (Capacitor) push: register/unregister an FCM/APNs device token.
  app.post('/api/push/register-device', async (req) => {
    const body = z.object({ platform: z.enum(['ios', 'android']), token: z.string().min(1) }).parse(req.body);
    await saveDeviceToken(body.platform, body.token);
    return { ok: true };
  });

  app.post('/api/push/unregister-device', async (req) => {
    const body = z.object({ token: z.string() }).parse(req.body ?? {});
    await removeDeviceToken(body.token);
    return { ok: true };
  });

  // ---- payment-notification webhook (per-business secret, NOT dashboard token) ----
  app.post('/api/webhooks/payment', async (req, reply) => {
    // The webhook runs outside the auth hook, so resolve the tenant from the
    // secret: it's the business whose payments_webhook_secret matches.
    // Failed secrets are counted per IP: the lookup spans every tenant, so an
    // unthrottled endpoint would let anyone guess a weak secret of any shop.
    const ip = clientIp(req);
    if (limits.webhookFail.isLimited(ip)) return tooMany(reply, limits.webhookFail, ip);
    const provided = String(req.headers['x-wabos-secret'] ?? '');
    const owner = provided
      ? await one<{ business_id: number }>(
        "SELECT business_id FROM settings WHERE key = 'payments_webhook_secret' AND value = $1 LIMIT 1", [provided])
      : undefined;
    if (!owner) {
      limits.webhookFail.hit(ip);
      return reply.code(401).send({ error: 'Unauthorized' });
    }

    const body = z.object({
      provider: z.enum(['yape', 'plin', 'transfer', 'other']).nullable().optional(),
      amount: z.number().nullable().optional(),
      currency: z.string().default('PEN'),
      operation_number: z.string().nullable().optional(),
      sender_name: z.string().nullable().optional(),
      raw_text: z.string().nullable().optional(),
      received_at: z.number().int().nullable().optional(),
      external_id: z.string().min(1),
    }).parse(req.body);

    return runWithBusiness(owner.business_id, async () => {
      const inserted = await insertNotification({
        source: 'webhook',
        provider: body.provider ?? null,
        amount: body.amount ?? null,
        currency: body.currency,
        operationNumber: body.operation_number ?? null,
        senderName: body.sender_name ?? null,
        rawText: body.raw_text ?? null,
        receivedAt: body.received_at ?? null,
        externalId: body.external_id,
      });
      if (inserted) await rekickPendingReceipts(); // resolve any screenshot already waiting
      return { ok: true, duplicate: inserted === null };
    });
  });

  // ---- billing webhook (provider-neutral; signature-verified inside the module) ----
  app.post('/api/webhooks/billing', async (req, reply) => {
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!rawBody) return reply.code(400).send({ error: 'Missing body' });
    try {
      await handleWebhook(rawBody, req.headers as Record<string, string | undefined>);
      return { received: true };
    } catch (err: any) {
      if (err.code === 'BILLING_DISABLED') return reply.code(503).send({ error: err.message });
      logger.warn({ err }, 'billing webhook rejected');
      return reply.code(400).send({ error: 'Webhook error' });
    }
  });

  // ---- Flow ----------------------------------------------------------------
  // Flow posts a form with only a token. The notice proves nothing by itself:
  // confirmFlowPayment asks Flow what was really paid.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(body as string))));
  const flowToken = (req: any): string => {
    const t = req.body?.token ?? req.query?.token;
    return typeof t === 'string' && t.length <= 200 ? t : '';
  };
  app.post('/api/webhooks/flow', async (req, reply) => {
    const token = flowToken(req);
    if (!token) return reply.code(400).send({ error: 'Missing token' });
    try {
      await confirmFlowPayment(token);
      return { received: true };
    } catch (err) {
      logger.error({ err }, 'flow notice failed'); // the sweep asks again in minutes
      return reply.code(502).send({ error: 'Try again' });
    }
  });
  // Flow sends the customer back with a POST, which a page can't receive.
  app.route({
    method: ['GET', 'POST'], url: '/api/billing/flow/return',
    handler: async (req, reply) => {
      const paid = await confirmFlowPayment(flowToken(req)).catch(() => false);
      return reply.redirect(`${config.dashboardUrl}/settings?tab=plan&billing=${paid ? 'success' : 'pending'}`, 303);
    },
  });

  // Back from linking a Yape or card.
  app.route({
    method: ['GET', 'POST'], url: '/api/billing/flow/linked',
    handler: async (req, reply) => {
      const token = flowToken(req);
      const on = token ? await finishAutoRenew(token).catch((err) => { logger.warn({ err }, 'flow link check failed'); return false; }) : false;
      return reply.redirect(`${config.dashboardUrl}/settings?tab=plan&auto=${on ? 'on' : 'failed'}`, 303);
    },
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) {
      // Deduped: three empty fields shouldn't read "Completa…, Completa…, Completa…".
      return reply.code(400).send({ error: [...new Set(err.errors.map((e) => e.message))].join(' · ') });
    }
    if ((err as any).code === 'PLAN_LIMIT') {
      return reply.code(402).send({ error: (err as Error).message });
    }
    // Fastify's own client errors (body too large, bad JSON, bad content type)
    // keep their 4xx instead of turning into a 500.
    const status = Number((err as any).statusCode);
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: (err as Error).message });
    }
    const ref = randomUUID().slice(0, 8);
    logger.error({ err, ref }, 'API error');
    return reply.code(500).send({ error: publicErrorMessage(err), ref });
  });

  return app;
}

export async function startApi() {
  const app = await buildApi();
  await app.listen({ port: config.port, host: '0.0.0.0' });
  logger.info(`API listening on http://localhost:${config.port}`);
  return app;
}
