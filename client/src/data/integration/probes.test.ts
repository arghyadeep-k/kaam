// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { INBOX_LIST_ID, createClock, makeOp, successorId, ulid, type AnyOp } from '@kaam/shared';
import * as A from '../actions';
import { DataStore } from '../store';
import { SyncEngine } from '../sync';
import {
  closeTab,
  diffMaps,
  env,
  faultyApi,
  liveFromServer,
  liveFromStore,
  newDevice,
  openTab,
  rng,
  serverState,
  ServerBox,
  settleTimers,
  switchTo,
  type Tab,
} from './harness';

const r = rng(42);
const title = (t: Tab, id: string) => t.store.getDataset().tasks.find((x) => x.id === id)?.title;
async function converged(box: ServerBox, tabs: Tab[]) {
  const live = liveFromServer(await serverState(box));
  return tabs.map((t) => diffMaps(liveFromStore(t.store), live));
}

describe('probes', () => {
  it('P1 a pull that lands between push (applied) and ack', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P1', r);
    const t = d.tabs[0]!;
    await t.engine.syncNow();
    switchTo(t);
    const id = await A.createTask({ title: 'between' });
    const realApi = (t.engine as unknown as { api: { push: (o: AnyOp[]) => Promise<unknown> } })
      .api;
    const orig = realApi.push.bind(realApi);
    realApi.push = async (ops) => {
      const res = await orig(ops);
      // Before the client sees the response, a pull (e.g. another code path) applies the server state.
      const p = await (await box.app.request(`/api/sync?cursor=${t.store.cursor}`)).json();
      await t.store.applyPull(p, false);
      return res;
    };
    await t.engine.syncNow();
    realApi.push = orig;
    expect(title(t, id)).toBe('between');
    await t.engine.syncNow();
    expect(t.store.pendingCount).toBe(0);
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('P2 an op the server rejects becomes an issue and leaves the outbox', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P2', r);
    const t = d.tabs[0]!;
    await t.engine.syncNow();
    const bad = { ...makeOp(t.store.clock, 'list', INBOX_LIST_ID, 'delete') } as AnyOp;
    await t.store.commit([bad]);
    switchTo(t);
    const id = await A.createTask({ title: 'good one after a bad one' });
    await t.engine.syncNow();
    expect(t.store.pendingCount).toBe(0);
    const issues = t.store.getStatus().issues;
    console.log('P2 issues:', JSON.stringify(issues.map((i) => i.reason)));
    expect(issues.map((i) => i.opId)).toEqual([bad.opId]);
    expect(t.store.getDataset().lists.some((l) => l.id === INBOX_LIST_ID)).toBe(true);
    expect(title(t, id)).toBe('good one after a bad one');
    expect(t.store.getStatus().state).toBe('synced');
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('P3 server restored from an older backup (reset) with sent and pending ops in the outbox', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P3', r);
    const other = await newDevice(box, 'P3o', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const old = await A.createTask({ title: 'before backup' });
    await t.engine.syncNow();
    const snap = box.snapshot();
    const after = await A.createTask({ title: 'after backup, confirmed' });
    await t.engine.syncNow(); // confirmed and dropped from outbox: will be lost by the restore (inherent)
    // A sent-but-unconfirmed op: push applies, pull fails.
    const sentOnly = await A.createTask({ title: 'sent, not confirmed' });
    const api = (t.engine as unknown as { api: { pull: (c: number) => Promise<unknown> } }).api;
    const op = api.pull;
    let pulls = 0;
    api.pull = async (c) => {
      // cycle = pull, push, pull: let the first through, lose the confirming one
      if (pulls++ >= 1) throw new (await import('../api')).NetworkError('x');
      return op(c);
    };
    await t.engine.syncNow();
    api.pull = op;
    expect(t.store.outbox().map((o) => o.state)).toEqual(['sent']);
    const pending = await A.createTask({ title: 'pending' });
    box.restore(snap);
    // another device writes enough to push the restored seq back past our cursor? keep it simple: below.
    await t.engine.syncNow();
    await other.tabs[0]!.engine.syncNow();
    const titles = t.store
      .getDataset()
      .tasks.map((x) => x.title)
      .sort();
    console.log('P3 client titles after reset:', titles, 'cursor', t.store.cursor);
    expect(title(t, old)).toBe('before backup');
    expect(title(t, sentOnly)).toBe('sent, not confirmed');
    expect(title(t, pending)).toBe('pending');
    expect(title(t, after)).toBeUndefined(); // lost with the restore, but consistently
    expect(t.store.pendingCount).toBe(0);
    expect(await converged(box, [t, other.tabs[0]!])).toEqual([[], []]);
  });

  it('P3b restore detected by the first pull, before the pending op is pushed', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P3b', r);
    const t = d.tabs[0]!;
    switchTo(t);
    await A.createTask({ title: 'base' });
    await t.engine.syncNow();
    const snap = box.snapshot();
    for (let i = 0; i < 3; i++) await A.createTask({ title: `lost ${i}` });
    await t.engine.syncNow();
    box.restore(snap);
    d.faults.offline = true;
    const pending = await A.createTask({ title: 'written offline after the restore' });
    d.faults.offline = false;
    await t.engine.syncNow();
    // The lost rows are gone on both sides and the pending op landed on the restored database.
    expect(
      t.store
        .getDataset()
        .tasks.map((x) => x.title)
        .sort(),
    ).toEqual(['base', 'written offline after the restore']);
    expect(title(t, pending)).toBe('written offline after the restore');
    expect(t.store.pendingCount).toBe(0);
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('P4 instanceId change (different database) keeps and re-pushes the outbox', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P4', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const a = await A.createTask({ title: 'old db row' });
    await t.engine.syncNow();
    d.faults.offline = true;
    const b = await A.createTask({ title: 'pending for new db' });
    await A.updateTask(a, { title: 'patch of a row the new db lacks' });
    d.faults.offline = false;
    box.fresh();
    await t.engine.syncNow();
    console.log(
      'P4 titles',
      t.store.getDataset().tasks.map((x) => x.title),
    );
    expect(title(t, b)).toBe('pending for new db');
    expect(t.store.pendingCount).toBe(0);
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('P5 multi-page pull (> 5000 rows) lands everything', async () => {
    const box = new ServerBox();
    const clock = createClock('scriptdev01');
    for (let b = 0; b < 12; b++) {
      const ops = Array.from({ length: 500 }, (_, i) =>
        makeOp(clock, 'task', ulid(), 'create', {
          title: `bulk ${b}-${i}`,
          listId: INBOX_LIST_ID,
          dueDate: null,
          dueTime: null,
          repeat: null,
          reminder: null,
          notes: '',
          done: false,
          doneAt: null,
          createdAt: '2026-12-01T00:00:00.000+00:00',
          repeatOf: null,
        } as never),
      );
      const res = await box.app.request('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops }),
      });
      expect(res.status).toBe(200);
    }
    const d = await newDevice(box, 'P5', r);
    const pulls: number[] = [];
    const t = d.tabs[0]!;
    const api = (
      t.engine as unknown as { api: { pull: (c: number) => Promise<{ more?: boolean }> } }
    ).api;
    const op = api.pull.bind(api);
    api.pull = async (c) => {
      pulls.push(c);
      return op(c);
    };
    await t.engine.syncNow();
    console.log('P5 pull cursors', pulls, 'tasks', t.store.getDataset().tasks.length);
    expect(pulls.length).toBe(2);
    expect(t.store.getDataset().tasks.length).toBe(6000);
    expect((await converged(box, [t]))[0]).toEqual([]);
  }, 60_000);

  it('P6 a 401 in the middle of a cycle (push ok, pull 401)', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P6', r);
    const t = d.tabs[0]!;
    await t.engine.syncNow();
    switchTo(t);
    const id = await A.createTask({ title: 'pushed then 401' });
    const api = (t.engine as unknown as { api: { pull: (c: number) => Promise<unknown> } }).api;
    const op = api.pull;
    let pulls = 0;
    api.pull = async (c) => {
      if (pulls++ >= 1) d.faults.sessionExpired = true; // the confirming pull gets the 401
      return op(c);
    };
    await t.engine.syncNow();
    api.pull = op;
    expect(t.store.syncState).toBe('signedOut');
    expect(t.store.outbox().map((o) => o.state)).toEqual(['sent']);
    await A.updateTask(id, { notes: 'queued while signed out' });
    await t.engine.syncNow({ quiet: true, poll: true }); // background cycle: stays paused
    expect(t.store.pendingCount).toBe(2);
    await t.engine.login('pw');
    expect(t.store.syncState).toBe('synced');
    expect(t.store.pendingCount).toBe(0);
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('P7a HLC persists across reloads even when the wall clock goes backwards', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P7', r);
    let t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({ title: 'v1' });
    const ts1 = t.store.outbox()[0]!.op.ts;
    closeTab(d, t);
    const store = await DataStore.open({
      dbName: d.dbName,
      channel: null,
      strictValidation: true,
      wallNow: () => Date.now() - 3_600_000,
    });
    t = {
      store,
      engine: new SyncEngine(store, faultyApi(box, d.faults, r, d.log), env(d)),
      label: 'reopened',
    };
    switchTo(t);
    await A.updateTask(id, { title: 'v2' });
    const ts2 = t.store.outbox()[1]!.op.ts;
    expect(ts2 > ts1).toBe(true);
    await t.engine.syncNow();
    expect(title(t, id)).toBe('v2');
  });

  it('P7b two tabs racing to persist meta.hlc keep the max', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P7b', r, 2);
    const [t1, t2] = d.tabs as [Tab, Tab];
    switchTo(t1);
    const p1 = A.createTask({ title: 'tab1' });
    switchTo(t2);
    const p2 = A.createTask({ title: 'tab2' });
    await Promise.all([p1, p2]);
    const hlc = (await t1.store.db.get('meta', 'hlc')) as string;
    await settleTimers(3);
    const max = [...t1.store.outbox(), ...t2.store.outbox()]
      .map((o) => o.op.ts)
      .sort()
      .at(-1);
    expect(hlc).toBe(max);
  });

  it('P7c causality across a reload: an edit made after seeing a fast-clock device must win', async () => {
    const box = new ServerBox();
    const fast = await newDevice(box, 'fast', r);
    const slowDev = await newDevice(box, 'slow', r);
    // fast device's clock is 1 hour ahead (allowed: < 24h)
    const fs = await DataStore.open({
      dbName: fast.dbName + 'x',
      channel: null,
      strictValidation: true,
      wallNow: () => Date.now() + 3_600_000,
    });
    const ft: Tab = {
      store: fs,
      engine: new SyncEngine(fs, faultyApi(box, fast.faults, r, fast.log), env(fast)),
      label: 'fast',
    };
    switchTo(ft);
    const id = await A.createTask({ title: 'from fast device' });
    await ft.engine.syncNow();

    // (i) the slow device's syncing tab: receive() advances the clock -> its edit wins
    const st = slowDev.tabs[0]!;
    await st.engine.syncNow();
    switchTo(st);
    await A.updateTask(id, { title: 'slow edit, same session' });
    await st.engine.syncNow();
    const r1 = title(st, id);

    // (ii) the slow device reloads (offline cold start) and edits again
    await ft.engine.syncNow();
    switchTo(ft);
    await A.updateTask(id, { title: 'fast edit 2' });
    await ft.engine.syncNow();
    await st.engine.syncNow(); // slow device sees 'fast edit 2'
    expect(title(st, id)).toBe('fast edit 2');
    closeTab(slowDev, st);
    slowDev.faults.offline = true;
    const st2 = await openTab(box, slowDev, r);
    switchTo(st2);
    expect(title(st2, id)).toBe('fast edit 2'); // what the user sees before editing
    await A.updateTask(id, { title: 'slow edit after reload' });
    slowDev.faults.offline = false;
    await st2.engine.syncNow();
    const r2 = title(st2, id);

    // (iii) a non-syncing second tab of the slow device (never ran a pull itself)
    await ft.engine.syncNow();
    switchTo(ft);
    await A.updateTask(id, { title: 'fast edit 3' });
    await ft.engine.syncNow();
    const st3 = await openTab(box, slowDev, r); // opened BEFORE the pull that brings 'fast edit 3'
    await st2.engine.syncNow(); // tab 2 pulls; tab 3 learns via BroadcastChannel only
    await settleTimers(5);
    expect(title(st3, id)).toBe('fast edit 3');
    switchTo(st3);
    await A.updateTask(id, { title: 'edit from the non-syncing tab' });
    await st2.engine.syncNow();
    await settleTimers(5);
    await st3.store.reloadFromDb();
    const r3 = title(st3, id);
    console.log(
      `P7c (i) same session -> ${r1} | (ii) after reload -> ${r2} | (iii) non-syncing tab -> ${r3}`,
    );
    expect(r1).toBe('slow edit, same session');
    expect(r2).toBe('slow edit after reload');
    expect(r3).toBe('edit from the non-syncing tab');
  });

  it('P8 tab closed with ops pending, reopened: ops survive and sync', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P8', r);
    d.faults.offline = true;
    const t = d.tabs[0]!;
    switchTo(t);
    const ids = [await A.createTask({ title: 'p1' }), await A.createTask({ title: 'p2' })];
    await A.deleteTask(ids[0]!);
    closeTab(d, t);
    d.faults.offline = false;
    const t2 = await openTab(box, d, r);
    expect(t2.store.pendingCount).toBe(3);
    expect(title(t2, ids[1]!)).toBe('p2');
    await t2.engine.syncNow();
    expect(t2.store.pendingCount).toBe(0);
    expect((await converged(box, [t2]))[0]).toEqual([]);
  });
});

describe('size', () => {
  it('P9 a batch of 200 offline notes edits larger than the 5 MB body limit', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'P9', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({ title: 'big notes' });
    await t.engine.syncNow();
    d.faults.offline = true;
    for (let i = 0; i < 200; i++) await A.updateTask(id, { notes: 'é'.repeat(19990) + i });
    d.faults.offline = false;
    for (let i = 0; i < 3; i++) await t.engine.syncNow();
    console.log(`P9 state=${t.store.syncState} pending=${t.store.pendingCount}`);
    expect(t.store.pendingCount).toBe(0);
  }, 60_000);
});

