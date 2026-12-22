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

/**
 * One CSV cell, quoted when needed and neutralised against formula injection:
 * Excel and Sheets execute a cell that starts with = + - @ (or a tab/CR before
 * one), and exported text includes things customers typed, like their
 * WhatsApp name. Such cells get a leading apostrophe, which spreadsheets show
 * as plain text. Plain numbers ("-5", "12.50") are left alone.
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Undo csvCell's apostrophe on re-import, so export → edit → import round-trips. */
export function csvUnescape(s: string): string {
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

/**
 * Content types /api/media may serve inline. Media files are whatever a
 * WhatsApp sender attached, with the mime they declared: served as-is, an
 * "image" declared text/html would run as a page on the dashboard origin.
 */
const INLINE_MEDIA = /^(image\/(jpeg|png|gif|webp|heic|heif|avif)|audio\/[a-z0-9.+-]+|video\/(mp4|3gpp|quicktime|webm))(;.*)?$/i;
export function safeMediaType(mime: string | null | undefined): { type: string; inline: boolean } {
  const m = (mime ?? '').trim();
  return INLINE_MEDIA.test(m) ? { type: m, inline: true } : { type: 'application/octet-stream', inline: false };
}
