import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// Outbound connections to hosts a TENANT typed in (the Cuadra intake URL, the
// IMAP server). Without a check, any shop owner could point them at the
// engine's own network (Postgres, the WhatsApp container, the cloud metadata
// endpoint) and read the answers back through the error the dashboard or the
// owner's WhatsApp shows them.

/** True for addresses that are not on the public internet. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 100 && b >= 64 && b <= 127)   // CGNAT
      || (a === 169 && b === 254)             // link-local, cloud metadata
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)               // 192.0.0.0/24 + TEST-NET-1
      || (a === 198 && (b === 18 || b === 19)) // benchmarking
      || a >= 224;                            // multicast + reserved
  }
  const v6 = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (v6 === '::' || v6 === '::1') return true;
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  return /^(fc|fd|fe[89ab]|ff)/.test(v6) || v6.startsWith('64:ff9b:') || v6.startsWith('2001:db8');
}

export class EgressBlockedError extends Error {
  constructor(message = 'Ese servidor no está permitido: debe ser una dirección pública de internet.') {
    super(message);
  }
}

/**
 * Throws EgressBlockedError unless every address `host` resolves to is
 * public. Enforced in production only, so local development can still point
 * Cuadra at localhost. (Resolution and connection are separate steps, so a
 * hostile DNS server could still rebind in between; this stops the plain
 * cases, which are the ones that need no infrastructure.)
 */
export async function assertPublicHost(
  host: string,
  opts: { enforce?: boolean; resolve?: (h: string) => Promise<string[]> } = {},
): Promise<void> {
  const enforce = opts.enforce ?? process.env.NODE_ENV === 'production';
  if (!enforce) return;
  const h = host.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) {
    throw new EgressBlockedError();
  }
  const addresses = isIP(h)
    ? [h]
    : await (opts.resolve ?? (async (name) => (await lookup(name, { all: true })).map((a) => a.address)))(h)
      .catch(() => { throw new EgressBlockedError('No se encontró ese servidor.'); });
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new EgressBlockedError();
}

/** For a tenant-supplied URL: https only in production, public host. */
export async function assertPublicUrl(
  url: string,
  opts: { enforce?: boolean; resolve?: (h: string) => Promise<string[]> } = {},
): Promise<void> {
  const enforce = opts.enforce ?? process.env.NODE_ENV === 'production';
  if (!enforce) return;
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new EgressBlockedError('La URL no es válida.'); }
  if (parsed.protocol !== 'https:') throw new EgressBlockedError('La URL debe empezar con https://');
  await assertPublicHost(parsed.hostname, { ...opts, enforce });
}
