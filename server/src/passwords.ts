import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { HttpError } from './http';

/**
 * Password hashing with node:crypto scrypt. A hash is a PHC-style string that carries its own
 * parameters, so they can be raised later and old hashes still verify (see needsRehash):
 *   $scrypt$ln=15,r=8,p=1$<salt base64>$<key base64>
 */
export interface ScryptParams {
  /** log2 of N. */
  ln: number;
  r: number;
  p: number;
}

export const PROD_PARAMS: ScryptParams = { ln: 15, r: 8, p: 1 };
const SALT_BYTES = 16;
const KEY_BYTES = 32;

export interface Hasher {
  hash(password: string): Promise<string>;
  /** Constant-time check of a password against a stored hash string. */
  verify(password: string, stored: string): Promise<boolean>;
  /** A valid hash of a random password, verified against when the user does not exist. */
  readonly dummy: string;
  needsRehash(stored: string): boolean;
}

function derive(password: string, salt: Buffer, { ln, r, p }: ScryptParams): Promise<Buffer> {
  const N = 2 ** ln;
  return new Promise((res, rej) => {
    scrypt(
      password.normalize('NFKC'),
      salt,
      KEY_BYTES,
      { N, r, p, maxmem: 256 * N * r * p + 1024 * 1024 },
      (err, key) => (err ? rej(err) : res(key)),
    );
  });
}

const PHC = /^\$scrypt\$ln=(\d{1,2}),r=(\d{1,2}),p=(\d{1,2})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export function parseHash(
  stored: string,
): { params: ScryptParams; salt: Buffer; key: Buffer } | null {
  const m = PHC.exec(stored);
  if (!m) return null;
  const params = { ln: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  // Refuse absurd costs from a corrupted row rather than hanging the process.
  if (params.ln < 1 || params.ln > 20 || params.r > 32 || params.p > 4) return null;
  return {
    params,
    salt: Buffer.from(m[4] as string, 'base64'),
    key: Buffer.from(m[5] as string, 'base64'),
  };
}

export function createHasher(params: ScryptParams = PROD_PARAMS): Hasher {
  const hash = async (password: string): Promise<string> => {
    const salt = randomBytes(SALT_BYTES);
    const key = await derive(password, salt, params);
    return `$scrypt$ln=${params.ln},r=${params.r},p=${params.p}$${salt.toString('base64').replace(/=+$/, '')}$${key.toString('base64').replace(/=+$/, '')}`;
  };
  const verify = async (password: string, stored: string): Promise<boolean> => {
    const parsed = parseHash(stored);
    if (!parsed) return false;
    const key = await derive(password, parsed.salt, parsed.params);
    return key.length === parsed.key.length && timingSafeEqual(key, parsed.key);
  };
  // The dummy has valid shape and the real parameters but a random key, so verifying against it
  // costs one full scrypt and always fails.
  const salt = randomBytes(SALT_BYTES);
  const fakeKey = randomBytes(KEY_BYTES);
  const dummy = `$scrypt$ln=${params.ln},r=${params.r},p=${params.p}$${salt.toString('base64').replace(/=+$/, '')}$${fakeKey.toString('base64').replace(/=+$/, '')}`;
  const needsRehash = (stored: string): boolean => {
    const parsed = parseHash(stored);
    return (
      !parsed ||
      parsed.params.ln < params.ln ||
      parsed.params.r < params.r ||
      parsed.params.p < params.p
    );
  };
  return { hash, verify, dummy, needsRehash };
}

export interface HashLimits {
  /** Hashes running at once. */
  concurrency: number;
  /** Hashes allowed to wait; beyond this callers get a 503. */
  queue: number;
}
export const DEFAULT_HASH_LIMITS: HashLimits = { concurrency: 4, queue: 64 };

/**
 * Caps how many scrypt hashes run at once (each costs about 32 MiB and 100 ms of a thread) and how
 * many may queue, so a flood of logins cannot exhaust memory or starve the server: the rest are
 * told to retry shortly.
 */
export function limitHasher(inner: Hasher, limits: HashLimits = DEFAULT_HASH_LIMITS): Hasher {
  let running = 0;
  const waiting: (() => void)[] = [];
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (running >= limits.concurrency) {
      if (waiting.length >= limits.queue) {
        throw new HttpError(503, 'the server is busy; try again shortly', { 'Retry-After': '2' });
      }
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      running++;
    }
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next)
        next(); // hand the slot straight to the next waiter
      else running--;
    }
  };
  return {
    hash: (pw) => run(() => inner.hash(pw)),
    verify: (pw, stored) => run(() => inner.verify(pw, stored)),
    dummy: inner.dummy,
    needsRehash: (h) => inner.needsRehash(h),
  };
}
