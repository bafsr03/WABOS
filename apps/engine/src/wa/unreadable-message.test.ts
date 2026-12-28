import { afterAll, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import makeWASocket, { decodeBinaryNode, initAuthCreds, type BinaryNode, type SignalDataTypeMap, proto } from '@whiskeysockets/baileys';
import pino from 'pino';

// patches/@whiskeysockets__baileys: a message we can't read must still be acked.
// Unacked ones came back on every reconnect and WhatsApp dropped the line every
// 50 minutes (Stand 120, December 2026).
const server = new WebSocketServer({ port: 0 });
afterAll(() => { server.close(); });

it('answers messages it cannot decrypt, and the ones the shop sent from another device', async () => {
  const sent: BinaryNode[] = [];
  server.on('connection', (ws) => ws.on('message', async (raw: Buffer) => {
    // Before the handshake finishes frames are plain: [header] length(3) node.
    const start = raw.subarray(0, 2).toString() === 'WA' ? 4 : raw.subarray(0, 2).toString() === 'ED' ? -1 : 0;
    if (start < 0) return;
    try { sent.push(await decodeBinaryNode(raw.subarray(start + 3))); } catch { /* the handshake itself */ }
  }));
  const creds = initAuthCreds();
  creds.me = { id: '51900000000:5@s.whatsapp.net', lid: '27000000000000:5@lid' };
  creds.account = { details: Buffer.from('d'), accountSignatureKey: Buffer.alloc(32), accountSignature: Buffer.alloc(64), deviceSignature: Buffer.alloc(64) };
  const sock = makeWASocket({
    auth: { creds, keys: { get: async () => ({} as { [id: string]: SignalDataTypeMap[keyof SignalDataTypeMap] }) as any, set: async () => {} } },
    waWebSocketUrl: `ws://127.0.0.1:${(server.address() as any).port}`,
    logger: pino({ level: 'silent' }) as any,
    retryRequestDelayMs: 0,
    defaultQueryTimeoutMs: 1000,
  });
  sock.ev.on('connection.update', () => {});
  await expect.poll(() => sock.ws.isOpen).toBe(true);
  sock.ws.emit('CB:message', {
    tag: 'message',
    attrs: { id: 'UNREADABLE1', from: '51911111111@s.whatsapp.net', type: 'text', t: '1798000000' },
    content: [{ tag: 'enc', attrs: { v: '2', type: 'msg' }, content: Buffer.from('not a real ciphertext') }],
  });
  await expect.poll(() => sent.map((n) => `${n.tag}:${n.attrs.type ?? ''}:${n.attrs.id}`), { timeout: 4000 }).toContain('receipt:retry:UNREADABLE1');
  await expect.poll(() => sent.find((n) => n.tag === 'ack')?.attrs, { timeout: 4000 }).toMatchObject({ id: 'UNREADABLE1', class: 'message', to: '51911111111@s.whatsapp.net', from: '51900000000:5@s.whatsapp.net' });

  // Written on the shop's phone to a customer: the receipt goes to that device, naming the chat.
  sock.ws.emit('CB:message', {
    tag: 'message',
    attrs: { id: 'FROMPHONE1', from: '27000000000000:3@lid', recipient: '88000000000000@lid', type: 'text', t: '1798000000' },
    content: [{ tag: 'plaintext', attrs: {}, content: proto.Message.encode({ conversation: 'hola' }).finish() }],
  });
  await expect.poll(() => sent.find((n) => n.tag === 'receipt' && n.attrs.id === 'FROMPHONE1')?.attrs, { timeout: 4000 })
    .toEqual({ id: 'FROMPHONE1', type: 'sender', to: '27000000000000:3@lid', recipient: '88000000000000@lid' });
  sock.end(undefined);
}, 15_000);
