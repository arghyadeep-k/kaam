import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  defaultServerUrl,
  normalizeServerUrl,
  probeServer,
  type ServerProbe,
} from '../../data/account';

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Servers the user picked in this tab session (the picker, or an accepted prompt). */
const PICKED_KEY = 'kaam.pickedServers';

function readPicked(): string[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(PICKED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function rememberPicked(url: string): void {
  try {
    sessionStorage.setItem(PICKED_KEY, JSON.stringify([...new Set([...readPicked(), url])]));
  } catch {
    /* no sessionStorage: the prompt shows again */
  }
}

export interface PendingServer {
  url: string;
  host: string;
  /** The name the server reports, once it answered. */
  name: string | null;
}

export interface ServerView {
  url: string;
  /** Host (and port) of `url`, from the address itself, never from what the server says. */
  host: string;
  /** The server's own name once known, else its host. */
  name: string;
  status: 'checking' | 'ok' | 'failed';
  /** null while unknown. */
  signups: 'open' | 'closed' | null;
  setupRequired: boolean;
  isDefault: boolean;
  /** Not the server that served this app: its host is always shown. */
  foreign: boolean;
  defaultUrl: string;
  defaultName: string;
  /** A server named by the link that the user has not accepted yet. Nothing is sent to it. */
  pending: PendingServer | null;
  confirmPending: () => void;
  declinePending: () => void;
  /** Applies a successful probe: shows its name and remembers it in `?server=`. */
  apply: (probe: Extract<ServerProbe, { ok: true }>) => void;
  /** Back to the server that served the app. */
  backToDefault: () => void;
}

/**
 * The server the form talks to. `?server=` keeps the choice across the Sign up and Log in links,
 * but a link from outside is not trusted: it is applied only for servers the user picked in this
 * tab session; otherwise the default server stays selected and the user is asked first.
 * `fixed` pins one server (re-login on an existing account).
 */
export function useServer(fixed?: { url: string; name: string }): ServerView {
  const [params, setParams] = useSearchParams();
  const defaultUrl = useMemo(() => defaultServerUrl(), []);
  const param = params.get('server');
  const [picked, setPicked] = useState(readPicked);
  const requested = useMemo(
    () => (fixed || !param ? null : normalizeServerUrl(param)),
    [fixed, param],
  );
  const pendingUrl =
    requested && requested !== defaultUrl && !picked.includes(requested) ? requested : null;
  const url = fixed?.url ?? (requested && !pendingUrl ? requested : defaultUrl);
  const cache = useRef(new Map<string, ServerProbe>());
  const [results, setResults] = useState<Record<string, ServerProbe>>({});

  useEffect(() => {
    if (fixed) return;
    let live = true;
    // The probe is a plain GET of the public server-info; no credentials are involved.
    for (const u of new Set([url, defaultUrl, ...(pendingUrl ? [pendingUrl] : [])])) {
      if (cache.current.has(u)) continue;
      void probeServer(u).then((p) => {
        if (!live) return;
        cache.current.set(u, p);
        setResults((r) => ({ ...r, [u]: p }));
      });
    }
    return () => {
      live = false;
    };
  }, [fixed, url, defaultUrl, pendingUrl]);

  const setServerParam = useCallback(
    (next: string | null) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next && next !== defaultUrl) p.set('server', next);
          else p.delete('server');
          return p;
        },
        { replace: true },
      );
    },
    [setParams, defaultUrl],
  );

  const apply = useCallback(
    (probe: Extract<ServerProbe, { ok: true }>) => {
      cache.current.set(probe.serverUrl, probe);
      setResults((r) => ({ ...r, [probe.serverUrl]: probe }));
      rememberPicked(probe.serverUrl);
      setPicked(readPicked());
      setServerParam(probe.serverUrl);
    },
    [setServerParam],
  );
  const backToDefault = useCallback(() => setServerParam(null), [setServerParam]);
  const confirmPending = useCallback(() => {
    if (!pendingUrl) return;
    rememberPicked(pendingUrl);
    setPicked(readPicked());
  }, [pendingUrl]);

  const current = fixed ? undefined : results[url];
  const def = results[defaultUrl];
  const info = current?.ok ? current.info : null;
  const status = fixed ? 'ok' : !current ? 'checking' : current.ok ? 'ok' : 'failed';
  const asked = pendingUrl ? results[pendingUrl] : undefined;
  return {
    url,
    host: hostOf(url),
    name: fixed?.name ?? info?.name ?? hostOf(url),
    status,
    signups: info?.signups ?? null,
    setupRequired: info?.setupRequired ?? false,
    isDefault: url === defaultUrl,
    foreign: !fixed && url !== defaultUrl,
    defaultUrl,
    defaultName: (def?.ok ? def.info.name : null) ?? hostOf(defaultUrl),
    pending: pendingUrl
      ? { url: pendingUrl, host: hostOf(pendingUrl), name: asked?.ok ? asked.info.name : null }
      : null,
    confirmPending,
    declinePending: backToDefault,
    apply,
    backToDefault,
  };
}
