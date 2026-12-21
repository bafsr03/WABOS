import { describe, it, expect } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import {
  buildMultipart,
  forwardToCuadra,
  intakeMime,
  isAllowedSender,
  isIntakeConfigured,
  parseSenders,
  PermanentIntakeError,
  signBody,
  type IntakeSettings,
} from './cuadra-intake.js';
import { intakeFileName, unwrapDocument } from '../wa/media.js';

// Pure helpers and the wire contract with Cuadra. No DB, no network: fetch is faked.

const settings: IntakeSettings = {
  enabled: true,
  url: 'https://cuadra.example/api/intake/whatsapp',
  keyId: 'key_123',
  secret: 's3cret',
  allowedSenders: ['51999888777'],
  ackText: 'ok',
};

describe('allow-list', () => {
  it('parses mixed separators into unique digit strings', () => {
    expect(parseSenders('+51 999888777, 51999888777\n987654321; x')).toEqual(['51999888777', '987654321']);
  });

  it('matches full numbers and the last 9 digits, never others', () => {
    expect(isAllowedSender(['51999888777'], '51999888777@s.whatsapp.net')).toBe(true);
    expect(isAllowedSender(['999888777'], '51999888777@s.whatsapp.net')).toBe(true);
    expect(isAllowedSender(['51999888777'], '51999888770@s.whatsapp.net')).toBe(false);
    expect(isAllowedSender([], '51999888777@s.whatsapp.net')).toBe(false);
    expect(isAllowedSender(['51999888777'], '')).toBe(false);
  });

  it('is only configured with an http(s) url, key and secret', () => {
    expect(isIntakeConfigured(settings)).toBe(true);
    expect(isIntakeConfigured({ ...settings, enabled: false })).toBe(false);
    expect(isIntakeConfigured({ ...settings, url: 'ftp://x' })).toBe(false);
    expect(isIntakeConfigured({ ...settings, secret: '' })).toBe(false);
  });
});

describe('intakeMime', () => {
  it('accepts invoice formats and falls back to the extension', () => {
    expect(intakeMime('application/pdf')).toBe('application/pdf');
    expect(intakeMime('text/xml; charset=utf-8')).toBe('application/xml');
    expect(intakeMime('application/octet-stream', 'F001-123.XML')).toBe('application/xml');
    expect(intakeMime('image/jpeg')).toBe('image/jpeg');
  });

  it('rejects everything else', () => {
    expect(intakeMime('video/mp4', 'clip.mp4')).toBeNull();
    expect(intakeMime('application/zip', 'facturas.zip')).toBeNull();
    expect(intakeMime(null, null)).toBeNull();
  });
});

describe('unwrapDocument', () => {
  it('finds documents inside caption and ephemeral envelopes', () => {
    const doc = { fileName: 'F001-1.pdf', mimetype: 'application/pdf' };
    expect(unwrapDocument({ documentMessage: doc } as any)).toEqual(doc);
    expect(unwrapDocument({ documentWithCaptionMessage: { message: { documentMessage: doc } } } as any)).toEqual(doc);
    expect(unwrapDocument({ ephemeralMessage: { message: { documentMessage: doc } } } as any)).toEqual(doc);
    expect(unwrapDocument({ imageMessage: {} } as any)).toBeNull();
  });
});

describe('intakeFileName', () => {
  it('keeps good names and fixes missing or wrong extensions', () => {
    expect(intakeFileName('F001-1.pdf', 'X', 'pdf')).toBe('F001-1.pdf');
    expect(intakeFileName('foto.JPEG', 'X', 'jpg')).toBe('foto.JPEG');
    expect(intakeFileName('Factura', 'X', 'pdf')).toBe('Factura.pdf');
    expect(intakeFileName('C:\\docs\\F001-1.xml', 'X', 'xml')).toBe('F001-1.xml');
    expect(intakeFileName(null, 'WAMSG', 'jpg')).toBe('whatsapp-WAMSG.jpg');
  });
});

describe('signature', () => {
  it('is HMAC-SHA256 over "<timestamp>.<sha256(body)>"', () => {
    const body = Buffer.from('hello');
    const sha = createHash('sha256').update(body).digest('hex');
    const want = createHmac('sha256', 's3cret').update(`1700000000.${sha}`).digest('hex');
    expect(signBody('s3cret', 1700000000, body)).toBe(want);
    expect(signBody('other', 1700000000, body)).not.toBe(want);
  });
});

describe('buildMultipart', () => {
  it('carries the fields and the raw file bytes, and escapes the filename', () => {
    const data = Buffer.from([0, 1, 2, 255]);
    const { body, contentType } = buildMultipart({ external_id: 'ABC' }, { name: 'a"b.pdf', mime: 'application/pdf', data });
    const boundary = contentType.split('boundary=')[1];
    const text = body.toString('latin1');
    expect(text).toContain(`--${boundary}\r\nContent-Disposition: form-data; name="external_id"\r\n\r\nABC\r\n`);
    expect(text).toContain('filename="a_b.pdf"');
    expect(body.includes(data)).toBe(true);
    expect(text.endsWith(`--${boundary}--\r\n`)).toBe(true);
  });
});

describe('forwardToCuadra', () => {
  const input = {
    externalId: 'WAMSG1',
    sender: '+51 999 888 777',
    receivedAt: 1700000000,
    file: { name: 'F001-1.pdf', mime: 'application/pdf', data: Buffer.from('%PDF') },
  };

  it('sends a signed request Cuadra can verify', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ document_id: 'doc-1', duplicate: false }), { status: 201 });
    }) as unknown as typeof fetch;

    const result = await forwardToCuadra(settings, input, fake, () => 1700000100);
    expect(result).toEqual({ documentId: 'doc-1', duplicate: false });

    const headers = seen!.init.headers as Record<string, string>;
    expect(seen!.url).toBe(settings.url);
    expect(headers['x-cuadra-key']).toBe('key_123');
    expect(headers['x-cuadra-timestamp']).toBe('1700000100');
    expect(headers['x-cuadra-signature']).toBe(signBody('s3cret', 1700000100, seen!.init.body as Buffer));
    expect((seen!.init.body as Buffer).toString()).toContain('\r\n\r\n51999888777\r\n'); // sender digits only
  });

  it('retries on 5xx/429 and gives up on other 4xx', async () => {
    const respond = (status: number) => (async () => new Response('nope', { status })) as unknown as typeof fetch;
    await expect(forwardToCuadra(settings, input, respond(503))).rejects.not.toBeInstanceOf(PermanentIntakeError);
    await expect(forwardToCuadra(settings, input, respond(429))).rejects.not.toBeInstanceOf(PermanentIntakeError);
    await expect(forwardToCuadra(settings, input, respond(401))).rejects.toBeInstanceOf(PermanentIntakeError);
  });

  it('reports duplicates', async () => {
    const fake = (async () => new Response(JSON.stringify({ document_id: 'doc-1', duplicate: true }))) as unknown as typeof fetch;
    expect(await forwardToCuadra(settings, input, fake)).toEqual({ documentId: 'doc-1', duplicate: true });
  });
});
