// @vitest-environment node
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { INBOX_LIST_ID } from '@kaam/shared';
import * as A from '../actions';
import {
  closeTab,
  diffMaps,
  liveFromServer,
  liveFromStore,
  newDevice,
  openTab,
  rng,
  serverState,
  ServerBox,
  settleTimers,
  switchTo,
  type DeviceSim,
  type Rng,
  type Tab,
} from './harness';

import { DataStore } from '../store';
const withdrawn = new Set<string>();
const origRemove = DataStore.prototype.removePending;
DataStore.prototype.removePending = async function (ids: string[]) {
  const ok = await origRemove.call(this, ids);
  if (ok) ids.forEach((i) => withdrawn.add(i));
  return ok;
};
const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta', 'eta', 'theta'];

async function randomAction(t: Tab, r: Rng, committed: Set<string>) {
  switchTo(t);
  const ds = t.store.getDataset();
  const task = r.pick(ds.tasks);
  const sub = r.pick(ds.subtasks);
  const list = r.pick(ds.lists.filter((l) => l.id !== INBOX_LIST_ID));
  const before = new Set(t.store.outbox().map((o) => o.op.opId));
  const k = r.int(17);
  try {
    if (k <= 2 || !task) {
      await A.createTask({
        title: `${r.pick(WORDS)} ${r.int(1000)}`,
        tagNames: r.chance(0.4) ? [r.pick(WORDS)!] : [],
        repeat: r.chance(0.3) ? { kind: 'days', every: 1 } : null,
        dueDate: r.chance(0.5) ? '2026-12-20' : null,
        listId: list && r.chance(0.5) ? list.id : undefined,
      });
    } else if (k === 3) await A.updateTask(task.id, { title: `${r.pick(WORDS)} ${r.int(1000)}` });
    else if (k === 4)
      await A.updateTask(task.id, {
        notes: `n${r.int(100)}`,
        dueDate: r.chance(0.5) ? null : '2026-12-2' + r.int(10),
      });
    else if (k === 5 || k === 6) await A.setDone(task.id, !task.done);
    else if (k === 7) await A.deleteTask(task.id);
    else if (k === 8) await A.addTag(task.id, r.pick(WORDS)!);
    else if (k === 9) {
      const tt = r.pick(ds.taskTags.filter((x) => x.taskId === task.id));
      if (tt) await A.removeTag(task.id, tt.tagId);
    } else if (k === 10) await A.addSubtask(task.id, `s${r.int(100)}`);
    else if (k === 11 && sub) await A.updateSubtask(sub.id, { done: !sub.done });
    else if (k === 12 && sub) await A.deleteSubtask(sub.id);
    else if (k === 13) await A.createList(`L${r.int(5)}`);
    else if (k === 14 && list)
      await (r.chance(0.5) ? A.renameList(list.id, `R${r.int(50)}`) : A.deleteList(list.id));
    else if (k === 15) await A.undo();
    else if (k === 16) await A.createTag(r.pick(WORDS)! + r.int(3));
  } catch (e) {
    if (!/not found|cannot/.test(String(e))) throw e;
  }
  for (const o of t.store.outbox()) if (!before.has(o.op.opId)) committed.add(o.op.opId);
}

async function quiesce(devs: DeviceSim[]) {
  for (const d of devs)
    Object.assign(d.faults, {
      offline: false,
      sessionExpired: false,
      dropResponse: 0,
      duplicate: 0,
      maxDelayMs: 0,
    });
  for (let round = 0; round < 4; round++) {
    for (const d of devs)
      for (const t of d.tabs) {
        if (t.store.syncState === 'signedOut') await t.engine.login('pw');
        await t.engine.syncNow();
      }
    await settleTimers(5);
  }
  // let reloads triggered by channel messages finish
  for (const d of devs) for (const t of d.tabs) await t.store.reloadFromDb();
  await settleTimers(3);
}

