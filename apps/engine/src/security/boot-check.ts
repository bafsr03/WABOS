// Production boot guard. config.ts falls back to well-known development values
// for every secret so `pnpm dev` works with no setup; in production those
// fallbacks would mean a forgeable session secret (JWT_SECRET is what signs
// every login) or a published bearer token. The engine refuses to start rather
// than run like that. Only variable NAMES are ever reported, never values.

export interface SecretSpec {
  name: string;
  value: string;
  /** Whether this deployment actually uses the secret. */
  required: boolean;
  minLength: number;
}

const DEV_DEFAULTS = new Set([
  'wabos-dev-token',
  'wabos-dev-jwt-secret-change-me',
  'wabos-dev-internal-store',
  'wabos-dev-internal-wa',
]);

export function isWeakSecret(value: string, minLength: number): boolean {
  const v = value.trim();
  return v.length < minLength || DEV_DEFAULTS.has(v) || /^change[-_ ]?me/i.test(v);
}

/** Names of the secrets that are missing, placeholders or too short. */
export function weakSecrets(specs: SecretSpec[]): string[] {
  return specs.filter((s) => s.required && isWeakSecret(s.value, s.minLength)).map((s) => s.name);
}

export function productionSecretSpecs(env: NodeJS.ProcessEnv, role: string): SecretSpec[] {
  return [
    { name: 'JWT_SECRET', value: env.JWT_SECRET ?? '', required: true, minLength: 32 },
    // Optional legacy token: unset simply disables it (see config.ts). If it IS
    // set, it is a full-access bearer for business 1, so it must be strong.
    { name: 'DASHBOARD_TOKEN', value: env.DASHBOARD_TOKEN ?? '', required: env.DASHBOARD_TOKEN !== undefined && env.DASHBOARD_TOKEN !== '', minLength: 32 },
    // The store↔whatsapp channel only exists in the split deploy.
    { name: 'STORE_INTERNAL_KEY', value: env.STORE_INTERNAL_KEY ?? '', required: role !== 'all', minLength: 32 },
  ];
}

/** Throws (with names only) when production would boot on weak secrets. */
export function assertProductionSecrets(env: NodeJS.ProcessEnv = process.env, role = 'all'): void {
  if (env.NODE_ENV !== 'production') return;
  const weak = weakSecrets(productionSecretSpecs(env, role));
  if (weak.length) {
    throw new Error(
      `Refusing to start in production: ${weak.join(', ')} ${weak.length === 1 ? 'is' : 'are'} unset, a placeholder or shorter than 32 characters. ` +
      'Generate one with `openssl rand -hex 32` and set it in .env.',
    );
  }
}
