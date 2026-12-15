import { request, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { json, makeServer, TEST_PASSWORD, type TestServer } from './testkit';

/**
 * Header behaviour of the real node listener: it hands every non-GET request a body stream, and
 * browsers send bodiless DELETEs (and POSTs) with no Content-Length at all. app.request() cannot
 * show that, so these tests go through a real socket with exactly the headers given.
 */
let s: TestServer;
let http: HttpServer;
let port = 0;

beforeAll(async () => {
  s = makeServer();
  await new Promise<void>((resolve) => {
    http = serve({ fetch: s.raw.fetch, port: 0, hostname: '127.0.0.1' }, (info) => {
      port = (info as AddressInfo).port;
      resolve();
    }) as unknown as HttpServer;
  });
});
afterAll(() => {
  http.close();
});

/** One raw HTTP request; only the headers given are sent (no automatic Content-Length). */
function raw(
  method: string,
  path: string,
  headers: Record<string, string>,
  chunks: string[] = [],
  asChunked = false,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method, path, headers: { connection: 'close', ...headers } },
      (res) => {
        let body = '';
        res.on('data', (d: Buffer) => (body += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    if (asChunked) req.setHeader('transfer-encoding', 'chunked');
    for (const c of chunks) req.write(c);
    req.end();
  });
}

const auth = () => ({ authorization: `Bearer ${s.token}` });

describe('bodiless requests without a Content-Length work through the real listener', () => {
  it('DELETE /api/tasks/:id and DELETE /api/auth/sessions/:id', async () => {
    const body = JSON.stringify({ title: 'to delete' });
    const ok = await raw(
      'POST',
      '/api/tasks',
      { ...auth(), 'content-type': 'application/json', 'content-length': String(body.length) },
      [body],
    );
    expect(ok.status).toBe(201);
    const id = (JSON.parse(ok.body) as { id: string }).id;
    const del = await raw('DELETE', `/api/tasks/${id}`, auth());
    expect(del.status).toBe(200);

    const other = (await (
      await s.raw.request('/api/auth/login', json({ username: 'tester', password: TEST_PASSWORD }))
    ).json()) as { token: string };
    const list = (await (
      await s.raw.request('/api/auth/sessions', {
        headers: { authorization: `Bearer ${other.token}` },
      })
    ).json()) as { sessions: { id: string; current: boolean }[] };
    const target = list.sessions.find((x) => x.current) as { id: string };
    const revoke = await raw('DELETE', `/api/auth/sessions/${target.id}`, {
      authorization: `Bearer ${other.token}`,
    });
    expect(revoke.status).toBe(200);
  });

  it('POST /api/auth/logout and POST /api/settings/feed-token/rotate', async () => {
    const rotate = await raw('POST', '/api/settings/feed-token/rotate', auth());
    expect(rotate.status).toBe(200);
    const logout = await raw('POST', '/api/auth/logout', auth());
    expect(logout.status).toBe(200);
    expect((await raw('GET', '/api/tasks', auth())).status).toBe(401);
  });

  it('an explicit Content-Length: 0 is fine too', async () => {
    const t = s.addUser('zero');
    const r = await raw('POST', '/api/auth/logout', {
      authorization: `Bearer ${t.token}`,
      'content-length': '0',
    });
    expect(r.status).toBe(200);
  });
});

describe('bodies are still held to JSON through the real listener', () => {
  it('a chunked JSON body is accepted', async () => {
    const t = s.addUser('chunky');
    const r = await raw(
      'POST',
      '/api/sync',
      { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
      ['{"ops":', '[]}'],
      true,
    );
    expect(r.status).toBe(200);
  });

  it('a chunked text/plain body is refused with 415', async () => {
    const t = s.addUser('plain');
    const r = await raw(
      'POST',
      '/api/sync',
      { authorization: `Bearer ${t.token}`, 'content-type': 'text/plain' },
      ['{"ops":', '[]}'],
      true,
    );
    expect(r.status).toBe(415);
  });

  it('a text/plain body with a Content-Length is refused with 415', async () => {
    const body = '{"username":"tester","password":"x","remember":true,"label":"="}';
    const r = await raw(
      'POST',
      '/api/auth/login',
      { 'content-type': 'text/plain', 'content-length': String(body.length) },
      [body],
    );
    expect(r.status).toBe(415);
  });
});
