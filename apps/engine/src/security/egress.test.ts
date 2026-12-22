import { describe, it, expect } from 'vitest';
import { isPrivateAddress, assertPublicHost, assertPublicUrl, EgressBlockedError } from './egress.js';

// Tenant-typed hosts (Cuadra URL, IMAP server) must not reach the private network.

const resolveTo = (...ips: string[]) => async () => ips;

describe('isPrivateAddress', () => {
  it('flags loopback, RFC1918, link-local/metadata, CGNAT and IPv6 local ranges', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.5', '172.31.255.1', '192.168.1.1', '169.254.169.254',
      '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });
  it('lets public addresses through', () => {
    for (const ip of ['8.8.8.8', '172.32.0.1', '104.16.0.1', '2606:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe('assertPublicHost / assertPublicUrl (enforced)', () => {
  const enforce = true;
  it('blocks internal names and hosts that resolve inward', async () => {
    await expect(assertPublicHost('localhost', { enforce })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicHost('postgres', { enforce, resolve: resolveTo('172.18.0.2') })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicHost('169.254.169.254', { enforce })).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(assertPublicHost('rebind.example', { enforce, resolve: resolveTo('93.184.216.34', '127.0.0.1') }))
      .rejects.toBeInstanceOf(EgressBlockedError);
  });
  it('allows a public host', async () => {
    await expect(assertPublicHost('imap.gmail.com', { enforce, resolve: resolveTo('142.250.0.108') })).resolves.toBeUndefined();
  });
  it('requires https for URLs', async () => {
    await expect(assertPublicUrl('http://cuadra.example/intake', { enforce, resolve: resolveTo('93.184.216.34') }))
      .rejects.toThrow(/https/);
    await expect(assertPublicUrl('https://cuadra.example/intake', { enforce, resolve: resolveTo('93.184.216.34') }))
      .resolves.toBeUndefined();
    await expect(assertPublicUrl('https://engine:4000/api/x', { enforce, resolve: resolveTo('172.18.0.3') }))
      .rejects.toBeInstanceOf(EgressBlockedError);
  });
  it('is a no-op outside production by default', async () => {
    await expect(assertPublicHost('localhost')).resolves.toBeUndefined();
  });
});
