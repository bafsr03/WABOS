import { createPrivateKey, sign } from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { logger } from '../logger.js';

// Outbound transactional email over SMTP, or through the wabos-mail Worker
// (ops/mail). When neither is configured,
// email is disabled and callers fall back to logging — so dev works with no
// setup and production works once the SMTP_* env vars are set.

const transport = config.smtpHost
  ? nodemailer.createTransport({
      host: config.smtpHost,
      port: config.smtpPort,
      secure: config.smtpPort === 465, // 465 = implicit TLS; 587 = STARTTLS
      auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
    })
  : null;

const workerKey = config.mailWorkerUrl && config.mailSigningKey
  ? createPrivateKey({ key: Buffer.from(config.mailSigningKey, 'base64'), format: 'der', type: 'pkcs8' })
  : null;

export function isEmailEnabled(): boolean {
  return transport !== null || workerKey !== null;
}

// Nobody reads the sending address, which may not even be on wabos.co.
const REPLY_TO = 'support@wabos.co';

export async function sendMail(mail: { to: string; subject: string; text: string; html?: string; replyTo?: string }): Promise<void> {
  const opts = { replyTo: REPLY_TO, ...mail };
  if (!transport && workerKey) {
    const body = JSON.stringify(opts);
    const time = String(Math.floor(Date.now() / 1000));
    const res = await fetch(config.mailWorkerUrl, {
      method: 'POST', body, signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': 'application/json', 'x-time': time, 'x-signature': sign(null, Buffer.from(`${time}\n${body}`), workerKey).toString('base64') },
    });
    if (!res.ok) throw new Error(`mail worker answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  if (!transport) {
    logger.warn({ to: opts.to, subject: opts.subject }, 'email disabled (no SMTP) — not sent');
    return;
  }
  await transport.sendMail({ from: config.smtpFrom, ...opts });
}

// Password-reset email. Logs the link when email is disabled so a dev can still
// complete the flow from the console.
export async function sendPasswordReset(to: string, link: string): Promise<void> {
  if (!isEmailEnabled()) {
    // The link IS the account: anyone who can read the logs could use it. Only
    // print it in development; production just says email is off.
    if (process.env.NODE_ENV === 'production') {
      logger.warn('password reset requested but SMTP is not configured — no email sent (set SMTP_*)');
    } else {
      logger.info({ to, link }, 'PASSWORD RESET LINK (email disabled — copy this to reset)');
    }
    return;
  }
  await sendMail({
    to,
    subject: 'Restablece tu contraseña de WABOS',
    text: `Recibimos una solicitud para restablecer tu contraseña.\n\nAbre este enlace para elegir una nueva (válido por 1 hora):\n${link}\n\nSi no fuiste tú, ignora este correo.`,
    html: `<p>Recibimos una solicitud para restablecer tu contraseña.</p>
<p><a href="${link}">Elegir una nueva contraseña</a> (válido por 1 hora).</p>
<p style="color:#888">Si no fuiste tú, ignora este correo.</p>`,
  });
}
