import makeWASocket, {
  BufferJSON,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type AuthenticationCreds,
  type WASocket,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import qrTerminal from 'qrcode-terminal';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { bus } from '../events.js';
import { eachLimit } from '../jobs/schedule.js';
import { getSetting } from '../db/index.js';
import { currentBusinessId, runWithBusiness } from '../context.js';
import { wipeAllData, reconcileLinkedNumber } from '../modules/reset.js';
import { jidToPhone } from '../modules/store.js';
import { handleInbound } from './inbound.js';
import { handleHistorySync } from './history.js';

// Connection manager: one Baileys socket per business, keyed by business_id, each
// with its own on-disk credentials (auth/business_<id>/) and connection state.
// Every socket event runs inside runWithBusiness(bid) so downstream queries and
// emitted events scope to the right tenant.

export type WaStatus = 'disconnected' | 'connecting' | 'qr' | 'connected';

interface Conn {
  status: WaStatus;
  qr: string | null;
  me: { id: string; name?: string } | null;
  sock: WASocket | null;
  stopping: boolean;
  reconnectDelay: number;
  retry: NodeJS.Timeout | null;
  /** Goes up whenever the socket is replaced; events of older sockets are ignored. */
  attempt: number;
  /** Rounds of QR codes shown in a row without a scan. */
  qrRounds: number;
}

const conns = new Map<number, Conn>();

function conn(businessId: number): Conn {
  let c = conns.get(businessId);
  if (!c) {
    c = { status: 'disconnected', qr: null, me: null, sock: null, stopping: false, reconnectDelay: 2000, retry: null, attempt: 0, qrRounds: 0 };
    conns.set(businessId, c);
  }
  return c;
}

function authDirFor(businessId: number): string {
  return path.join(config.rootDir, 'auth', `business_${businessId}`);
}

export function getWaState(businessId: number = currentBusinessId()): { status: WaStatus; qr: string | null; me: Conn['me'] } {
  const c = conn(businessId);
  return { status: c.status, qr: c.qr, me: c.me };
}

export function getSock(businessId: number = currentBusinessId()): WASocket {
  const c = conn(businessId);
  if (!c.sock || c.status !== 'connected') throw new Error('WhatsApp is not connected');
  return c.sock;
}

function setStatus(businessId: number, status: WaStatus, qr: string | null = null) {
  const c = conn(businessId);
  c.status = status;
  c.qr = qr;
  bus.emitEvent({ type: 'wa.status', businessId, status, qr, me: c.me });
}

/** Ends the live socket and any scheduled reconnect: one number, one socket. */
function closeSocket(c: Conn): void {
  c.attempt++; // whatever the old socket still emits is ignored
  if (c.retry) { clearTimeout(c.retry); c.retry = null; }
  const old = c.sock;
  c.sock = null;
  try { old?.end(undefined); } catch { /* already down */ }
}

// Asked once every 6 h, not on every reconnect of every shop. If the lookup is
// slow or down, connect with the last known version.
const VERSION_TTL_MS = 6 * 60 * 60_000;
type WaVersion = [number, number, number];
let waVersion: { value: WaVersion; at: number } | null = null;
async function currentWaVersion(): Promise<WaVersion | undefined> {
  if (waVersion && Date.now() - waVersion.at < VERSION_TTL_MS) return waVersion.value;
  const latest = await Promise.race([
    fetchLatestBaileysVersion().then((v) => v.version as WaVersion).catch(() => null),
    new Promise<null>((resolve) => setTimeout(resolve, 5000, null).unref()),
  ]);
  if (latest) waVersion = { value: latest, at: Date.now() };
  return latest ?? waVersion?.value;
}

/** creds.json through a temp file: a restart mid-write must not cost the shop its session. */
function credsSaver(dir: string, creds: AuthenticationCreds): () => Promise<void> {
  let last: Promise<void> = Promise.resolve();
  return () => (last = last.catch(() => {}).then(async () => {
    const file = path.join(dir, 'creds.json');
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(creds, BufferJSON.replacer));
    await fs.promises.rename(`${file}.tmp`, file);
  }));
}

function scheduleReconnect(businessId: number, c: Conn): void {
  const delay = c.reconnectDelay * (0.75 + Math.random() * 0.5); // spread out: a restart drops every shop at once
  c.reconnectDelay = Math.min(c.reconnectDelay * 2, 60_000);
  if (c.retry) clearTimeout(c.retry);
  c.retry = setTimeout(() => void runWithBusiness(businessId, () => connect(businessId)), delay);
}

