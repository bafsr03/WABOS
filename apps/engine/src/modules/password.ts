import argon2 from 'argon2';

// OWASP's argon2id minimum. The library default (64 MB, 4 lanes) took ~150 ms of
// CPU per login, on the same threads that check every session.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

// Two at a time: a burst of logins waits its turn instead of slowing every shop.
const MAX_PARALLEL = 2;
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiting.push(r)); // the slot is handed over
  else active++;
  try { return await fn(); } finally {
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}

export const hashPassword = (password: string) => slot(() => argon2.hash(password, OPTIONS));
export const verifyPassword = (hash: string, password: string) => slot(() => argon2.verify(hash, password));
/** True for hashes made with the older, heavier settings. */
export const needsRehash = (hash: string) => argon2.needsRehash(hash, OPTIONS);
