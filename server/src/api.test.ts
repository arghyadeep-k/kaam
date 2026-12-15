import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INBOX_LIST_ID, localInstant, TAG_PALETTE, type Task } from '@kaam/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { openDb } from './db';
import { seedIfEmpty } from './seed';
import { prepareStore } from './userstores';
import { FIXED_NOW, json, makeServer, pull } from './testkit';

const patch = (body: unknown) => json(body, { method: 'PATCH' });

describe('CRUD', () => {
  it('creates missing lists and tags by name, with palette colours', async () => {
    const { app } = makeServer();
    const res = await app.request(
      '/api/tasks',
      json({
        title: 'Call plumber',
        list: 'Personal',
        tags: ['Home', '#errands', 'home'],
        dueDate: '2026-12-18',
        dueTime: '09:00',
        notes: 'ask about quote',
      }),
    );
    expect(res.status).toBe(201);
    const t = await res.json();
    expect(t).toMatchObject({
      title: 'Call plumber',
      list: 'Personal',
      // Tags come back in display order: the order they were created in.
      tags: ['home', 'errands'],
      dueDate: '2026-12-18',
      dueTime: '09:00',
      done: false,
      subtasks: [],
    });
    const tags = (await (await app.request('/api/tags')).json()) as {
      name: string;
      color: string;
    }[];
    expect(tags.map((x) => x.name)).toEqual(['home', 'errands']);
    expect(tags.map((x) => (x as { sort?: number }).sort)).toEqual([0, 1]);
    expect(tags.find((x) => x.name === 'home')?.color).toBe(TAG_PALETTE[0]);
    expect(tags.find((x) => x.name === 'errands')?.color).toBe(TAG_PALETTE[1]);
    const lists = (await (await app.request('/api/lists')).json()) as { name: string }[];
    expect(lists.map((l) => l.name)).toEqual(['Inbox', 'Personal']);

    // Second task reuses the existing list and tag, and takes the next colour for a new tag.
    await app.request(
      '/api/tasks',
      json({ title: 'B', list: 'personal', tags: ['home', 'bills'] }),
    );
    expect(((await (await app.request('/api/lists')).json()) as unknown[]).length).toBe(2);
    const tags2 = (await (await app.request('/api/tags')).json()) as {
      name: string;
      color: string;
    }[];
    expect(tags2).toHaveLength(3);
    expect(tags2.find((x) => x.name === 'bills')?.color).toBe(TAG_PALETTE[2]);
  });

  it('defaults to Inbox and lists live tasks, hiding done unless asked', async () => {
    const { app } = makeServer();
    const a = (await (await app.request('/api/tasks', json({ title: 'A' }))).json()) as Task & {
      list: string;
    };
    expect(a.list).toBe('Inbox');
    await app.request('/api/tasks', json({ title: 'B' }));
    await app.request(`/api/tasks/${a.id}`, patch({ done: true }));
    const open = (await (await app.request('/api/tasks')).json()) as { title: string }[];
    expect(open.map((t) => t.title)).toEqual(['B']);
    const all = (await (await app.request('/api/tasks?includeDone=1')).json()) as {
      title: string;
      done: boolean;
      doneAt: string | null;
    }[];
    expect(all).toHaveLength(2);
    expect(all.find((t) => t.title === 'A')).toMatchObject({ done: true });
  });

  it('patches fields, replaces tags and deletes', async () => {
    const { app } = makeServer();
    const t = (await (
      await app.request('/api/tasks', json({ title: 'X', tags: ['a', 'b'] }))
    ).json()) as { id: string };
    const p = await app.request(
      `/api/tasks/${t.id}`,
      patch({ title: 'Y', tags: ['b', 'c'], dueDate: '2026-12-20', list: 'Work' }),
    );
    expect(p.status).toBe(200);
    expect(await p.json()).toMatchObject({
      title: 'Y',
      tags: ['b', 'c'],
      dueDate: '2026-12-20',
      list: 'Work',
    });
    expect((await app.request(`/api/tasks/${t.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.request(`/api/tasks/${t.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await app.request(`/api/tasks/${t.id}`, patch({ title: 'z' }))).status).toBe(404);
    expect(((await (await app.request('/api/tasks')).json()) as unknown[]).length).toBe(0);
  });

  it('PATCH can remove a tag and re-add it', async () => {
    const { app } = makeServer();
    const t = (await (
      await app.request('/api/tasks', json({ title: 'X', tags: ['a', 'b'] }))
    ).json()) as { id: string };
    const p1 = await app.request(`/api/tasks/${t.id}`, patch({ tags: ['b'] }));
    expect(await p1.json()).toMatchObject({ tags: ['b'] });
    const p2 = await app.request(`/api/tasks/${t.id}`, patch({ tags: ['a', 'b'] }));
    expect(await p2.json()).toMatchObject({ tags: ['a', 'b'] });
    const p3 = await app.request(`/api/tasks/${t.id}`, patch({ tags: ['a'] }));
    expect(await p3.json()).toMatchObject({ tags: ['a'] });
  });

  it('completing a repeating task via PATCH spawns the next one', async () => {
    const { app } = makeServer();
    const t = (await (
      await app.request(
        '/api/tasks',
        json({
          title: 'Rep',
          dueDate: '2026-12-14',
          repeat: { kind: 'weeks', every: 2 },
          tags: ['x'],
        }),
      )
    ).json()) as { id: string };
    await app.request(`/api/tasks/${t.id}`, patch({ done: true }));
    const open = (await (await app.request('/api/tasks')).json()) as {
      dueDate: string;
      tags: string[];
      repeatOf: string;
    }[];
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ dueDate: '2026-12-28', tags: ['x'], repeatOf: t.id });
  });

  it('returns {error} for validation failures and applies nothing', async () => {
    const { app, store } = makeServer();
    const before = store.seq;
    for (const body of [
      { title: '' },
      { title: '   ' },
      { nope: 1, title: 'x' },
      { title: 'x', dueDate: '2026-13-45' },
      { title: 'x', tags: ['Bad Tag!'] },
    ]) {
      const res = await app.request('/api/tasks', json(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: expect.any(String) });
    }
    expect(store.seq).toBe(before);
  });

  it('manages lists, tags and smart lists', async () => {
    const { app } = makeServer();
    const l = (await (await app.request('/api/lists', json({ name: 'Errands' }))).json()) as {
      id: string;
    };
    expect((await app.request('/api/lists', json({ name: 'errands' }))).status).toBe(409);
    const lp = await app.request(`/api/lists/${l.id}`, patch({ name: 'Chores' }));
    expect(await lp.json()).toMatchObject({ name: 'Chores' });
    expect((await app.request(`/api/lists/${l.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(((await (await app.request('/api/lists')).json()) as unknown[]).length).toBe(1);

    const tg = (await (await app.request('/api/tags', json({ name: '#Work' }))).json()) as {
      id: string;
      name: string;
      color: string;
    };
    expect(tg).toMatchObject({ name: 'work', color: TAG_PALETTE[0] });
    expect((await app.request('/api/tags', json({ name: 'work' }))).status).toBe(409);
    // New tags go to the end of the order, and the list comes back in that order.
    const second = (await (
      await app.request('/api/tags', json({ name: 'a-first-by-name' }))
    ).json()) as {
      sort: number;
    };
    expect((tg as unknown as { sort: number }).sort).toBe(0);
    expect(second.sort).toBe(1);
    const listed = (await (await app.request('/api/tags')).json()) as { name: string }[];
    expect(listed.map((t) => t.name)).toEqual(['work', 'a-first-by-name']);
    await app.request(`/api/tags/${(second as unknown as { id: string }).id}`, {
      method: 'DELETE',
    });
    expect(
      await (await app.request(`/api/tags/${tg.id}`, patch({ color: '#112233' }))).json(),
    ).toMatchObject({ color: '#112233' });
    expect((await app.request('/api/tags', json({ name: 'x', color: 'red' }))).status).toBe(400);

    const sl = (await (
      await app.request(
        '/api/smart-lists',
        json({ name: 'Urgent work', filter: { tagIds: [tg.id], mode: 'all' } }),
      )
    ).json()) as { id: string; filter: { view: string; mode: string; tagIds: string[] } };
    expect(sl.filter).toMatchObject({ view: 'all', mode: 'all', tagIds: [tg.id] });
    expect(
      await (await app.request(`/api/smart-lists/${sl.id}`, patch({ name: 'Renamed' }))).json(),
    ).toMatchObject({ name: 'Renamed' });
    expect(((await (await app.request('/api/smart-lists')).json()) as unknown[]).length).toBe(1);
    expect((await app.request(`/api/smart-lists/${sl.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.request('/api/smart-lists/nope', { method: 'DELETE' })).status).toBe(404);
  });

  it('rejects blank names, and renames onto an existing name with 409', async () => {
    const { app } = makeServer();
    for (const [path, body] of [
      ['/api/tasks', { title: '  \t ' }],
      ['/api/lists', { name: ' ' }],
      ['/api/tags', { name: ' ' }],
      ['/api/tags', { name: '#' }],
      ['/api/smart-lists', { name: ' ' }],
    ] as const) {
      expect((await app.request(path, json(body))).status, path).toBe(400);
    }
    const t = (await (await app.request('/api/tasks', json({ title: 'T' }))).json()) as {
      id: string;
    };
    expect((await app.request(`/api/tasks/${t.id}`, patch({ title: '  ' }))).status).toBe(400);
    expect((await app.request(`/api/tasks/${t.id}`, patch({ list: ' ' }))).status).toBe(400);

    const a = (await (await app.request('/api/lists', json({ name: 'Alpha' }))).json()) as {
      id: string;
    };
    await app.request('/api/lists', json({ name: 'Beta' }));
    expect((await app.request(`/api/lists/${a.id}`, patch({ name: 'BETA' }))).status).toBe(409);
    expect((await app.request(`/api/lists/${a.id}`, patch({ name: 'ALPHA' }))).status).toBe(200);
    const g = (await (await app.request('/api/tags', json({ name: 'one' }))).json()) as {
      id: string;
    };
    await app.request('/api/tags', json({ name: 'two' }));
    expect((await app.request(`/api/tags/${g.id}`, patch({ name: '#Two' }))).status).toBe(409);
    expect((await app.request(`/api/tags/${g.id}`, patch({ name: '#One' }))).status).toBe(200);
  });

  it('merges smart-list filter patches instead of replacing the filter', async () => {
    const { app } = makeServer();
    const sl = (await (
      await app.request(
        '/api/smart-lists',
        json({ name: 'S', filter: { mode: 'all', due: 'week', search: 'x' } }),
      )
    ).json()) as { id: string };
    const p = (await (
      await app.request(`/api/smart-lists/${sl.id}`, patch({ filter: { showDone: true } }))
    ).json()) as { filter: Record<string, unknown> };
    expect(p.filter).toMatchObject({ mode: 'all', due: 'week', search: 'x', showDone: true });
  });

  it('protects the Inbox and moves tasks and smart-list filters when deleting a list', async () => {
    const { app } = makeServer();
    expect((await app.request(`/api/lists/${INBOX_LIST_ID}`, { method: 'DELETE' })).status).toBe(
      409,
    );
    const t = (await (
      await app.request('/api/tasks', json({ title: 'In work', list: 'Work' }))
    ).json()) as { id: string; listId: string };
    const keep = (await (
      await app.request('/api/tasks', json({ title: 'Elsewhere', list: 'Home' }))
    ).json()) as { id: string; listId: string };
    const sl = (await (
      await app.request(
        '/api/smart-lists',
        json({ name: 'S', filter: { listIds: [t.listId, keep.listId] } }),
      )
    ).json()) as { id: string };
    expect((await app.request(`/api/lists/${t.listId}`, { method: 'DELETE' })).status).toBe(200);
    const tasks = (await (await app.request('/api/tasks')).json()) as {
      title: string;
      listId: string;
      list: string;
    }[];
    expect(tasks.find((x) => x.title === 'In work')).toMatchObject({
      listId: INBOX_LIST_ID,
      list: 'Inbox',
    });
    expect(tasks.find((x) => x.title === 'Elsewhere')?.listId).toBe(keep.listId);
    const lists = (await (await app.request('/api/smart-lists')).json()) as {
      id: string;
      filter: { listIds: string[] };
    }[];
    expect(lists.find((x) => x.id === sl.id)?.filter.listIds).toEqual([keep.listId]);
  });

  it('a renamed Inbox still receives default and by-name tasks; no second Inbox appears', async () => {
    const { app, store } = makeServer();
    await app.request(
      `/api/lists/${INBOX_LIST_ID}`,
      json({ name: 'Home base' }, { method: 'PATCH' }),
    );
    const post = async (b: object) =>
      (await (await app.request('/api/tasks', json(b))).json()) as { listId: string };
    expect((await post({ title: 'a' })).listId).toBe(INBOX_LIST_ID);
    expect((await post({ title: 'b', list: 'inbox' })).listId).toBe(INBOX_LIST_ID);
    expect((await post({ title: 'c', list: 'Home Base' })).listId).toBe(INBOX_LIST_ID);
    expect(store.live('list')).toHaveLength(1);
    const dup = await app.request('/api/lists', json({ name: 'Inbox' }));
    expect(dup.status).toBe(409);
  });

  it('deleting a list rewrites smart lists whose view is that list to the Inbox', async () => {
    const { app } = makeServer();
    const w = (await (await app.request('/api/lists', json({ name: 'Work' }))).json()) as {
      id: string;
    };
    const sl = (await (
      await app.request('/api/smart-lists', json({ name: 'S', filter: { view: { list: w.id } } }))
    ).json()) as { id: string };
    await app.request(`/api/lists/${w.id}`, { method: 'DELETE' });
    const lists = (await (await app.request('/api/smart-lists')).json()) as {
      id: string;
      filter: { view: unknown };
    }[];
    expect(lists.find((x) => x.id === sl.id)?.filter.view).toEqual({ list: INBOX_LIST_ID });
  });

  it('CRUD writes are visible to sync pulls', async () => {
    const { app } = makeServer();
    await app.request('/api/tasks', json({ title: 'via REST', tags: ['t'] }));
    const p = await pull(app);
    expect(p.changes.task).toHaveLength(1);
    expect(p.changes.tag).toHaveLength(1);
    expect(p.changes.taskTag).toHaveLength(1);
    expect(p.changes.list).toHaveLength(1);
  });
});

describe('settings', () => {
  it('returns the feed token and rotates it', async () => {
    const { app, store } = makeServer();
    const s = (await (await app.request('/api/settings')).json()) as { feedToken: string };
    expect(s).toEqual({
      serverName: 'test-server',
      feedToken: store.feedToken,
      feedPath: '/feeds/tasks.ics',
    });
    const r = await app.request('/api/settings/feed-token/rotate', { method: 'POST' });
    const n = (await r.json()) as { feedToken: string };
    expect(n.feedToken).not.toBe(s.feedToken);
    expect((await app.request(`/feeds/tasks.ics?token=${s.feedToken}`)).status).toBe(404);
    expect((await app.request(`/feeds/tasks.ics?token=${n.feedToken}`)).status).toBe(200);
  });
});

describe('seed', () => {
  const seeded = () => makeServer({ seed: true });

  it('creates the design data', async () => {
    const { app } = seeded();
    const p = await pull(app);
    expect(p.changes.list).toHaveLength(5);
    expect(p.changes.list.find((l) => l.name === 'Inbox')?.id).toBe(INBOX_LIST_ID);
    expect(p.changes.list.map((l) => l.name)).toEqual([
      'Inbox',
      'Personal',
      'Work',
      'Homelab',
      'Groceries',
    ]);
    expect(p.changes.tag).toHaveLength(6);
    expect(Object.fromEntries(p.changes.tag.map((t) => [t.name, t.color]))).toEqual({
      work: '#2F4FD8',
      home: '#C2410C',
      homelab: '#0F766E',
      errands: '#7C3AED',
      urgent: '#B91C1C',
      bills: '#A16207',
    });
    // The design's tag order: work, home, homelab, errands, urgent, bills.
    expect(
      [...p.changes.tag].sort((a, b) => a.sort - b.sort).map((t) => `${t.sort}:${t.name}`),
    ).toEqual(['0:work', '1:home', '2:homelab', '3:errands', '4:urgent', '5:bills']);
    expect(p.changes.task).toHaveLength(18);
    expect(p.changes.task.filter((t) => t.done)).toHaveLength(4);
    expect(p.changes.subtask).toHaveLength(3);
    expect(p.changes.taskTag).toHaveLength(21);
  });

  it('spot-checks rows relative to today', async () => {
    const { app } = seeded();
    const tasks = (await (await app.request('/api/tasks?includeDone=1')).json()) as (Task & {
      list: string;
      tags: string[];
      subtasks: unknown[];
    })[];
    const by = (title: string) => tasks.find((t) => t.title === title) as (typeof tasks)[number];
    const today = '2026-12-14';

    const tls = by('Renew TLS certs on the reverse proxy');
    expect(tls).toMatchObject({
      dueDate: today,
      dueTime: '09:00',
      list: 'Homelab',
      tags: ['homelab', 'urgent'],
      repeat: { kind: 'days', every: 60 },
      reminder: `${today}T08:45`,
    });
    expect(tls.subtasks).toHaveLength(3);
    expect(by('Pay electric bill')).toMatchObject({ repeat: { kind: 'monthlyOn', day: 14 } });
    expect(by('Pay internet bill')).toMatchObject({
      dueDate: '2026-12-31',
      repeat: { kind: 'monthlyOn', day: 31 },
    });
    expect(by('Rotate offsite backup drive')).toMatchObject({
      dueDate: '2026-12-17',
      repeat: { kind: 'weeks', every: 2 },
    });
    expect(by('Replace furnace filter').repeat).toEqual({ kind: 'months', every: 3 });
    expect(by('Sort garage shelves').dueDate).toBeNull();
    expect(by('Review incident postmortem draft')).toMatchObject({
      done: true,
      dueTime: '14:30',
      doneAt: localInstant(FIXED_NOW()),
    });
    expect(by('Renew domain names')).toMatchObject({ done: true, dueDate: '2026-12-03' });
    expect(by('Quarterly access review').dueDate).toBe('2026-12-08');
    expect(by('Pay electric bill').createdAt.slice(0, 10)).toMatch(/^2026-11-1[34]$/);
  });

  it('shifts dates with the server clock', async () => {
    const { app } = makeServer({ seed: true }, () => new Date(2027, 2, 1, 12));
    const tasks = (await (await app.request('/api/tasks')).json()) as {
      title: string;
      dueDate: string;
    }[];
    expect(tasks.find((t) => t.title === 'Pay electric bill')?.dueDate).toBe('2027-03-01');
  });

  it('only runs on an empty database and honours KAAM_SEED=0', async () => {
    const s = seeded();
    const before = s.store.seq;
    expect(seedIfEmpty(s.store)).toBe(false);
    prepareStore(s.db, FIXED_NOW, true);
    expect(s.store.seq).toBe(before);
    const bare = await pull(makeServer({ seed: false }).app);
    expect(bare.changes.task).toHaveLength(0);
    expect(bare.changes.list.map((l) => l.id)).toEqual([INBOX_LIST_ID]); // Inbox even unseeded
  });
});

describe('calendar feed', () => {
  it('requires the token and serves text/calendar', async () => {
    const { app, store } = makeServer({ seed: true });
    expect((await app.request('/feeds/tasks.ics')).status).toBe(404);
    expect((await app.request('/feeds/tasks.ics?token=wrong')).status).toBe(404);
    const res = await app.request(`/feeds/tasks.ics?token=${store.feedToken}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const text = await res.text();
    expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(16); // 18 tasks minus 2 undated
    expect(text).toContain('SUMMARY:Renew TLS certs on the reverse proxy');
    expect(text).toContain('DTSTART:20261214T090000');
    expect(text).toContain('SUMMARY:✓ Review incident postmortem draft');
    expect(text).toContain('CATEGORIES:homelab,urgent');
  });

  it('filters by tag with any/all', async () => {
    const { app, store } = makeServer({ seed: true });
    const count = async (qs: string) =>
      (
        (await (await app.request(`/feeds/tasks.ics?token=${store.feedToken}&${qs}`)).text()).match(
          /BEGIN:VEVENT/g,
        ) ?? []
      ).length;
    expect(await count('tags=urgent')).toBe(2);
    expect(await count('tags=homelab,urgent')).toBe(5);
    expect(await count('tags=homelab,urgent&mode=any')).toBe(5);
    expect(await count('tags=homelab,urgent&mode=all')).toBe(1);
    expect(await count('tags=')).toBe(16);
    expect(await count('tags=nonexistent')).toBe(0);
  });
});

describe('static hosting', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kaam-static-'));
  const inline = "document.documentElement.dataset.theme='dark'";
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html><html><head><script>${inline}</script><script type="module" src="/assets/app-abc123.js"></script></head><body></body></html>`,
  );
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'sw.js'), 'self.skipWaiting()');
  writeFileSync(join(dir, 'registerSW.js'), '//');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"Kaam"}');
  writeFileSync(join(dir, 'icon.png'), 'png');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const { app } = makeServer({ staticDir: dir });

  it('serves index.html with a CSP hash for the inline theme script', async () => {
    const res = await app.request('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    const hash = createHash('sha256').update(inline).digest('base64');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    // The server picker needs to reach other servers; script/default stay locked to self.
    expect(csp).toContain("connect-src 'self' https: http:");
    expect(csp).not.toMatch(/default-src[^;]*https:/);
  });

  it('falls back to index.html for SPA routes, not for api/feeds/assets/files', async () => {
    const r = await app.request('/tasks?view=today');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<!doctype html>');
    expect((await app.request('/calendar')).status).toBe(200);
    const api = await app.request('/api/nope');
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: 'not found' });
    expect((await app.request('/feeds/other.ics')).status).toBe(404);
    expect((await app.request('/assets/missing.js')).status).toBe(404);
    expect((await app.request('/missing.png')).status).toBe(404);
  });

  it('sets cache headers per file class', async () => {
    const a = await app.request('/assets/app-abc123.js');
    expect(a.status).toBe(200);
    expect(a.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(a.headers.get('content-type')).toContain('text/javascript');
    for (const f of ['/sw.js', '/registerSW.js', '/manifest.webmanifest', '/index.html']) {
      expect((await app.request(f)).headers.get('cache-control'), f).toBe('no-cache');
    }
    expect((await app.request('/manifest.webmanifest')).headers.get('content-type')).toContain(
      'manifest+json',
    );
    expect((await app.request('/icon.png')).headers.get('content-type')).toBe('image/png');
  });

  it('does not serve files outside the directory', async () => {
    const res = await app.request('/..%2f..%2fetc%2fpasswd');
    expect(await res.text()).not.toContain('root:');
    expect((await app.request('/%E0%A4%A')).status).toBe(400);
  });

  it('classifies by the real file: traversal out of assets/ is not immutable and html gets the CSP', async () => {
    for (const p of [
      '/assets/..%2findex.html',
      '/assets/../index.html',
      '/assets/%2e%2e/index.html',
    ]) {
      const res = await app.request(p);
      expect(res.status, p).toBe(200);
      expect(res.headers.get('cache-control'), p).toBe('no-cache');
      expect(res.headers.get('content-security-policy'), p).toContain("default-src 'self'");
      expect(res.headers.get('x-content-type-options'), p).toBe('nosniff');
    }
    const real = await app.request('/assets/app-abc123.js');
    expect(real.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect((await app.request('/assets/../sw.js')).headers.get('cache-control')).toBe('no-cache');
    // An html file inside assets/ is served with the CSP and without immutable caching.
    writeFileSync(join(dir, 'assets', 'page.html'), '<html></html>');
    const h = await app.request('/assets/page.html');
    expect(h.headers.get('cache-control')).toBe('no-cache');
    expect(h.headers.get('content-security-policy')).toContain("default-src 'self'");
  });

  it('serves nothing when the directory is missing', async () => {
    const none = makeServer({ staticDir: join(dir, 'does-not-exist') });
    const res = await none.app.request('/');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not found' });
  });

  it('keeps the database usable alongside (smoke)', () => {
    expect(openDb(':memory:').open).toBe(true);
  });
});
