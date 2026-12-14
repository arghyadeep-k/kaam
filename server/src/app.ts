import { getConnInfo } from '@hono/node-server/conninfo';
import { buildICS, type PushResponse } from '@kaam/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RateLimiter, safeEqual, Sessions } from './auth';
import { VERSION, type Config } from './config';
import { crudRoutes, liveTasks, taskViews } from './crud';
import type { Db } from './db';
import { body, HttpError } from './http';
import { seedIfEmpty } from './seed';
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
}

function clientIp(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (fwd) return fwd;
  }
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export function createServer({ db, config, now = () => new Date() }: AppOptions): Server {
  const store = new Store(db, now);
  if (config.seed) seedIfEmpty(store);

  const sessions = config.password
    ? new Sessions(store.sessionSecret, config.password, () => now().getTime())
    : null;
  const loginLimiter = new RateLimiter(LOGIN_MAX, LOGIN_WINDOW_MS, () => now().getTime());

  const app = new Hono();

  app.use('*', async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(securityHeaders())) {
      if (!c.res.headers.has(k)) c.res.headers.set(k, v);
    }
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
    if (!loginLimiter.allow(clientIp(c, config.trustProxy))) {
      c.header('Retry-After', String(LOGIN_WINDOW_MS / 1000));
      throw new HttpError(429, 'too many login attempts; try again later');
    }
    const { password } = await body(c, z.strictObject({ password: z.string() }));
    if (!safeEqual(password, config.password)) throw new HttpError(401, 'wrong password');
    sessions.setCookie(c);
    return c.json({ ok: true, authRequired: true, authenticated: true });
  });

  app.post('/api/auth/logout', (c) => {
    sessions?.clearCookie(c);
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

    const wanted = (c.req.query('tags') ?? '')
      .split(',')
      .map((t) => t.trim().replace(/^#/, '').toLowerCase())
      .filter(Boolean);
    const all = c.req.query('mode') === 'all';
    const views = taskViews(store, liveTasks(store)).filter((t) => {
      if (wanted.length === 0) return true;
      return all ? wanted.every((w) => t.tags.includes(w)) : wanted.some((w) => t.tags.includes(w));
    });
    const ics = buildICS(
      views.map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.dueDate,
        dueTime: t.dueTime,
        done: t.done,
        doneAt: t.doneAt,
        notes: t.notes,
        listName: t.list,
        tagNames: t.tags,
        updatedAt: t.updatedAt,
        createdAt: t.createdAt,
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

  return { app, store };
}

export function createApp(opts: AppOptions): Hono {
  return createServer(opts).app;
}
