import { getConnInfo } from '@hono/node-server/conninfo';
import {
  buildICS,
  DEFAULT_FILTER,
  matchesFilter,
  normalizeTagName,
  todayISO,
  type PushResponse,
} from '@kaam/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RateLimiter, safeEqual, Sessions } from './auth';
import { configError, noAuthHosts, VERSION, type Config } from './config';
import { crudRoutes, loadViews } from './crud';
import type { Db } from './db';
import { body, HttpError } from './http';
import { forwarded } from './proxy';
import { seedIfEmpty } from './seed';
import { originGuard } from './origin';
import { mountStatic, securityHeaders } from './static';
import { Store } from './store';

export const MAX_PUSH_OPS = 500;
const LOGIN_MAX = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export interface AppOptions {
  db: Db;
  config: Config;
  now?: () => Date;
}

export interface Server {
  app: Hono;
  store: Store;
  /** Prune expired rows; index.ts calls this on a timer. */
  maintain: () => void;
}

function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = forwarded(c, 'x-forwarded-for');
    if (fwd) return fwd;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function createServer({ db, config, now = () => new Date() }: AppOptions): Server {
  const problem = configError(config);
  if (problem) throw new Error(problem);
  const store = new Store(db, now);
  if (config.seed) seedIfEmpty(store);
  store.ensureInbox();
  store.migrateTagSort();
  store.prune();

  const sessions = config.password
    ? new Sessions(
        store.sessionSecret,
        config.password,
        () => now().getTime(),
        {
          isRevoked: (sid) => store.isSessionRevoked(sid),
          revoke: (s, e) => store.revokeSession(s, e),
        },
        config.trustProxy,
      )
    : null;
  const loginLimiter = new RateLimiter(LOGIN_MAX, LOGIN_WINDOW_MS, () => now().getTime());

  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(securityHeaders())) {
      if (!c.res.headers.has(k)) c.res.headers.set(k, v);
    }
  });

  app.use(
    '*',
    originGuard({
      trustProxy: config.trustProxy,
      allowedHosts: config.password ? null : noAuthHosts(config),
    }),
  );

  // Body size limits, before any handler reads a body. Login is unauthenticated, so it gets a tiny
  // one; sync keeps its own 5 MB limit below (the generic limit skips it so the two never nest).
  const tooLarge = (c: Context) => c.json({ error: 'request body too large' }, 413);
  const loginLimit = bodyLimit({ maxSize: 16 * 1024, onError: tooLarge });
  const apiLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  app.use('/api/*', (c, next) => {
    if (c.req.path === '/api/auth/login') return loginLimit(c, next);
    if (c.req.path === '/api/sync') return next();
    return apiLimit(c, next);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'internal server error' }, 500);
  });

  // ---------- health and auth (never gated) ----------
  app.get('/api/health', (c) => c.json({ ok: true, name: config.serverName, version: VERSION }));

  app.get('/api/auth/me', (c) =>
    c.json({
      authRequired: sessions !== null,
      authenticated: sessions === null || sessions.check(c),
    }),
  );

  app.post('/api/auth/login', async (c) => {
    if (!sessions || !config.password) {
      return c.json({ ok: true, authRequired: false, authenticated: true });
    }
    const ip = clientIp(c, config.trustProxy);
    if (loginLimiter.blocked(ip)) {
      c.header('Retry-After', String(LOGIN_WINDOW_MS / 1000));
      throw new HttpError(429, 'too many login attempts; try again later');
    }
    const { password } = await body(c, z.strictObject({ password: z.string() }));
    if (!safeEqual(password, config.password)) {
      loginLimiter.recordFailure(ip);
      throw new HttpError(401, 'wrong password');
    }
    loginLimiter.reset(ip);
    sessions.setCookie(c);
    return c.json({ ok: true, authRequired: true, authenticated: true });
  });

  app.post('/api/auth/logout', (c) => {
    sessions?.logout(c);
    return c.json({ ok: true });
  });

  // ---------- everything else under /api needs a session when a password is set ----------
  app.use('/api/*', async (c, next) => {
    if (sessions && !sessions.check(c)) return c.json({ error: 'unauthorized' }, 401);
    await next();
  });

  // ---------- sync ----------
  app.get('/api/sync', (c) => {
    const raw = c.req.query('cursor') ?? '0';
    if (!/^\d{1,15}$/.test(raw)) throw new HttpError(400, 'cursor must be a non-negative integer');
    return c.json(store.pull(Number(raw)));
  });

  app.post(
    '/api/sync',
    bodyLimit({
      maxSize: 5 * 1024 * 1024,
      onError: (c) => c.json({ error: 'request body too large' }, 413),
    }),
    async (c) => {
      const { ops } = await body(c, z.object({ ops: z.array(z.unknown()) }));
      if (ops.length > MAX_PUSH_OPS) {
        throw new HttpError(413, `at most ${MAX_PUSH_OPS} ops per request`);
      }
      const res: PushResponse = store.applyOps(ops);
      return c.json(res);
    },
  );

  // ---------- CRUD ----------
  app.route('/api', crudRoutes(store));

  // ---------- settings ----------
  const settings = () => ({
    serverName: config.serverName,
    feedToken: store.feedToken,
    feedPath: '/feeds/tasks.ics',
  });
  app.get('/api/settings', (c) => c.json(settings()));
  app.post('/api/settings/feed-token/rotate', (c) => {
    store.rotateFeedToken();
    return c.json(settings());
  });

  app.notFound((c) => c.json({ error: 'not found' }, 404));

  // ---------- calendar feed (token-protected, outside /api) ----------
  app.get('/feeds/tasks.ics', (c) => {
    const token = c.req.query('token') ?? '';
    if (!token || !safeEqual(token, store.feedToken)) return c.json({ error: 'not found' }, 404);

    const wanted = [
      ...new Set((c.req.query('tags') ?? '').split(',').map(normalizeTagName).filter(Boolean)),
    ];
    const mode = c.req.query('mode') === 'all' ? 'all' : 'any';
    const all = loadViews(store);
    const byName = new Map(store.live('tag').map((t) => [t.name, t.id]));
    const tagIds = wanted.flatMap((w) => byName.get(w) ?? []);
    // An unknown tag can never match in 'all' mode; with no known tags at all nothing matches.
    const impossible =
      wanted.length > 0 &&
      (tagIds.length === 0 || (mode === 'all' && tagIds.length < wanted.length));
    const filter = { ...DEFAULT_FILTER, tagIds, mode, showDone: true } as const;
    const today = todayISO(now());
    const views = impossible
      ? []
      : all.filter((v) => v.task.title !== '' && matchesFilter(v, filter, today));
    const ics = buildICS(
      views.map((v) => ({
        id: v.task.id,
        title: v.task.title,
        dueDate: v.task.dueDate,
        dueTime: v.task.dueTime,
        done: v.task.done,
        doneAt: v.task.doneAt,
        notes: v.task.notes,
        listName: v.list?.name ?? '',
        tagNames: v.tags.map((t) => t.name),
        updatedAt: v.task.updatedAt,
        createdAt: v.task.createdAt,
      })),
      { now: now() },
    );
    return c.body(ics, 200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
  });

  // ---------- static client (production), registered last ----------
  mountStatic(app, config.staticDir);

  return { app, store, maintain: () => store.prune() };
}

export function createApp(opts: AppOptions): Hono {
  return createServer(opts).app;
}
