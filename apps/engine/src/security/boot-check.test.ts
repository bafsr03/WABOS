import { describe, it, expect } from 'vitest';
import { assertProductionSecrets, isWeakSecret } from './boot-check.js';

const strong = 'a'.repeat(16) + 'B'.repeat(16) + '0123456789abcdef';

describe('production secret guard', () => {
  it('ignores everything outside production', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'development' }, 'all')).not.toThrow();
  });

  it('refuses production without a real JWT_SECRET', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'production' }, 'all')).toThrow(/JWT_SECRET/);
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: 'change-me-to-a-long-random-string-please' }, 'all'))
      .toThrow(/JWT_SECRET/);
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: 'short' }, 'all')).toThrow(/JWT_SECRET/);
  });

  it('boots production with strong secrets and no legacy token', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: strong }, 'all')).not.toThrow();
  });

  it('requires a strong DASHBOARD_TOKEN only when one is set', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: strong, DASHBOARD_TOKEN: 'wabos-dev-token' }, 'all'))
      .toThrow(/DASHBOARD_TOKEN/);
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: strong, DASHBOARD_TOKEN: strong }, 'all')).not.toThrow();
  });

  it('requires STORE_INTERNAL_KEY only for the split deploy', () => {
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: strong }, 'store')).toThrow(/STORE_INTERNAL_KEY/);
    expect(() => assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: strong, STORE_INTERNAL_KEY: strong }, 'whatsapp')).not.toThrow();
  });

  it('never puts a secret value in the error', () => {
    try {
      assertProductionSecrets({ NODE_ENV: 'production', JWT_SECRET: 'tiny-secret-value' }, 'all');
    } catch (err: any) {
      expect(err.message).not.toContain('tiny-secret-value');
    }
  });

  it('treats dev defaults and change-me placeholders as weak', () => {
    expect(isWeakSecret('wabos-dev-jwt-secret-change-me', 8)).toBe(true);
    expect(isWeakSecret('CHANGE_ME_' + 'x'.repeat(40), 8)).toBe(true);
    expect(isWeakSecret(strong, 32)).toBe(false);
  });
});
