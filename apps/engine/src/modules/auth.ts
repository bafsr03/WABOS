import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';
import { one, many, none, setSetting } from '../db/index.js';
import { config } from '../config.js';
import { runWithBusiness } from '../context.js';
import { purgeBusiness } from './reset.js';
import { notifyOwner } from './owner-notices.js';
import { hashPassword, needsRehash, verifyPassword } from './password.js';

// Google's public signing keys (cached by jose). Used to verify the ID token the
// "Sign in with Google" button returns.
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

// Built-in email/password auth. Passwords are argon2-hashed; sessions are stateless
// JWTs (30-day) the dashboard stores where the old static token lived. A user owns
// one or more businesses through memberships; v1 issues a single owner membership.

const secret = new TextEncoder().encode(config.jwtSecret);

export interface User { id: number; email: string }

/**
 * Where a signup came from, captured once at business creation and never
 * updated — this is first-touch attribution, not last-touch.
 *
 * Every field is optional because direct traffic legitimately carries none of
 * them. The dashboard reads UTMs off the landing URL and stashes them for the
 * session; the engine only sanitises and stores.
 */
export interface Attribution {
  utm_source?: string; utm_medium?: string; utm_campaign?: string;
  utm_content?: string; utm_term?: string;
  referrer?: string; landing_path?: string;
}

const ATTRIBUTION_FIELDS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'referrer', 'landing_path',
] as const;

/** These land in an admin table and a GROUP BY, so cap them and drop blanks. */
const MAX_ATTRIBUTION_LEN = 200;
function cleanAttribution(a: Attribution | undefined): Attribution {
  const out: Attribution = {};
  if (!a) return out;
  for (const k of ATTRIBUTION_FIELDS) {
    const v = a[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, MAX_ATTRIBUTION_LEN);
  }
  return out;
}

/**
 * The one place a business row is created. Registration, Google's first
 * sign-in and the workspace switcher all go through here so the column list
 * (and the 'free' starting tier) can only drift in one file.
 */
async function insertBusiness(name: string, attribution?: Attribution) {
  const attr = cleanAttribution(attribution);
  const keys = ATTRIBUTION_FIELDS.filter((k) => attr[k] !== undefined);
  const cols = ['name', 'plan_tier', ...keys].join(', ');
  // $1 is the name; plan_tier is a literal so the starting tier stays visible here.
  const values = ["$1", "'free'", ...keys.map((_, i) => `$${i + 2}`)].join(', ');
  return (await one<{ id: number; name: string; plan_tier: string }>(
    `INSERT INTO businesses (${cols}) VALUES (${values}) RETURNING id, name, plan_tier`,
    [name, ...keys.map((k) => attr[k]!)],
  ))!;
}
export interface BusinessLite { id: number; name: string; plan_tier: string; role: string }

async function issueToken(userId: number): Promise<string> {
  return new SignJWT({ uid: userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(secret);
}

// Returns the user id encoded in a valid token, or null if missing/invalid/
// expired, issued before the user's last password change/reset, or the user
// no longer exists.
export async function verifyToken(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    const uid = payload.uid;
    if (typeof uid !== 'number') return null;
    const row = await one<{ sessions_valid_after: string | number }>(
      'SELECT sessions_valid_after FROM users WHERE id = $1', [uid]);
    if (!row) return null;
    if ((payload.iat ?? 0) < Number(row.sessions_valid_after)) return null;
    return uid;
  } catch {
    return null;
  }
}

/** Sign out every session of a user issued before now (password change/reset). */
async function revokeSessions(userId: number): Promise<void> {
  await none('UPDATE users SET sessions_valid_after = $1 WHERE id = $2', [Math.floor(Date.now() / 1000), userId]);
}

// Give a freshly-created business its starter config + default agent, scoped to
// that business. Mirrors what initDb()'s seedDefaultAgents does for existing rows.
export async function provisionBusiness(businessId: number, name: string): Promise<void> {
  await runWithBusiness(businessId, async () => {
    await setSetting('business_name', name);
    await setSetting('ai_enabled', '1');
    // plan_tier lives on the businesses row (source of truth for entitlements,
    // synced by the billing webhook); new tenants start 'free' via the INSERT.

    await none(
      `INSERT INTO agents (business_id, name, slug, description, is_default, enabled)
       VALUES ($1, 'Asistente', 'default', 'Agente general: atiende cualquier consulta del cliente por defecto.', 1, 1)
       ON CONFLICT (business_id, slug) DO NOTHING`,
      [businessId],
    );
  });
}

export async function registerUser(email: string, password: string, businessName: string, attribution?: Attribution): Promise<{ token: string; user: User; business: BusinessLite }> {
  const normalized = email.trim().toLowerCase();
  if (await one('SELECT id FROM users WHERE lower(email) = $1', [normalized])) {
    throw Object.assign(new Error('Ese correo ya está registrado'), { code: 'EMAIL_TAKEN' });
  }
  const hash = await hashPassword(password);
  const user = (await one<User>('INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email', [normalized, hash]))!;
  const business = await insertBusiness(businessName, attribution);
  await none('INSERT INTO memberships (user_id, business_id, role) VALUES ($1, $2, $3)', [user.id, business.id, 'owner']);
  await provisionBusiness(business.id, businessName);
  await notifyOwner(`Registro nuevo: \"${businessName}\" (${user.email})`);
  return { token: await issueToken(user.id), user, business: { ...business, role: 'owner' } };
}

// Create a new workspace owned by an existing user (the switcher's "+ Nuevo
// espacio"). Same business+membership+provision as registration, minus the user.
export async function createBusinessForUser(userId: number, name: string): Promise<BusinessLite> {
  const business = await insertBusiness(name);
  await none('INSERT INTO memberships (user_id, business_id, role) VALUES ($1, $2, $3)', [userId, business.id, 'owner']);
  await provisionBusiness(business.id, name);
  return { ...business, role: 'owner' };
}

// Verified against when the email is unknown, so a login for a missing
// account costs the same argon2 work as a real one (no timing oracle for
// which emails are registered).
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword(randomUUID()));

