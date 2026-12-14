import { describe, expect, expectTypeOf, it } from 'vitest';
import { TAG_PALETTE, type AnyOp, type PushRequest } from './types';

describe('types', () => {
  it('exposes the tag palette', () => {
    expect(TAG_PALETTE).toHaveLength(6);
    expect(TAG_PALETTE[0]).toBe('#2F4FD8');
  });
});

describe('Op typing', () => {
  it('rejects bogus or mistyped fields on a task op', () => {
    const base = {
      opId: 'o',
      entity: 'task',
      id: 't',
      kind: 'patch',
      ts: 'x',
      deviceId: 'd',
    } as const;
    const ok: AnyOp = { ...base, fields: { title: 'hi' } };
    // @ts-expect-error unknown field
    const bogus: AnyOp = { ...base, fields: { bogus: 1 } };
    // @ts-expect-error title must be a string
    const wrongType: AnyOp = { ...base, fields: { title: 42 } };
    const req: PushRequest = { ops: [ok] };
    expectTypeOf(req.ops).items.toEqualTypeOf<AnyOp>();
    expect([bogus, wrongType]).toHaveLength(2);
  });
});
