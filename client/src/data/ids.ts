import { newDeviceId } from '@kaam/shared';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 4 random Crockford characters, generated once per page load. */
export function makeTabSuffix(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => CROCKFORD[b & 31]).join('');
}

/** `<deviceBase>-<tabSuffix>`: every tab is its own writer, so HLC ties between tabs cannot happen. */
export function makeDeviceId(deviceBase: string, tabSuffix = makeTabSuffix()): string {
  return `${deviceBase}-${tabSuffix}`;
}

export function newDeviceBase(): string {
  return newDeviceId();
}