export async function loginUser(email: string, password: string): Promise<{ token: string; user: User }> {
  const row = await one<{ id: number; email: string; password_hash: string }>(
    'SELECT id, email, password_hash FROM users WHERE lower(email) = $1', [email.trim().toLowerCase()],
  );
  if (!row) await verifyPassword(await getDummyHash(), password).catch(() => false);
  if (!row || !(await verifyPassword(row.password_hash, password))) {
    throw Object.assign(new Error('Correo o contraseña incorrectos'), { code: 'INVALID_CREDENTIALS' });
  }
  if (needsRehash(row.password_hash)) {
    await none('UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3',
      [await hashPassword(password), row.id, row.password_hash]);
  }
  return { token: await issueToken(row.id), user: { id: row.id, email: row.email } };
}

// Change the password of a logged-in user: verify the current one, then re-hash.
// (Google-only accounts have a random hash they don't know — they set a password
// via the forgot/reset flow instead.)
// Every other session (another device, a stolen token) is signed out; the
// caller gets a fresh token so the device that made the change stays in.
export async function changePassword(userId: number, current: string, next: string): Promise<{ token: string }> {
  const row = await one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!row || !(await verifyPassword(row.password_hash, current))) {
    throw Object.assign(new Error('La contraseña actual es incorrecta'), { code: 'INVALID_CREDENTIALS' });
  }
  await none('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(next), userId]);
  await revokeSessions(userId);
  return { token: await issueToken(userId) };
}

// Verify a Google ID token, then log the user in (or create the account +
// business on first sign-in, same as registerUser). The email is the identity —
// a Google user with the same email as a password account signs into it.
export async function loginWithGoogle(credential: string, attribution?: Attribution): Promise<{ token: string; user: User; business?: BusinessLite }> {
  if (!config.googleClientId) {
    throw Object.assign(new Error('El inicio con Google no está configurado'), { code: 'GOOGLE_NOT_CONFIGURED' });
  }
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(credential, GOOGLE_JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: config.googleClientId,
    }) as any);
  } catch {
    throw Object.assign(new Error('Token de Google inválido'), { code: 'INVALID_CREDENTIALS' });
  }

  const email = String(payload.email ?? '').trim().toLowerCase();
  // Only an address Google has verified may sign in: the email IS the identity
  // here, and an unverified one would open an existing password account.
  if (!email || (payload.email_verified !== true && payload.email_verified !== 'true')) {
    throw Object.assign(new Error('Google no verificó tu correo'), { code: 'INVALID_CREDENTIALS' });
  }

  const existing = await one<User & { verified: number | null }>(
    'SELECT id, email, email_verified_at AS verified FROM users WHERE lower(email) = $1', [email]);
  if (existing) {
    // Nobody ever proved this address was theirs: whoever registered it may not
    // be the person signing in now. Their password and sessions stop here.
    if (existing.verified == null) {
      await none('UPDATE users SET password_hash = $1, email_verified_at = $2 WHERE id = $3',
        [await hashPassword(randomUUID()), Math.floor(Date.now() / 1000), existing.id]);
      await revokeSessions(existing.id);
    }
    return { token: await issueToken(existing.id), user: { id: existing.id, email: existing.email } };
  }

  // First Google sign-in → create the account + a fresh workspace (no password;
  // a random hash keeps the column non-null).
  const hash = await hashPassword(randomUUID());
  const user = (await one<User>('INSERT INTO users (email, password_hash, email_verified_at) VALUES ($1, $2, $3) RETURNING id, email', [email, hash, Math.floor(Date.now() / 1000)]))!;
  const businessName = String(payload.name ?? email.split('@')[0]);
  const business = await insertBusiness(businessName, attribution);
  await none('INSERT INTO memberships (user_id, business_id, role) VALUES ($1, $2, $3)', [user.id, business.id, 'owner']);
  await provisionBusiness(business.id, businessName);
  await notifyOwner(`Registro nuevo: \"${businessName}\" (${user.email})`);
  return { token: await issueToken(user.id), user, business: { ...business, role: 'owner' } };
}