// Nobody scanned after this many rounds of codes (~3 min each): stop until the
// owner opens Conexión again. An abandoned signup must not reconnect forever.
const MAX_QR_ROUNDS = 3;

export async function startWhatsApp(businessId: number = currentBusinessId()): Promise<void> {
  const c = conn(businessId);
  c.stopping = false;
  c.qrRounds = 0;
  await connect(businessId);
}

async function connect(businessId: number): Promise<void> {
  const c = conn(businessId);
  closeSocket(c);
  const attempt = c.attempt;
  try {
    await openSocket(businessId, c, attempt);
  } catch (err) {
    if (c.attempt !== attempt || c.stopping) return;
    logger.error({ err, businessId }, 'could not start WhatsApp — will retry');
    setStatus(businessId, 'disconnected');
    scheduleReconnect(businessId, c);
  }
}

async function openSocket(businessId: number, c: Conn, attempt: number): Promise<void> {
  setStatus(businessId, 'connecting');

  const authDir = authDirFor(businessId);
  const { state: authState } = await useMultiFileAuthState(authDir);
  // Asking for a phone code writes the number down before anyone has linked it.
  // Until WhatsApp confirms (creds.account), this is still a new link.
  if (authState.creds.me && !authState.creds.account) {
    authState.creds.me = undefined;
    authState.creds.pairingCode = undefined;
  }
  const saveCreds = credsSaver(authDir, authState.creds);
  const version = await currentWaVersion();
  const syncFullHistory = (await getSetting('history_full_sync', '0')) === '1';
  // Paused, unlinked or restarted while we were reading: that call wins.
  if (c.attempt !== attempt || c.stopping) return;
  const isCurrent = () => c.attempt === attempt;
  logger.info({ version, businessId }, 'starting WhatsApp socket');

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: authState,
    logger: pino({ level: 'silent' }) as any,
    markOnlineOnConnect: false,
    syncFullHistory,
    generateHighQualityLinkPreview: false,
  });
  c.sock = sock;

  sock.ev.on('creds.update', () => {
    if (!isCurrent()) return;
    saveCreds().catch((err) => logger.error({ err, businessId }, 'could not save the WhatsApp session'));
  });

  sock.ev.on('messaging-history.set', (payload) => {
    if (!isCurrent()) return;
    void runWithBusiness(businessId, () =>
      handleHistorySync(payload).catch((err) => logger.error({ err, businessId }, 'history sync handler failed')));
  });

  sock.ev.on('connection.update', (update) => {
    if (!isCurrent()) return;
    void runWithBusiness(businessId, async () => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        logger.info({ businessId }, 'QR code updated — scan it from WhatsApp > Linked Devices');
        // Whoever reads this code can link the shop's WhatsApp: never in production logs.
        if (process.env.NODE_ENV !== 'production') qrTerminal.generate(qr, { small: true });
        setStatus(businessId, 'qr', qr);
      }

      if (connection === 'open') {
        c.reconnectDelay = 2000;
        c.qrRounds = 0;
        const id = sock.user?.id ?? '';
        c.me = { id, name: sock.user?.name };
        // If a different number just linked, reset the connection layer (keeping
        // the brand) so stale texts from the old number never display.
        if (id) await reconcileLinkedNumber(jidToPhone(id)).catch((err) => logger.error({ err, businessId }, 'reconcileLinkedNumber failed'));
        setStatus(businessId, 'connected');
        logger.info({ businessId, user: c.me }, 'WhatsApp connected');
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        c.me = null;
        setStatus(businessId, 'disconnected');

        if (c.stopping) return;

        if (loggedOut) {
          logger.warn({ businessId }, 'session logged out — clearing credentials, a new QR scan is required');
          fs.rmSync(authDirFor(businessId), { recursive: true, force: true });
          void runWithBusiness(businessId, () => startWhatsApp(businessId));
        } else if (!authState.creds.account && ++c.qrRounds >= MAX_QR_ROUNDS) {
          logger.info({ businessId }, 'QR not scanned — waiting for the owner to ask again');
          closeSocket(c);
        } else {
          logger.warn({ businessId, statusCode, reason: lastDisconnect?.error?.message }, `connection closed — reconnecting in ${c.reconnectDelay}ms`);
          scheduleReconnect(businessId, c);
        }
      }
    });
  });

  sock.ev.on('messages.upsert', (upsert) => {
    void runWithBusiness(businessId, () =>
      handleInbound(upsert).catch((err) => logger.error({ err, businessId }, 'inbound handler failed')));
  });
}

