// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { successorId } from '@kaam/shared';
import * as A from '../actions';
import { HttpStatusError } from '../api';
import { newDevice, rng, ServerBox, switchTo, type Tab } from './harness';

const r = rng(7);
type Pushable = { api: { push: (o: unknown[]) => Promise<unknown> } };

describe('regressions', () => {
  it('N1 an undo in another tab (no broadcast delivered) cannot make the push loop spin', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'N1', r, 2);
    const [ta, tb] = d.tabs as [Tab, Tab];
    for (const m of [...d.hub.members]) d.hub.members.delete(m); // tab A only learns from IndexedDB
    switchTo(tb);
    await A.createTask({ title: 'will be undone in B' });
    await ta.store.reloadFromDb();
    expect(ta.store.pendingCount).toBe(1);
    let calls = 0;
    const orig = ta.store.markAttempted.bind(ta.store);
    ta.store.markAttempted = async (ids: string[]) => {
      calls++;
      if (calls === 1) {
        switchTo(tb);
        expect(await A.undo()).toBe(true);
      }
      if (calls > 20) throw new Error('markAttempted keeps being called: the push loop spins');
      return orig(ids);
    };
    await ta.engine.syncNow();
    expect(calls).toBeLessThan(5);
    expect(ta.store.pendingCount).toBe(0);
    expect(ta.store.getDataset().tasks).toEqual([]);
    expect(ta.store.syncState).toBe('synced');
  });

  it('N4 a 413 on every request keeps the queue and reports an error, with backoff', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'N4', r);
    const t = d.tabs[0]!;
    switchTo(t);
    for (let i = 0; i < 5; i++) await A.createTask({ title: `q${i}` });
    const api = (t.engine as unknown as Pushable).api;
    api.push = async () => {
      throw new HttpStatusError(413);
    };
    await t.engine.syncNow();
    expect(t.store.pendingCount).toBe(5);
    expect(t.store.getStatus().issues).toHaveLength(0);
    expect(t.store.syncState).toBe('error');
    expect(t.store.getDataset().tasks).toHaveLength(5);
  });

  it('N7 re-completing after un-completing keeps the live successor and its edits', async () => {
    const box = new ServerBox();
    const d = await newDevice(box, 'N7', rng(3));
    const t = d.tabs[0]!;
    switchTo(t);
    const id = await A.createTask({
      title: 'daily',
      dueDate: '2026-12-14',
      repeat: { kind: 'days', every: 1 },
    });
    await A.setDone(id, true);
    await A.updateTask(successorId(id), { title: 'edited successor' });
    await A.setDone(id, false);
    await A.setDone(id, true);
    await t.engine.syncNow();
    const live = t.store.getDataset().tasks.filter((x) => x.repeatOf === id);
    expect(live).toHaveLength(1);
    expect(live[0]?.title).toBe('edited successor');
    // and the same after the successor is confirmed by the server
    await A.setDone(id, false);
    await A.setDone(id, true);
    await t.engine.syncNow();
    expect(
      t.store
        .getDataset()
        .tasks.filter((x) => x.repeatOf === id)
        .map((x) => x.title),
    ).toEqual(['edited successor']);
  });
});
