import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { useTempSchema, dropTempSchema } from '../test-helpers/tempSchema.js';

// The WhatsApp bridge. The security property under test is the important one:
// the ledger is what every receipt is checked against, so ONLY the configured
// owner may write to it. A customer forwarding someone else's Yape must not.

let schema: string;
let db: typeof import('../db/index.js');
let bridge: typeof import('./notification-bridge.js');
let notifications: typeof import('./payment-notifications.js');

const OWNER = '51987654321@s.whatsapp.net';
const CUSTOMER = '51911111111@s.whatsapp.net';
const YAPE_ALERT = '¡Yape! Confirmación de pago. Recibiste un pago de S/ 45.00 de ROSA QUISPE. N° de operación: 98765432';

beforeAll(async () => {
  schema = await useTempSchema();
  db = await import('../db/index.js');
  await db.initDb();
  bridge = await import('./notification-bridge.js');
  notifications = await import('./payment-notifications.js');
});

afterAll(async () => { await db.pool.end(); await dropTempSchema(schema); });

beforeEach(async () => {
  await db.none('DELETE FROM payment_notifications');
  await db.setSetting('digest_owner_phone', '987654321');
});

const forward = (jid: string, text: string, id: string) =>
  bridge.ingestForwardedNotification({ jid, text, waMessageId: id });

describe('ingestForwardedNotification', () => {
  it('ingests an alert the owner forwards, and reads the amount off it', async () => {
    const res = await forward(OWNER, YAPE_ALERT, 'wa-1');
    expect(res).toMatchObject({ handled: true, ingested: true });

    const [row] = await notifications.listNotifications();
    expect(row).toMatchObject({ source: 'whatsapp', provider: 'yape', amount: 45 });
    expect(row.operation_number).toBe('98765432');
  });

  it('refuses the same alert from a customer', async () => {
    const res = await forward(CUSTOMER, YAPE_ALERT, 'wa-2');
    expect(res).toEqual({ handled: false, reason: 'not_owner' });
    expect(await notifications.listNotifications()).toHaveLength(0);
  });

  it('trusts nobody when no owner number is configured', async () => {
    await db.setSetting('digest_owner_phone', '');
    expect(await forward(OWNER, YAPE_ALERT, 'wa-3')).toEqual({ handled: false, reason: 'not_owner' });
  });

  it('matches the owner whether or not the setting carries the country code', async () => {
    await db.setSetting('digest_owner_phone', '51987654321');
    expect((await forward(OWNER, YAPE_ALERT, 'wa-4')).ingested).toBe(true);
  });

  it('leaves the owner alone when they message their own number about anything else', async () => {
    const res = await forward(OWNER, 'oye, ¿mandaste el pedido de ayer?', 'wa-5');
    // handled:false means the normal pipeline continues — the business line
    // still works as an ordinary chat for the owner.
    expect(res).toEqual({ handled: false, reason: 'not_a_payment' });
  });

  it('swallows a double-forward instead of double-crediting it', async () => {
    expect((await forward(OWNER, YAPE_ALERT, 'wa-6')).ingested).toBe(true);
    const again = await forward(OWNER, YAPE_ALERT, 'wa-6');
    // Still "handled" — the owner gets told it was already registered, and the
    // AI still must not answer it.
    expect(again).toEqual({ handled: true, ingested: false, reason: 'duplicate' });
    expect(await notifications.listNotifications()).toHaveLength(1);
  });

  it('reads a terse Plin phone alert too', async () => {
    const res = await forward(OWNER, 'Plin: Recibiste S/ 20.50 de Juan P.', 'wa-7');
    expect(res.ingested).toBe(true);
    const [row] = await notifications.listNotifications();
    expect(row).toMatchObject({ provider: 'plin', amount: 20.5 });
  });
});

describe('owner number matching is exact', async () => {
  const { ownerPhoneE164 } = await import('./notification-bridge.js');
  it('normalizes the ways an owner types their number', () => {
    expect(ownerPhoneE164('+51 987 654 321')).toBe('51987654321');
    expect(ownerPhoneE164('0051987654321')).toBe('51987654321');
    expect(ownerPhoneE164('987654321')).toBe('51987654321');
  });
});

describe('a sloppy owner setting does not trust strangers', () => {
  it('ignores a number that merely ends with a too-short setting', async () => {
    await db.setSetting('digest_owner_phone', '21');
    const res = await forward('5491100004321@s.whatsapp.net', YAPE_ALERT, 'wa-short');
    expect(res).toEqual({ handled: false, reason: 'not_owner' });
  });

  it('ignores a foreign number that shares the last 9 digits', async () => {
    await db.setSetting('digest_owner_phone', '987654321');
    const res = await forward('521987654321@s.whatsapp.net', YAPE_ALERT, 'wa-suffix');
    expect(res).toEqual({ handled: false, reason: 'not_owner' });
  });
});
