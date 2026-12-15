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

export interface ServerView {
  url: string;
  /** The server's own name once known, else its host. */
  name: string;
  status: 'checking' | 'ok' | 'failed';
  /** null while unknown. */
  signups: 'open' | 'closed' | null;
  setupRequired: boolean;
  isDefault: boolean;
  defaultUrl: string;
  defaultName: string;
  /** Applies a successful probe: shows its name and remembers it in `?server=`. */
  apply: (probe: Extract<ServerProbe, { ok: true }>) => void;
  /** Back to the server that served the app. */
  backToDefault: () => void;
}

/**
 * The server the form talks to. The URL's `?server=` is the source of truth, so the Sign up and
 * Log in links keep it. `fixed` pins one server (re-login on an existing account).
 */
export function useServer(fixed?: { url: string; name: string }): ServerView {
  const [params, setParams] = useSearchParams();
  const defaultUrl = useMemo(() => defaultServerUrl(), []);
  const param = params.get('server');
  const url = useMemo(
    () => fixed?.url ?? (param ? normalizeServerUrl(param) : null) ?? defaultUrl,
    [fixed?.url, param, defaultUrl],
  );
  const cache = useRef(new Map<string, ServerProbe>());
  const [results, setResults] = useState<Record<string, ServerProbe>>({});

  useEffect(() => {
    if (fixed) return;
    let live = true;
    for (const u of new Set([url, defaultUrl])) {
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
  }, [fixed, url, defaultUrl]);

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
      setServerParam(probe.serverUrl);
    },
    [setServerParam],
  );
  const backToDefault = useCallback(() => setServerParam(null), [setServerParam]);

  const current = fixed ? undefined : results[url];
  const def = results[defaultUrl];
  const info = current?.ok ? current.info : null;
  const status = fixed ? 'ok' : !current ? 'checking' : current.ok ? 'ok' : 'failed';
  return {
    url,
    name: fixed?.name ?? info?.name ?? hostOf(url),
    status,
    signups: info?.signups ?? null,
    setupRequired: info?.setupRequired ?? false,
    isDefault: url === defaultUrl,
    defaultUrl,
    defaultName: (def?.ok ? def.info.name : null) ?? hostOf(defaultUrl),
    apply,
    backToDefault,
  };
}