/** How long a phone code works: WhatsApp closes an unlinked connection after ~160 s. */
export const PAIRING_CODE_SECONDS = 150;

const refuse = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

/**
 * Links with an 8-character code typed in WhatsApp, for owners whose only screen
 * is the phone that runs it. A fresh connection each time, so the code gets its
 * full lifetime.
 */
export async function pairWithCode(phone: string, businessId: number = currentBusinessId()): Promise<{ code: string; expiresIn: number }> {
  const c = conn(businessId);
  if (c.status === 'connected') throw refuse(409, 'WhatsApp ya está conectado.');
  await startWhatsApp(businessId);
  const attempt = c.attempt;
  for (const until = Date.now() + 20_000; Date.now() < until; await new Promise((r) => setTimeout(r, 150))) {
    if (c.attempt !== attempt || (c.status as WaStatus) === 'connected') break;
    if (c.status !== 'qr' || !c.sock) continue;
    return { code: await c.sock.requestPairingCode(phone), expiresIn: PAIRING_CODE_SECONDS };
  }
  if ((c.status as WaStatus) === 'connected') throw refuse(409, 'WhatsApp ya está conectado.');
  throw refuse(424, 'WhatsApp no respondió. Intenta de nuevo en un momento.');
}

// Unlink the number entirely: log out, WIPE this business's data, re-issue a QR.
export async function logoutWhatsApp(businessId: number = currentBusinessId()): Promise<void> {
  const c = conn(businessId);
  c.stopping = true;
  try { await c.sock?.logout(); } catch { /* socket may already be dead */ }
  closeSocket(c);
  fs.rmSync(authDirFor(businessId), { recursive: true, force: true });
  await wipeAllData();
  c.me = null;
  setStatus(businessId, 'disconnected');
  await startWhatsApp(businessId);
}

// Unlink the current session and re-issue a QR. Does NOT touch data/account_phone:
// reconcileLinkedNumber() decides on the next connect (same number keeps data).
export async function changeNumber(businessId: number = currentBusinessId()): Promise<void> {
  const c = conn(businessId);
  c.stopping = true;
  try { await c.sock?.logout(); } catch { /* already dead */ }
  closeSocket(c);
  fs.rmSync(authDirFor(businessId), { recursive: true, force: true });
  c.me = null;
  setStatus(businessId, 'disconnected');
  await startWhatsApp(businessId);
}

// Pause the socket without clearing auth/data (dashboard sign-out). Reconnect
// resumes with the same number, no QR.
export async function pauseWhatsApp(businessId: number = currentBusinessId()): Promise<void> {
  const c = conn(businessId);
  c.stopping = true;
  closeSocket(c);
  c.me = null;
  setStatus(businessId, 'disconnected');
}

// Account deletion: tear the socket down for good, drop its state from the map,
// and delete its credentials. No reconnect, no QR.
export async function purgeConnection(businessId: number): Promise<void> {
  const c = conns.get(businessId);
  if (c) {
    c.stopping = true;
    closeSocket(c);
    conns.delete(businessId);
  }
  fs.rmSync(authDirFor(businessId), { recursive: true, force: true });
}

export async function reconnectWhatsApp(businessId: number = currentBusinessId()): Promise<void> {
  const c = conn(businessId);
  if (c.status === 'connected' || c.status === 'connecting' || c.status === 'qr') return;
  await startWhatsApp(businessId); // reuses stored creds → reconnects without a new QR
}

// On boot, reconnect every business that already has stored credentials on disk
// (auth/business_<id>/creds.json). New tenants have none — their socket starts
// lazily when they open the Conexión page (POST /api/session/open).
export async function resumeConnections(): Promise<void> {
  const authRoot = path.join(config.rootDir, 'auth');
  let entries: string[] = [];
  try { entries = fs.readdirSync(authRoot); } catch { return; }
  const ids = entries
    .map((entry) => /^business_(\d+)$/.exec(entry)?.[1])
    .filter((id): id is string => Boolean(id) && fs.existsSync(path.join(authRoot, `business_${id}`, 'creds.json')))
    .map(Number);
  await eachLimit(ids, 8, async (businessId) => {
    await runWithBusiness(businessId, () => startWhatsApp(businessId))
      .catch((err) => logger.error({ err, businessId }, 'failed to resume connection'));
  });
}

/** Shutdown: end every socket cleanly, keeping the sessions. */
export function closeAllConnections(): void {
  for (const c of conns.values()) { c.stopping = true; closeSocket(c); }
}