export async function getUser(userId: number): Promise<User | undefined> {
  return one<User>('SELECT id, email FROM users WHERE id = $1', [userId]);
}

// Permanently delete a user and every business they own — all data, agents,
// settings, memberships, and the business rows. Returns the purged business ids
// so the caller can also tear down their WhatsApp sockets. This is the
// data-deletion path (GDPR-style "delete my account").
export async function deleteAccount(userId: number): Promise<number[]> {
  const memberships = await many<{ business_id: number }>('SELECT business_id FROM memberships WHERE user_id = $1', [userId]);
  const purged: number[] = [];
  for (const m of memberships) {
    await runWithBusiness(m.business_id, () => purgeBusiness());
    purged.push(m.business_id);
  }
  await none('DELETE FROM users WHERE id = $1', [userId]); // any remaining memberships cascade
  return purged;
}

export async function listUserBusinesses(userId: number): Promise<BusinessLite[]> {
  return many<BusinessLite>(`
    SELECT b.id, b.name, b.plan_tier, m.role
    FROM memberships m JOIN businesses b ON b.id = m.business_id
    WHERE m.user_id = $1 ORDER BY m.created_at
  `, [userId]);
}

// ---- password reset --------------------------------------------------------
const RESET_TTL_SECONDS = 60 * 60; // 1 hour
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Start a reset: if the email maps to a user, mint a single-use token, store its
// hash, and return the raw token for the caller to email. Returns null when the
// email is unknown (the caller still responds 200 so accounts can't be probed).
export async function requestPasswordReset(email: string): Promise<{ token: string; user: User } | null> {
  const user = await one<User>('SELECT id, email FROM users WHERE lower(email) = $1', [email.trim().toLowerCase()]);
  if (!user) return null;
  const token = randomBytes(32).toString('hex');
  const expires = Math.floor(Date.now() / 1000) + RESET_TTL_SECONDS;
  await none('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [user.id, sha256(token), expires]);
  return { token, user };
}

// Consume a reset token and set a new password. Returns false when the token is
// missing/expired/already used. Invalidates all of the user's outstanding tokens.
export async function resetPassword(token: string, newPassword: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const row = await one<{ id: number; user_id: number }>(
    'SELECT id, user_id FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2',
    [sha256(token), now],
  );
  if (!row) return false;
  const hash = await hashPassword(newPassword);
  await none('UPDATE users SET password_hash = $1, email_verified_at = COALESCE(email_verified_at, $3) WHERE id = $2', [hash, row.user_id, now]);
  await none('UPDATE password_resets SET used_at = $1 WHERE user_id = $2 AND used_at IS NULL', [now, row.user_id]);
  await revokeSessions(row.user_id); // whoever had the account before the reset is out
  return true;
}

// Resolve which business a request acts on. With one membership it's implicit;
// a requested id (X-Business-Id header) must belong to the user.
export async function resolveBusinessForUser(userId: number, requestedId?: number): Promise<number | null> {
  if (requestedId) {
    const ok = await one('SELECT 1 FROM memberships WHERE user_id = $1 AND business_id = $2', [userId, requestedId]);
    return ok ? requestedId : null;
  }
  const row = await one<{ business_id: number }>('SELECT business_id FROM memberships WHERE user_id = $1 ORDER BY created_at LIMIT 1', [userId]);
  return row?.business_id ?? null;
}
