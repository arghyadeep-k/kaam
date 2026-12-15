/**
 * The token and server of the signed-in account, for code that has no account object at hand
 * (the default `createApi()` and one-off calls such as rotating the feed token). account.ts keeps
 * this in step with the stored account.
 */
export interface ActiveCredentials {
  /** Normalised server origin, no trailing slash. */
  baseUrl: string;
  token: string;
}

let active: ActiveCredentials | null = null;

export function setActiveCredentials(c: ActiveCredentials | null): void {
  active = c;
}

export function getActiveCredentials(): ActiveCredentials | null {
  return active;
}
