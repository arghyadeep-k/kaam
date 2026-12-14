import type { HLC } from './types';

/** Minimal console shape; avoids needing DOM or Node typings. */
const log = (globalThis as { console?: { warn?: (...a: unknown[]) => void } }).console;

const MS_DIGITS = 15;
const COUNTER_DIGITS = 5;
const MAX_COUNTER = 99999;
const MAX_MS = 999999999999999;
const HLC_RE = /^(\d{15}):(\d{5}):([^:]*)$/;

function assertDeviceId(deviceId: string): void {
  if (deviceId.includes(':')) throw new Error(`deviceId must not contain ':': ${deviceId}`);
}

export function encodeHLC(ms: number, counter: number, deviceId: string): HLC {
  assertDeviceId(deviceId);
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_MS) throw new Error(`HLC ms out of range: ${ms}`);
  if (!Number.isInteger(counter) || counter < 0 || counter > MAX_COUNTER) {
    throw new Error(`HLC counter out of range: ${counter}`);
  }
  return `${String(ms).padStart(MS_DIGITS, '0')}:${String(counter).padStart(COUNTER_DIGITS, '0')}:${deviceId}`;
}

export function parseHLC(h: HLC): { ms: number; counter: number; deviceId: string } {
  const m = HLC_RE.exec(h);
  if (!m) throw new Error(`Invalid HLC: ${h}`);
  return { ms: Number(m[1]), counter: Number(m[2]), deviceId: m[3] as string };
}

/** Same as plain string comparison. */
export function compareHLC(a: HLC, b: HLC): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxHLC(...hs: (HLC | undefined)[]): HLC | undefined {
  let best: HLC | undefined;
  for (const h of hs) if (h !== undefined && (best === undefined || h > best)) best = h;
  return best;
}

export const ZERO_HLC: HLC = encodeHLC(0, 0, '');

export interface HLClock {
  now(): HLC;
  receive(remote: HLC): void;
  readonly deviceId: string;
}

/** Remote clocks further than this ahead of the wall clock are rejected/ignored. */
export const MAX_FUTURE_DRIFT_MS = 24 * 3600 * 1000;

/** How far ahead of `wallNow` the HLC's wall component is (0 if behind or malformed). */
export function hlcDriftMs(h: HLC, wallNow: number): number {
  const m = HLC_RE.exec(h);
  if (!m) return 0;
  return Math.max(0, Number(m[1]) - wallNow);
}

export function createClock(
  deviceId: string,
  opts: { wallNow?: () => number; maxDriftMs?: number; initial?: HLC } = {},
): HLClock {
  assertDeviceId(deviceId);
  const wallNow = opts.wallNow ?? (() => Date.now());
  const maxDriftMs = opts.maxDriftMs ?? MAX_FUTURE_DRIFT_MS;
  let ms = 0;
  let counter = 0;
  if (opts.initial !== undefined) {
    try {
      const p = parseHLC(opts.initial);
      ms = p.ms;
      counter = p.counter;
    } catch {
      log?.warn?.(`[hlc] ignoring invalid initial clock: ${opts.initial}`);
    }
  }

  return {
    deviceId,
    now(): HLC {
      const pt = Math.min(Math.floor(wallNow()), MAX_MS);
      if (pt > ms) {
        ms = pt;
        counter = 0;
      } else if (counter >= MAX_COUNTER) {
        // Counter exhausted: borrow the next millisecond, saturating at MAX_MS (never throws).
        if (ms < MAX_MS) {
          ms += 1;
          counter = 0;
        }
      } else {
        counter += 1;
      }
      return encodeHLC(ms, counter, deviceId);
    },
    receive(remote: HLC): void {
      let p;
      try {
        p = parseHLC(remote);
      } catch {
        log?.warn?.(`[hlc] ignoring malformed remote clock: ${remote}`);
        return;
      }
      const pt = Math.floor(wallNow());
      if (p.ms - pt > maxDriftMs) {
        log?.warn?.(
          `[hlc] remote clock ${remote} is ${p.ms - pt}ms ahead of the wall clock (max ${maxDriftMs}ms); ignoring it for clock purposes`,
        );
        return;
      }
      // Advance state to at least the remote's (ms, counter); the next now() ticks past it.
      if (p.ms > ms || (p.ms === ms && p.counter > counter)) {
        ms = p.ms;
        counter = p.counter;
      }
    },
  };
}
