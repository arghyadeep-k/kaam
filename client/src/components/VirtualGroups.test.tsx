import { render, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { VirtualGroups, type VirtualGroup, type VirtualGroupsHandle } from './VirtualGroups';

interface Item {
  id: string;
}
const groups = (...sizes: number[]): VirtualGroup<Item>[] =>
  sizes.map((n, g) => ({
    key: `g${g}`,
    label: `Group ${g}`,
    sub: `sub ${g}`,
    items: Array.from({ length: n }, (_, i) => ({ id: `g${g}-${i}` })),
  }));

function List({
  data,
  keepKey,
  handle,
}: {
  data: VirtualGroup<Item>[];
  keepKey?: string;
  handle?: React.Ref<VirtualGroupsHandle>;
}) {
  return (
    <VirtualGroups
      groups={data}
      itemKey={(i) => i.id}
      renderItem={(i, info) => (
        <div role="listitem" aria-posinset={info.pos} aria-setsize={info.size}>
          {i.id}
        </div>
      )}
      scroller="window"
      headerVariant="desktop"
      radius={12}
      groupGap={18}
      estimateRow={52}
      estimateHeader={40}
      {...(keepKey ? { keepKey } : {})}
      {...(handle ? { handleRef: handle } : {})}
    />
  );
}

describe('VirtualGroups', () => {
  it('renders only the rows near the viewport, with list semantics and positions', () => {
    render(<List data={groups(400, 400, 400)} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(60);
    const list = screen.getByRole('list', { name: 'Group 0 tasks' });
    const first = within(list).getAllByRole('listitem')[0]!;
    expect(first).toHaveAttribute('aria-posinset', '1');
    expect(first).toHaveAttribute('aria-setsize', '400');
    expect(screen.getByRole('heading', { name: 'Group 0' })).toBeInTheDocument();
    // far-away groups are not in the DOM
    expect(screen.queryByRole('heading', { name: 'Group 2' })).toBeNull();
  });

  it('gives the container the full height of all rows and headers', () => {
    const { container } = render(<List data={groups(10, 10)} />);
    const box = container.firstElementChild as HTMLElement;
    // 2 headers x 40 + 20 rows x 52 (estimates: nothing is measured in jsdom)
    expect(box.style.height).toBe(`${2 * 40 + 20 * 52}px`);
  });

  it('always renders the keepKey row, even far from the viewport', () => {
    render(<List data={groups(500)} keepKey="g0-450" />);
    expect(screen.getByText('g0-450')).toBeInTheDocument();
    // it is in a list of its own, separate from the rows at the top
    const lists = screen.getAllByRole('list');
    expect(lists.length).toBeGreaterThanOrEqual(2);
  });

  it('exposes scrollToKey', () => {
    const ref = createRef<VirtualGroupsHandle>();
    render(<List data={groups(20)} handle={ref} />);
    expect(typeof ref.current?.scrollToKey).toBe('function');
    expect(() => ref.current?.scrollToKey('g0-5')).not.toThrow();
    expect(() => ref.current?.scrollToKey('nope')).not.toThrow();
  });

  it('shows every row of a small list', () => {
    render(<List data={groups(3, 2)} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getAllByRole('list')).toHaveLength(2);
  });
});
