import { describe, expect, it } from 'vitest';
import { json, makeServer } from './testkit';

function chunked(totalBytes: number, chunk = 64 * 1024): RequestInit {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) return controller.close();
      const n = Math.min(chunk, totalBytes - sent);
      sent += n;
      controller.enqueue(new Uint8Array(n).fill(32));
    },
  });
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
    body,
    // Node's fetch needs duplex for streamed bodies.
    ...({ duplex: 'half' } as object),
  };
}

describe('request body limits', () => {
  it('refuses an oversized login by Content-Length alone, without reading the body', async () => {
    const { app } = makeServer({ password: 'pw', insecureNoAuth: false });
    let pulled = false;
    // highWaterMark 0: the stream is pulled only when somebody actually reads it.
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const res = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(400 * 1024 * 1024) },
      body,
      ...({ duplex: 'half' } as object),
    });
    expect(res.status).toBe(413);
    expect(pulled).toBe(false);
  });

  it('cuts off a chunked oversized login body', async () => {
    const { app } = makeServer({ password: 'pw', insecureNoAuth: false });
    const res = await app.request('/api/auth/login', chunked(1024 * 1024));
    expect(res.status).toBe(413);
  });

  it('still accepts a normal login', async () => {
    const { app } = makeServer({ password: 'pw', insecureNoAuth: false });
    const res = await app.request('/api/auth/login', json({ password: 'pw' }));
    expect(res.status).toBe(200);
  });

  it('limits other /api routes to 1 MB but lets /api/sync take up to 5 MB', async () => {
    const { app } = makeServer();
    const crud = await app.request('/api/tasks', chunked(2 * 1024 * 1024));
    expect(crud.status).toBe(413);
    const crudHeader = await app.request('/api/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(1024 * 1024 + 1) },
      body: '{}',
    });
    expect(crudHeader.status).toBe(413);
    // 2 MB of padding is past the 1 MB generic limit but inside sync's own 5 MB.
    const pad = ' '.repeat(2 * 1024 * 1024);
    const sync = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: `{"ops":[]${pad}}`,
    });
    expect(sync.status).toBe(200);
    const big = await app.request('/api/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(6 * 1024 * 1024) },
      body: '{"ops":[]}',
    });
    expect(big.status).toBe(413);
  });
});
