import { describe, expect, it } from 'vitest';
import { isReservedDeviceId, createClock } from '@kaam/shared';
import { makeDeviceId, makeTabSuffix } from './ids';
import { testStore } from './testkit';

describe('per-tab device ids', () => {
  it('has the form <base>-<4 crockford chars> and passes the server pattern', () => {
    for (let i = 0; i < 200; i++) {
      const id = makeDeviceId('ABCDEFGHJK');
      expect(id).toMatch(/^[0-9A-Za-z_-]{1,40}$/);
      expect(id).toMatch(/^ABCDEFGHJK-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(isReservedDeviceId(id)).toBe(false);
      expect(() => createClock(id)).not.toThrow();
    }
  });
  it('suffixes differ between loads', () => {
    expect(new Set(Array.from({ length: 50 }, makeTabSuffix)).size).toBeGreaterThan(40);
  });
  it('a store keeps its device base but gets a fresh suffix per open', async () => {
    const a = await testStore({ dbName: 'same-db' });
    const b = await testStore({ dbName: 'same-db' });
    expect(a.deviceId.split('-')[0]).toBe(b.deviceId.split('-')[0]);
    expect(a.deviceId).not.toBe(b.deviceId);
  });
});
