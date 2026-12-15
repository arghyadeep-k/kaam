import { getConnInfo } from '@hono/node-server/conninfo';
import {
  buildICS,
  DEFAULT_FILTER,
  DISPLAY_NAME_MAX,
  matchesFilter,
  normalizeTagName,
  normalizeUsername,
  passwordProblem,
  todayISO,
  usernameProblem,
  type AuthResult,
  type MeResponse,
  type PushResponse,
  type ServerInfo,
} from '@kaam/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie as setCookieHeader } from 'hono/cookie';
import { z } from 'zod';
import {
  Accounts,
  COOKIE,
  isHttps,
  RateLimiter,
  REMEMBER_MS,
  toAuthUser,
  type AuthContext,
  type UserRow,
} from './auth';
import { MIN_CLIENT_VERSION, VERSION, type Config } from './config';
import { corsMiddleware } from './cors';
import { crudRoutes, loadViews } from './crud';
import type { Db } from './db';
import { body, HttpError } from './http';
import { originGuard, requireJson } from './origin';
import {
  createHasher,
  DEFAULT_HASH_LIMITS,
  limitHasher,
  type HashLimits,
  type Hasher,
} from './passwords';
import { forwarded } from './proxy';
import { mountStatic, securityHeaders } from './static';
import type { Store } from './store';
import { UserStores } from './userstores';

export const MAX_PUSH_OPS = 500;
const LOGIN_MAX = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const SIGNUP_MAX = 5;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const AUTH_BODY_LIMIT = 16 * 1024;

export interface AppOptions {
  /** The auth database (see openAuthDb). */
  authDb: Db;
  config: Config;
  now?: () => Date;
  /** Defaults to files under config.usersDir. */
  stores?: UserStores;
  /** Defaults to scrypt with the production parameters. */
  hasher?: Hasher;
  /** Cap on parallel password hashes and on how many may wait (default 4 and 64). */
  hashLimits?: HashLimits;
}

export interface Env {
  Variables: { auth: AuthContext; via: 'bearer' | 'cookie' };
}

