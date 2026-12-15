import type { Context } from 'hono';

/**
 * Forwarded headers behind exactly ONE trusted reverse proxy (KAAM_TRUST_PROXY=1).
 *
 * A proxy such as nginx ($proxy_add_x_forwarded_for) appends the address it saw to whatever the
 * client already sent, so the LEFT side of the list is attacker-controlled and only the RIGHTMOST
 * entry is the one our proxy wrote. Every forwarded header is therefore read from the right.
 */
export function rightmost(value: string | null | undefined): string | undefined {
  const last = value?.split(',').pop()?.trim();
  return last ? last : undefined;
}

/** The rightmost entry of a forwarded header, or undefined when the header is absent or empty. */
export function forwarded(
  c: Context,
  name: 'x-forwarded-for' | 'x-forwarded-proto' | 'x-forwarded-host',
): string | undefined {
  return rightmost(c.req.header(name));
}
