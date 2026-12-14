import type { ID } from './types';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LEN = 10;
const RAND_LEN = 16;

function randomBytes(n: number): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues<T extends Uint8Array>(a: T): T } }).crypto;
  if (!c) throw new Error('globalThis.crypto.getRandomValues is not available');
  return c.getRandomValues(new Uint8Array(n));
}

function randomDigits(n: number): number[] {
  return Array.from(randomBytes(n), (b) => b & 31);
}

let lastTime = -1;
let lastRand: number[] = [];

function encodeTime(t: number): string {
  let out = '';
  for (let i = 0; i < TIME_LEN; i++) {
    out = CROCKFORD[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

/** Standard 26-char Crockford ULID; strictly increasing within the same millisecond (and if the clock steps back). */
export function ulid(now: number = Date.now()): ID {
  let t = Math.floor(now);
  if (t <= lastTime) {
    t = lastTime;
    // increment the 80-bit random part
    const r = lastRand.slice();
    let i = RAND_LEN - 1;
    while (i >= 0 && r[i] === 31) r[i--] = 0;
    if (i < 0) {
      t += 1; // overflow (practically impossible): move to next ms
      lastRand = randomDigits(RAND_LEN);
    } else {
      r[i] = (r[i] as number) + 1;
      lastRand = r;
    }
  } else {
    lastRand = randomDigits(RAND_LEN);
  }
  lastTime = t;
  return encodeTime(t) + lastRand.map((d) => CROCKFORD[d]).join('');
}

function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703,
    h2 = 3144134277,
    h3 = 1013904242,
    h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 19), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 16), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/**
 * Pure, synchronous, platform-independent id: 128-bit cyrb128 hash of the length-prefixed parts,
 * encoded as 'D' + 25 Crockford chars (125 hash bits). The leading 'D' is outside the range a real
 * ULID can start with (0-7 until year 10889), so a deterministic id can never equal a random ULID.
 * Distinct inputs collide with probability ~2^-125 per pair (not cryptographic; do not use for secrets).
 */
export function deterministicId(...parts: string[]): ID {
  const input = parts.map((p) => `${p.length}:${p}`).join('|');
  const words = cyrb128(input);
  let n = 0n;
  for (const w of words) n = (n << 32n) | BigInt(w);
  let out = '';
  for (let i = 0; i < 25; i++) {
    out = CROCKFORD[Number(n & 31n)] + out;
    n >>= 5n;
  }
  return 'D' + out;
}

export function taskTagId(taskId: ID, tagId: ID): ID {
  return `${taskId}:${tagId}`;
}

export function newDeviceId(): string {
  return randomDigits(10)
    .map((d) => CROCKFORD[d])
    .join('');
}
