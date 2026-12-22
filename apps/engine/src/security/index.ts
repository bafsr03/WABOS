import { timingSafeEqual, createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

/**
 * Constant-time string comparison for shared secrets (internal keys, the legacy
 * dashboard token). Both sides are hashed first so the comparison never leaks
 * the secret's length, and an empty expected value never matches anything —
 * an unset secret must mean "nobody", not "everybody with an empty header".
 */
export function safeEqual(provided: string | undefined | null, expected: string | undefined | null): boolean {
  if (!provided || !expected) return false;
  const a = createHash('sha256').update(provided).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Best-effort client IP for rate limiting.
 *
 * Production sits behind Caddy (which overwrites X-Forwarded-For with the real
 * peer unless the peer is a trusted proxy) and, when the domain is proxied,
 * Cloudflare (which sets CF-Connecting-IP). Both headers can be forged by a
 * client that reaches the engine some other way, so this is a throttle key, not
 * an identity: anything that matters is also limited per account.
 */
export function clientIp(req: FastifyRequest): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff ?? '').split(',')[0].trim();
  return first || req.ip;
}
