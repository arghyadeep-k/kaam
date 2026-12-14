import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import {
  defaultRangeExtractor,
  observeElementRect,
  useVirtualizer,
  useWindowVirtualizer,
  type Range,
  type Virtualizer,
} from '@tanstack/react-virtual';
import { cx } from './cx';
import { SectionHeader } from './SectionHeader';
import styles from './VirtualGroups.module.css';

export interface VirtualGroup<T> {
  key: string;
  label: string;
  sub?: string;
  items: T[];
}

/** Where a row sits in its group, for the list semantics and the card shape. */
export interface RowInfo {
  /** 1-based position in the group. */
  pos: number;
  /** Rows in the group. */
  size: number;
}

export interface VirtualGroupsHandle {
  /** Scrolls the row with this key into view, rendering it first if needed. */
  scrollToKey: (key: string) => void;
}

export interface VirtualGroupsProps<T> {
  groups: VirtualGroup<T>[];
  itemKey: (item: T) => string;
  /** Renders one row; it must return the `role="listitem"` element. */
  renderItem: (item: T, info: RowInfo) => ReactNode;
  /** The scrolling element, or 'window' when the page itself scrolls. */
  scroller: 'window' | HTMLElement | null;
  headerVariant: 'desktop' | 'phone';
  /** Corner radius of the card each group forms. */
  radius: number;
  /** Space above every header but the first. */
  groupGap: number;
  /** First guess at a row's height; real heights are measured. */
  estimateRow: number;
  estimateHeader: number;
  /** A row that is always rendered (the keyboard tab stop), so it can take focus when off screen. */
  keepKey?: string | null;
  handleRef?: Ref<VirtualGroupsHandle>;
  className?: string;
}

type Flat<T> =
  | { kind: 'header'; key: string; group: VirtualGroup<T>; first: boolean }
  | { kind: 'row'; key: string; group: VirtualGroup<T>; item: T; pos: number };

/**
 * Grouped cards (a header, then a card of rows) of which only the rows near the viewport exist in
 * the DOM. Headers and rows are flattened into one virtual list with measured heights; the rows
 * on screen are regrouped into one `role="list"` per group so the semantics stay a list of lists.
 */
export function VirtualGroups<T>(props: VirtualGroupsProps<T>) {
  return props.scroller === 'window' ? <WindowFlat {...props} /> : <ElementFlat {...props} />;
}

type AnyVirtualizer = Virtualizer<Window | Element, Element>;

function useFlat<T>(props: VirtualGroupsProps<T>) {
  const { groups, itemKey, keepKey } = props;
  const flat = useMemo(() => {
    const out: Flat<T>[] = [];
    groups.forEach((g, gi) => {
      out.push({ kind: 'header', key: `h:${g.key}`, group: g, first: gi === 0 });
      g.items.forEach((item, i) => {
        out.push({ kind: 'row', key: `r:${itemKey(item)}`, group: g, item, pos: i + 1 });
      });
    });
    return out;
  }, [groups, itemKey]);
  const keepIndex = useMemo(
    () => (keepKey ? flat.findIndex((f) => f.kind === 'row' && f.key === `r:${keepKey}`) : -1),
    [flat, keepKey],
  );
  const rangeExtractor = useCallback(
    (range: Range) => {
      const base = defaultRangeExtractor(range);
      if (keepIndex < 0 || base.includes(keepIndex)) return base;
      return [...base, keepIndex].sort((a, b) => a - b);
    },
    [keepIndex],
  );
  return { flat, rangeExtractor };
}

/** The measured height; the estimate where the browser cannot measure (jsdom reports 0). */
function measure(
  el: Element,
  _entry: ResizeObserverEntry | undefined,
  inst: { options: { estimateSize: (index: number) => number } },
): number {
  const h = Math.round(el.getBoundingClientRect().height);
  return h || inst.options.estimateSize(Number((el as HTMLElement).dataset.index));
}

const INITIAL_RECT = { width: 800, height: 900 };

function WindowFlat<T>(props: VirtualGroupsProps<T>) {
  const { flat, rangeExtractor } = useFlat(props);
  const box = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  // The list does not start at the top of the page: tell the virtualizer how far down it is.
  // Re-measured after every render; state is only set when the value changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const m = box.current
      ? Math.round(box.current.getBoundingClientRect().top + window.scrollY)
      : 0;
    setMargin((p) => (p === m ? p : m));
  });
  const v = useWindowVirtualizer({
    count: flat.length,
    estimateSize: (i) => (flat[i]?.kind === 'header' ? props.estimateHeader : props.estimateRow),
    getItemKey: (i) => flat[i]?.key ?? i,
    overscan: 6,
    scrollMargin: margin,
    rangeExtractor,
    initialRect: INITIAL_RECT,
    measureElement: measure,
  });
  return <FlatList {...props} flat={flat} v={v as unknown as AnyVirtualizer} boxRef={box} />;
}

