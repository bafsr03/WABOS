import { describe, it, expect } from 'vitest';
import { isAllowedSender, senderAuthVerdict } from './payment-email-poller.js';

// A payment email becomes ground truth for auto-confirming a screenshot, so
// "who sent it" must be the bank, not anyone who can type a From header.

describe('payment email sender allow-list', () => {
  it('accepts the bank domains and their subdomains', () => {
    expect(isAllowedSender('notificaciones@yape.com.pe')).toBe(true);
    expect(isAllowedSender('alertas@mail.viabcp.com')).toBe(true);
    expect(isAllowedSender('Alertas@INTERBANK.PE')).toBe(true);
  });

  it('rejects look-alike domains that merely contain a bank domain', () => {
    expect(isAllowedSender('pagos@yape.com.pe.attacker.net')).toBe(false);
    expect(isAllowedSender('pagos@notyape.com.pe')).toBe(false);
    expect(isAllowedSender('yape.com.pe@gmail.com')).toBe(false);
    expect(isAllowedSender('')).toBe(false);
  });
});

describe('sender authentication (top Authentication-Results)', () => {
  const from = 'notificaciones@yape.com.pe';

  it('passes DMARC-aligned mail', () => {
    expect(senderAuthVerdict('mx.google.com; dkim=pass header.i=@yape.com.pe; spf=pass; dmarc=pass (p=REJECT) header.from=yape.com.pe', from)).toBe('pass');
  });

  it('fails a spoofed From that the provider flagged', () => {
    expect(senderAuthVerdict('mx.google.com; dkim=none; spf=fail smtp.mailfrom=evil.net; dmarc=fail (p=NONE) header.from=yape.com.pe', from)).toBe('fail');
  });

  it('without a DMARC verdict, requires DKIM signed by the From domain', () => {
    expect(senderAuthVerdict('mx.example.net; dkim=pass header.d=yape.com.pe', from)).toBe('pass');
    expect(senderAuthVerdict('mx.example.net; dkim=pass header.d=attacker.net; spf=pass', from)).toBe('fail');
  });

  it('is unknown when the provider adds no header', () => {
    expect(senderAuthVerdict(null, from)).toBe('unknown');
  });
});
