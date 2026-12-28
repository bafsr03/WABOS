// The wire to Nubefact (PSE/OSE authorised by SUNAT), from its "Manual de
// integración archivo JSON" v3.1. Every operation is a POST to the shop's own
// route with its token.

export interface NubefactAccount { route: string; token: string }

/**
 * `unknown` is not a failure: the document may have been issued and only the
 * answer got lost. Whoever sends one has to ask again before sending another.
 */
export type NubefactResult =
  | { kind: 'ok'; body: Record<string, any> }
  | { kind: 'rejected'; code: number; message: string }
  | { kind: 'unknown'; message: string };

export const CODE = { badToken: 10, badRoute: 11, exists: 23, notFound: 24, internal: 40 } as const;

/** We POST to it from our server, so it can only be Nubefact or one of its resellers. */
export function isNubefactRoute(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.port === '' && u.username === '' && u.password === ''
      && (u.hostname === 'api.nubefact.com' || /^[a-z0-9-]+\.pse\.pe$/.test(u.hostname));
  } catch { return false; }
}

export async function nubefact(account: NubefactAccount, payload: Record<string, unknown>): Promise<NubefactResult> {
  if (!isNubefactRoute(account.route)) return { kind: 'rejected', code: CODE.badRoute, message: 'La ruta no es de Nubefact.' };
  let status = 0;
  let body: any;
  try {
    const res = await fetch(account.route, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { Authorization: account.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    status = res.status;
    body = await res.json();
  } catch { return { kind: 'unknown', message: 'Nubefact no respondió.' }; }

  if (body && typeof body === 'object' && body.errors) {
    const code = Number(body.codigo) || 0;
    const message = String(body.errors).slice(0, 400);
    return code === CODE.internal || status >= 500 ? { kind: 'unknown', message } : { kind: 'rejected', code, message };
  }
  return status === 200 && body?.numero != null ? { kind: 'ok', body } : { kind: 'unknown', message: 'Nubefact respondió algo inesperado.' };
}