function ElementFlat<T>(props: VirtualGroupsProps<T>) {
  const { flat, rangeExtractor } = useFlat(props);
  const box = useRef<HTMLDivElement>(null);
  const scroller = props.scroller === 'window' ? null : props.scroller;
  const [margin, setMargin] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!box.current || !scroller) return;
    const m = Math.round(
      box.current.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop,
    );
    setMargin((p) => (p === m ? p : m));
  });
  // The virtualizer's functions are not memoizable, which the React compiler rule warns about.
  // eslint-disable-next-line react-hooks/incompatible-library
  const v = useVirtualizer({
    count: flat.length,
    getScrollElement: () => scroller,
    estimateSize: (i) => (flat[i]?.kind === 'header' ? props.estimateHeader : props.estimateRow),
    getItemKey: (i) => flat[i]?.key ?? i,
    overscan: 6,
    scrollMargin: margin,
    rangeExtractor,
    initialRect: INITIAL_RECT,
    // An element that reports no height (jsdom, or not laid out yet) would render no rows at all.
    observeElementRect: (inst, cb) =>
      observeElementRect(inst, (r) => cb(r.height > 0 ? r : INITIAL_RECT)),
    measureElement: measure,
  });
  return <FlatList {...props} flat={flat} v={v as unknown as AnyVirtualizer} boxRef={box} />;
}

function FlatList<T>({
  flat,
  v,
  boxRef,
  renderItem,
  headerVariant,
  radius,
  groupGap,
  handleRef,
  className,
}: VirtualGroupsProps<T> & {
  flat: Flat<T>[];
  v: AnyVirtualizer;
  boxRef: React.RefObject<HTMLDivElement | null>;
}) {
  useImperativeHandle(
    handleRef,
    () => ({
      scrollToKey: (key) => {
        const i = flat.findIndex((f) => f.kind === 'row' && f.key === `r:${key}`);
        if (i >= 0) v.scrollToIndex(i, { align: 'auto' });
      },
    }),
    [flat, v],
  );

  // Rows on screen, regrouped: consecutive rows of one group share one list element.
  const items = v.getVirtualItems();
  const margin = v.options.scrollMargin;
  const chunks: { top: number; index: number; nodes: ReactNode[]; label?: string }[] = [];
  let open: (typeof chunks)[number] | null = null;
  let lastIndex = -2;
  let lastGroup: string | null = null;
  for (const vi of items) {
    const f = flat[vi.index];
    if (!f) continue;
    if (f.kind === 'header') {
      open = null;
      chunks.push({
        top: vi.start - margin,
        index: vi.index,
        nodes: [
          <div
            key={f.key}
            data-index={vi.index}
            ref={v.measureElement}
            className={styles.header}
            style={{ paddingTop: f.first ? 0 : groupGap }}
          >
            <SectionHeader variant={headerVariant} title={f.group.label} sub={f.group.sub} />
          </div>,
        ],
      });
    } else {
      if (!open || lastGroup !== f.group.key || vi.index !== lastIndex + 1) {
        open = { top: vi.start - margin, index: vi.index, nodes: [], label: f.group.label };
        chunks.push(open);
      }
      const size = f.group.items.length;
      open.nodes.push(
        <div
          key={f.key}
          role="none"
          data-index={vi.index}
          // eslint-disable-next-line react-hooks/refs
          ref={v.measureElement}
          className={cx(
            styles.piece,
            f.pos === 1 && styles.first,
            f.pos === size && styles.last,
            f.pos > 1 && styles.divided,
          )}
          style={
            {
              '--r': `${radius}px`,
            } as React.CSSProperties
          }
        >
          {renderItem(f.item, { pos: f.pos, size })}
        </div>,
      );
      lastGroup = f.group.key;
    }
    lastIndex = vi.index;
  }

  return (
    // eslint-disable-next-line react-hooks/refs
    <div ref={boxRef} className={cx(styles.box, className)} style={{ height: v.getTotalSize() }}>
      {chunks.map((c) =>
        c.label === undefined ? (
          <div key={`c${c.index}`} className={styles.chunk} style={{ top: c.top }}>
            {c.nodes}
          </div>
        ) : (
          <div
            key={`c${c.index}`}
            role="list"
            aria-label={`${c.label} tasks`}
            className={styles.chunk}
            style={{ top: c.top }}
          >
            {c.nodes}
          </div>
        ),
      )}
    </div>
  );
}
