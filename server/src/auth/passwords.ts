import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * scrypt via Node's built-in crypto (no native add-on to compile). Parameters are
 * stored in the hash string, so they can be raised later without breaking old hashes.
 *
 * N=2^15, r=8, p=1 uses ~32 MiB per hash. That is within OWASP's accepted scrypt
 * settings and small enough to run on a 512 MiB container.
 */
const PARAMS = { N: 2 ** 15, r: 8, p: 1 };
const KEY_LEN = 64;
const MAX_MEM = 64 * 1024 * 1024;

// NFKC-normalising makes visually identical passwords (e.g. composed vs decomposed accents)
// hash the same, so a password typed on another device or keyboard still works.
function derive(password: string, salt: Buffer, p: typeof PARAMS, keyLen: number): Promise<Buffer> {
  const options: ScryptOptions = { N: p.N, r: p.r, p: p.p, maxmem: MAX_MEM };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, keyLen, options, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Hash a new password with a fresh random salt. Output: `scrypt$N$r$p$salt$hash` (base64 parts). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, PARAMS, KEY_LEN);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

/**
 * Check a password against a stored hash. Returns false (never throws) for malformed hashes.
 * Uses the cost parameters stored in the hash itself, so old hashes keep working after PARAMS
 * is raised; `timingSafeEqual` avoids leaking how many leading bytes matched.
 */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts as [string, string, string, string, string, string];
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(keyB64, 'base64');
  const params = { N: Number(n), r: Number(r), p: Number(p) };
  if (![params.N, params.r, params.p].every(Number.isInteger) || expected.length === 0) return false;
  try {
    const actual = await derive(password, salt, params, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Verified against when the email is unknown, so "no such user" and "wrong
 * password" take the same time and cannot be told apart by timing.
 */
let dummy: Promise<string> | undefined;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(16).toString('hex'));
  return dummy;
}