async function check(box: ServerBox, devs: DeviceSim[], committed: Set<string>) {
  const all = await serverState(box);
  const live = liveFromServer(all);
  const problems: string[] = [];
  for (const d of devs)
    for (const t of d.tabs) {
      if (t.store.pendingCount !== 0)
        problems.push(
          `${t.label}: outbox not empty (${t.store.pendingCount}) ${JSON.stringify(t.store.outbox().map((o) => [o.op.kind, o.op.entity, o.state, o.sentCursor]))} state=${t.store.syncState} cursor=${t.store.cursor}`,
        );
      const diff = diffMaps(liveFromStore(t.store), live);
      if (diff.length)
        problems.push(`${t.label}: ${diff.length} diffs\n${diff.slice(0, 6).join('\n')}`);
      // zombies: rows the server deleted but the client shows
      for (const k of liveFromStore(t.store).keys()) {
        const s = all.get(k);
        if (s && s.deleted) problems.push(`${t.label}: zombie ${k}`);
      }
    }
  const applied = new Set(box.appliedOpIds());
  const issues = new Set(
    devs.flatMap((d) => d.tabs.flatMap((t) => t.store.getStatus().issues.map((i) => i.opId))),
  );
  const lost = [...committed].filter(
    (id) => !applied.has(id) && !issues.has(id) && !withdrawn.has(id),
  );
  const withdrawnButApplied = [...withdrawn].filter((id) => applied.has(id));
  if (withdrawnButApplied.length)
    problems.push(`undo withdrew ops the server applied: ${withdrawnButApplied.length}`);
  if (lost.length) problems.push(`lost ops: ${lost.length} e.g. ${lost.slice(0, 3)}`);
  return problems;
}

async function fuzz(seed: number, steps: number, opts: { tabs?: number; reopen?: boolean } = {}) {
  const r = rng(seed);
  const box = new ServerBox();
  const committed = new Set<string>();
  const devs = [
    await newDevice(box, 'A', r, opts.tabs ?? 1),
    await newDevice(box, 'B', r),
    await newDevice(box, 'C', r),
  ];
  for (const d of devs) for (const t of d.tabs) await t.engine.syncNow();
  const inflight: Promise<unknown>[] = [];
  for (let i = 0; i < steps; i++) {
    const d = r.pick(devs)!;
    const t = r.pick(d.tabs)!;
    const roll = r.int(20);
    if (roll < 8) await randomAction(t, r, committed);
    else if (roll < 12)
      inflight.push(t.engine.syncNow()); // not awaited: overlaps with later actions
    else if (roll < 15) d.faults.offline = !d.faults.offline;
    else if (roll === 15) {
      d.faults.dropResponse = r.chance(0.5) ? 0.3 : 0;
      d.faults.duplicate = r.chance(0.5) ? 0.3 : 0;
      d.faults.maxDelayMs = r.int(4);
    } else if (roll === 16) d.faults.sessionExpired = r.chance(0.5);
    else if (roll === 17 && t.store.syncState === 'signedOut')
      inflight.push(t.engine.login('pw').catch(() => {}));
    else if (roll === 18 && opts.reopen && d.tabs.length > 0) {
      // close a tab with ops pending and reopen it (same IndexedDB)
      await Promise.allSettled(inflight);
      closeTab(d, t);
      await openTab(box, d, r);
    } else await settleTimers(1);
  }
  await Promise.allSettled(inflight);
  await quiesce(devs);
  const problems = await check(box, devs, committed);
  const logs = devs.map((d) => `${d.name}: ${d.log.length} faults`).join(', ');
  return {
    problems,
    committed: committed.size,
    applied: box.appliedOpIds().length,
    logs,
    box,
    devs,
  };
}

describe('verifier fuzz', () => {
  for (const seed of Array.from({ length: Number(process.env.SEEDS ?? 12) }, (_, i) => i + 1)) {
    it(`seed ${seed}: 3 devices converge`, async () => {
      const res = await fuzz(seed * 7919, Number(process.env.STEPS ?? 250), {
        tabs: seed % 2 ? 2 : 1,
        reopen: seed % 3 === 0,
      });
      console.log(
        `seed ${seed}: committed=${res.committed} applied=${res.applied} ${res.logs} problems=${res.problems.length}`,
      );
      if (res.problems.length) console.log(res.problems.slice(0, 8).join('\n'));
      expect(res.problems).toEqual([]);
    }, 60_000);
  }
});