describe('undo', () => {
  it('U1 pending group: withdrawn, never reaches the server', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'U1', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({ title: 'oops' });
    expect(await A.undo()).toBe(true);
    await t.engine.syncNow();
    expect((await serverState(box)).has(`task:${id}`)).toBe(false);
  });

  it('U2 sent group: inverse ops', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'U2', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({ title: 'x' });
    await t.engine.syncNow();
    await A.updateTask(id, { title: 'y' });
    await t.engine.syncNow();
    await A.undo();
    await t.engine.syncNow();
    expect(title(t, id)).toBe('x');
    await A.deleteTask(id);
    await t.engine.syncNow();
    await A.undo();
    await t.engine.syncNow();
    expect(title(t, id)).toBe('x');
    expect((await converged(box, [t]))[0]).toEqual([]);
  });

  it('U3 undo after a push whose response was lost', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'U3', r);
    const t = d.tabs[0]!;
    await t.engine.syncNow();
    switchTo(t);
    const id = await A.createTask({ title: 'keep me' });
    await t.engine.syncNow();
    await A.deleteTask(id);
    d.faults.dropResponse = 1; // the server applies the delete, the client never hears back
    await t.engine.syncNow();
    d.faults.dropResponse = 0;
    expect(t.store.outbox()[0]?.state).toBe('pending');
    expect(await A.undo()).toBe(true);
    const shownAfterUndo = title(t, id);
    await t.engine.syncNow();
    const shownAfterSync = title(t, id);
    console.log(`U3 after undo: ${shownAfterUndo} | after sync: ${shownAfterSync}`);
    expect(shownAfterSync).toBe('keep me');
  });

  it('U4 undo a completed repeating task (after sync), then complete again: a successor must appear', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'U4', r);
    const t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({
      title: 'daily',
      dueDate: '2026-12-14',
      repeat: { kind: 'days', every: 1 },
    });
    await t.engine.syncNow();
    await A.setDone(id, true);
    await t.engine.syncNow();
    await A.undo();
    await t.engine.syncNow();
    expect(t.store.getDataset().tasks.filter((x) => x.title === 'daily')).toHaveLength(1);
    await A.setDone(id, true);
    await t.engine.syncNow();
    const live = t.store.getDataset().tasks.filter((x) => x.title === 'daily');
    console.log(
      'U4 after re-complete:',
      live.map((x) => `${x.id === id ? 'orig' : 'succ'} done=${x.done}`),
    );
    expect(live.find((x) => x.id === successorId(id) && !x.done)).toBeTruthy();
  });

  it('U5 undo a delete after another device edited the task: does undo clobber the other edit?', async () => {
    const box = new ServerBox();
    const a = await newDevice(box, 'U5a', r);
    const b = await newDevice(box, 'U5b', r);
    const ta = a.tabs[0]!;
    const tb = b.tabs[0]!;
    switchTo(ta);
    const id = await A.createTask({ title: 'shared', notes: 'orig' });
    await ta.engine.syncNow();
    await tb.engine.syncNow();
    switchTo(tb);
    await A.updateTask(id, { notes: 'B edited notes' });
    await tb.engine.syncNow();
    switchTo(ta);
    await A.deleteTask(id); // A has not pulled B's edit yet: its undo snapshot has notes=orig
    await ta.engine.syncNow();
    await A.undo();
    await ta.engine.syncNow();
    await tb.engine.syncNow();
    const notes = ta.store.getDataset().tasks.find((x) => x.id === id)?.notes;
    console.log(`U5 notes after undo of delete: ${notes}`);
    expect(notes).toBe('B edited notes');
  });
});