export interface Server {
  app: Hono<Env>;
  accounts: Accounts;
  stores: UserStores;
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

const shape = <T extends z.ZodRawShape>(s: T) => z.strictObject(s);
const labelS = z.string().max(200).optional();

/** Creates the bootstrap admin when the server has no accounts. Returns the new account or null. */
export async function bootstrapAdmin(accounts: Accounts, config: Config): Promise<UserRow | null> {
  if (accounts.userCount() > 0 || !config.adminUsername || !config.adminPassword) return null;
  return accounts.createUser({
    username: config.adminUsername,
    password: config.adminPassword,
    admin: true,
  });
}

export function createServer({
  authDb,
  config,
  now = () => new Date(),
  stores = new UserStores({ dir: config.usersDir, now }),
  hasher: baseHasher = createHasher(),
  hashLimits = DEFAULT_HASH_LIMITS,
}: AppOptions): Server {
  const hasher = limitHasher(baseHasher, hashLimits);
  const clock = () => now().getTime();
  const accounts = new Accounts({ db: authDb, stores, hasher, now: clock, seed: config.seed });

  const loginIpLimiter = new RateLimiter(LOGIN_MAX, LOGIN_WINDOW_MS, clock);
  const loginUserLimiter = new RateLimiter(LOGIN_MAX, LOGIN_WINDOW_MS, clock);
  const signupLimiter = new RateLimiter(SIGNUP_MAX, SIGNUP_WINDOW_MS, clock);

  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(securityHeaders())) {
      if (!c.res.headers.has(k)) c.res.headers.set(k, v);
    }
  });

  app.use('*', corsMiddleware(config.corsOrigins));
  app.use('*', originGuard({ trustProxy: config.trustProxy, corsOrigins: config.corsOrigins }));
  app.use('*', requireJson);

  // Body size limits, before any handler reads a body. Account routes are tiny; sync keeps its own
  // 5 MB limit below (the generic limit skips it so the two never nest).
  const tooLarge = (c: Context) => c.json({ error: 'request body too large' }, 413);
  const authLimit = bodyLimit({ maxSize: AUTH_BODY_LIMIT, onError: tooLarge });
  const apiLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
  app.use('/api/*', (c, next) => {
    if (c.req.path.startsWith('/api/auth/')) return authLimit(c, next);
    if (c.req.path === '/api/sync') return next();
    return apiLimit(c, next);
  });

  const onError = (err: Error, c: Context) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status, err.headers);
    const code = (err as { code?: string }).code;
    if (code === 'ECONNRESET' || /aborted/i.test(err.message)) {
      // A client that hung up mid-upload is routine, not a server fault: one line, no stack.
      console.warn(`request aborted by the client: ${c.req.method} ${c.req.path}`);
      return c.json({ error: 'request aborted' }, 400);
    }
    console.error(err);
    return c.json({ error: 'internal server error' }, 500);
  };
  const notFound = (c: Context) => c.json({ error: 'not found' }, 404);
  app.onError(onError);
  app.notFound(notFound);

  // @deprecated compatibility cookie (same token as the bearer token); Phase 2 removes it.
  const setCookie = (c: Context, token: string, remember: boolean): void => {
    setCookieHeader(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      ...(remember ? { maxAge: REMEMBER_MS / 1000 } : {}),
      secure: isHttps(c, config.trustProxy),
    });
  };
  const clearCookie = (c: Context): void => {
    deleteCookie(c, COOKIE, { path: '/', secure: isHttps(c, config.trustProxy) });
  };

  /** The Bearer token if the header is present (and then ONLY it counts), else the cookie. */
  const credentials = (c: Context): { token: string | undefined; via: 'bearer' | 'cookie' } => {
    const h = c.req.header('authorization');
    if (h !== undefined) {
      const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
      return { token: m?.[1], via: 'bearer' };
    }
    return { token: getCookie(c, COOKIE), via: 'cookie' };
  };

  const retryLater = (c: Context, windowMs: number, what: string): never => {
    c.header('Retry-After', String(windowMs / 1000));
    throw new HttpError(429, `too many ${what}; try again later`);
  };

  // ---------- public routes ----------
  app.get('/api/health', (c) => c.json({ ok: true, name: config.serverName, version: VERSION }));

  app.get('/api/auth/server-info', (c) => {
    const info: ServerInfo = {
      name: config.serverName,
      version: VERSION,
      signups: config.signups,
      minClientVersion: MIN_CLIENT_VERSION,
      setupRequired: accounts.userCount() === 0,
    };
    return c.json(info);
  });

  const authResult = (
    c: Context,
    r: { token: string; user: UserRow; expiresAt: number },
    remember: boolean,
    status: 200 | 201 = 200,
  ) => {
    setCookie(c, r.token, remember);
    const out: AuthResult = { token: r.token, user: toAuthUser(r.user), expiresAt: r.expiresAt };
    return c.json(out, status);
  };
  const labelOf = (c: Context, given: string | undefined) =>
    given?.trim() || (c.req.header('user-agent') ?? '').slice(0, 80);

  app.post('/api/auth/signup', async (c) => {
    if (config.signups !== 'open') throw new HttpError(403, 'sign-ups are closed on this server');
    const ip = clientIp(c, config.trustProxy);
    if (signupLimiter.blocked(ip)) retryLater(c, SIGNUP_WINDOW_MS, 'sign-ups');
    signupLimiter.recordFailure(ip); // every attempt counts, successful or not
    const b = await body(
      c,
      shape({
        username: z.string().max(200),
        password: z.string().max(1024),
        name: z.string().max(200).optional(),
        remember: z.boolean().optional(),
        label: labelS,
      }),
    );
    const username = normalizeUsername(b.username);
    const bad = usernameProblem(username) ?? passwordProblem(b.password, username);
    if (bad) throw new HttpError(422, bad);
    const name = (b.name ?? '').trim();
    if (name.length > DISPLAY_NAME_MAX) {
      throw new HttpError(422, `Name must be at most ${DISPLAY_NAME_MAX} characters.`);
    }
    const user = await accounts.createUser({ username, password: b.password, name });
    const remember = b.remember ?? false;
    const s = accounts.startSession(user.id, remember, labelOf(c, b.label));
    return authResult(c, { ...s, user }, remember, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const ip = clientIp(c, config.trustProxy);
    const b = await body(
      c,
      shape({
        // Deprecated: a body with only `password` signs into the bootstrap admin, for the
        // cookie-era client. Phase 2 makes username required.
        username: z.string().max(200).optional(),
        password: z.string().max(1024),
        remember: z.boolean().optional(),
        label: labelS,
      }),
    );
    const legacy = b.username === undefined;
    const username = b.username === undefined ? null : normalizeUsername(b.username);
    // The deprecated password-only login shares the limit of the admin account it signs into.
    const userKey = `u:${username ?? accounts.bootstrapAdmin()?.username ?? '\0no-admin'}`;
    if (loginIpLimiter.blocked(ip) || loginUserLimiter.blocked(userKey)) {
      retryLater(c, LOGIN_WINDOW_MS, 'login attempts');
    }
    // Reserve the attempt BEFORE the slow hash, or a burst of parallel requests would all pass the
    // check above. A success gives the address back and clears the username; a server-side
    // failure (503) is not the caller's failed guess, so both are given back.
    loginIpLimiter.recordFailure(ip);
    loginUserLimiter.recordFailure(userKey);
    const remember = b.remember ?? legacy;
    let r;
    try {
      r = await accounts.login(username, b.password, { remember, label: labelOf(c, b.label) });
    } catch (e) {
      loginIpLimiter.undo(ip);
      loginUserLimiter.undo(userKey);
      throw e;
    }
    if (!r) throw new HttpError(401, 'invalid username or password');
    loginIpLimiter.undo(ip);
    loginUserLimiter.reset(userKey);
    return authResult(c, r, remember);
  });

  app.post('/api/auth/logout', (c) => {
    const a = accounts.authenticate(credentials(c).token);
    if (a) accounts.revokeSession(a.user.id, a.session.id);
    clearCookie(c);
    return c.json({ ok: true });
  });

  // ---------- everything else under /api needs a session ----------
  app.use('/api/*', async (c, next) => {
    const { token, via } = credentials(c);
    const a = accounts.authenticate(token);
    if (!a) return c.json({ error: 'unauthorized' }, 401);
    c.set('auth', a);
    c.set('via', via);
    await next();
    if (via === 'cookie' && a.session.remember && a.touched) {
      setCookie(c, token as string, true); // slide the cookie along with the session
    }
  });

  // ---------- account ----------
  app.get('/api/auth/me', (c) => {
    const out: MeResponse = {
      user: toAuthUser(c.var.auth.user),
      authRequired: true,
      authenticated: true,
    };
    return c.json(out);
  });

  app.patch('/api/auth/me', async (c) => {
    const { name } = await body(c, shape({ name: z.string().max(200) }));
    const trimmed = name.trim();
    if (trimmed.length > DISPLAY_NAME_MAX) {
      throw new HttpError(422, `Name must be at most ${DISPLAY_NAME_MAX} characters.`);
    }
    accounts.setName(c.var.auth.user.id, trimmed);
    return c.json({ user: toAuthUser(accounts.byId(c.var.auth.user.id) as UserRow) });
  });

  /** Re-checks the signed-in user's password; wrong guesses count against their login limit. */
  const confirmPassword = async (c: Context<Env>, password: string): Promise<void> => {
    const { user } = c.var.auth;
    const key = `u:${user.username}`;
    if (loginUserLimiter.blocked(key)) retryLater(c, LOGIN_WINDOW_MS, 'attempts');
    loginUserLimiter.recordFailure(key); // reserved before the slow hash, as for login
    let ok: boolean;
    try {
      ok = await hasher.verify(password, user.pw_hash);
    } catch (e) {
      loginUserLimiter.undo(key);
      throw e;
    }
    if (!ok) {
      // 403, not 401: the session itself is fine, so a client must not treat it as signed out.
      throw new HttpError(403, 'the password is incorrect');
    }
    loginUserLimiter.undo(key);
  };

  app.delete('/api/auth/me', async (c) => {
    const { password } = await body(c, shape({ password: z.string().max(1024) }));
    await confirmPassword(c, password);
    accounts.deleteUser(c.var.auth.user.id);
    clearCookie(c);
    return c.json({ ok: true });
  });

  app.post('/api/auth/password', async (c) => {
    const b = await body(c, shape({ current: z.string().max(1024), next: z.string().max(1024) }));
    await confirmPassword(c, b.current);
    const { user, session } = c.var.auth;
    const bad = passwordProblem(b.next, user.username);
    if (bad) throw new HttpError(422, bad);
    await accounts.setPassword(user.id, b.next);
    const revoked = accounts.revokeAll(user.id, session.id);
    return c.json({ ok: true, revoked });
  });

  app.get('/api/auth/sessions', (c) =>
    c.json({ sessions: accounts.listSessions(c.var.auth.user.id, c.var.auth.session.id) }),
  );

  app.delete('/api/auth/sessions/:id', (c) => {
    const { user, session } = c.var.auth;
    const id = c.req.param('id');
    if (!accounts.revokeSession(user.id, id)) throw new HttpError(404, 'no such session');
    if (id === session.id) clearCookie(c);
    return c.json({ ok: true });
  });

  // The user's store is borrowed only for the synchronous work that needs it, and always AFTER
  // any request body has been read: an account deleted while a slow upload was in flight is then
  // refused (401) instead of having its database file recreated.
  const withStore = <T>(c: Context<Env>, fn: (store: Store) => T): T =>
    accounts.withStore(c.var.auth.user.id, fn);

  // ---------- sync ----------
  app.get('/api/sync', (c) => {
    const raw = c.req.query('cursor') ?? '0';
    if (!/^\d{1,15}$/.test(raw)) throw new HttpError(400, 'cursor must be a non-negative integer');
    return withStore(c, (store) =>
      c.json({ ...store.pull(Number(raw)), userId: c.var.auth.user.id }),
    );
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
      const res: PushResponse = withStore(c, (store) => store.applyOps(ops));
      return c.json(res);
    },
  );

  // ---------- settings ----------
  const settings = (store: Store) => ({
    serverName: config.serverName,
    feedToken: store.feedToken,
    feedPath: '/feeds/tasks.ics',
  });
  app.get('/api/settings', (c) => withStore(c, (store) => c.json(settings(store))));
  app.post('/api/settings/feed-token/rotate', (c) =>
    withStore(c, (store) => {
      accounts.rotateFeedToken(c.var.auth.user.id, store);
      return c.json(settings(store));
    }),
  );

  // ---------- CRUD (one router per open store) ----------
  const crud = new WeakMap<Store, Hono>();
  app.all('/api/*', async (c) => {
    // Read the body first (the generic limit already applied), then borrow the store.
    const raw = c.req.raw;
    const hasBody = raw.method !== 'GET' && raw.method !== 'HEAD';
    const req = hasBody
      ? new Request(raw.url, {
          method: raw.method,
          headers: raw.headers,
          body: await c.req.arrayBuffer(),
        })
      : raw;
    const userId = c.var.auth.user.id;
    const store = accounts.acquireStore(userId);
    try {
      let router = crud.get(store);
      if (!router) {
        router = new Hono().route('/api', crudRoutes(store));
        router.onError(onError);
        router.notFound(notFound);
        crud.set(store, router);
      }
      return await router.fetch(req);
    } finally {
      accounts.releaseStore(userId);
    }
  });

  // ---------- calendar feed (token-protected, outside /api) ----------
  app.get('/feeds/tasks.ics', (c) => {
    const token = c.req.query('token') ?? '';
    const owner = token ? accounts.userByFeedToken(token) : undefined;
    if (!owner) return c.json({ error: 'not found' }, 404);
    return accounts.withStore(owner.id, (store) => feed(c, store));
  });
  const feed = (c: Context, store: Store) => {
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
  };

  // ---------- static client (production), registered last ----------
  mountStatic(app as unknown as Hono, config.staticDir);

  return {
    app,
    accounts,
    stores,
    maintain: () => {
      accounts.prune();
      stores.maintain();
    },
  };
}

export function createApp(opts: AppOptions): Hono<Env> {
  return createServer(opts).app;
}
