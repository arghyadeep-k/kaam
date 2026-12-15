import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import { sheetDismisses } from './sheetDismisses';
import styles from './Dialog.module.css';

/**
 * Opens `ref` as a modal <dialog> on mount and closes it (restoring focus to the opener) on unmount.
 * The browser traps focus inside. Focus goes to the element matching `focusSel`; without a match it
 * stays where `showModal` puts it (the first control), or, with `focusSelf`, on the dialog itself
 * so a touch keyboard stays down.
 */
export function useModalDialog(
  ref: RefObject<HTMLDialogElement | null>,
  focusSel?: string,
  opts: { focusSelf?: boolean } = {},
) {
  const { focusSelf = false } = opts;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const opener = document.activeElement as HTMLElement | null;
    if (typeof d.showModal === 'function') {
      if (!d.open) d.showModal();
    } else d.setAttribute('open', '');
    const target = focusSel ? d.querySelector<HTMLElement>(focusSel) : null;
    if (target) target.focus();
    else if (focusSelf) {
      d.tabIndex = -1;
      d.focus({ preventScroll: true });
    }
    return () => {
      if (typeof d.close === 'function') {
        if (d.open) d.close();
      } else d.removeAttribute('open');
      if (opener && opener !== document.body && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [ref, focusSel, focusSelf]);
}

export interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Wider body for lists (day popover, shortcuts). */
  wide?: boolean;
  /** CSS selector of the element to focus on open (default: the first control). */
  focusSel?: string;
}

/**
 * A native modal <dialog> with a heading: the browser traps focus and handles Escape; focus returns
 * to the opener on close. Clicking the backdrop closes it.
 */
export function Modal({
  title,
  onClose,
  children,
  wide,
  focusSel = '[data-autofocus]',
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref, focusSel);
  return (
    // The native dialog is the interactive element; the click only handles the backdrop.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cx(styles.dialog, wide && styles.wide)}
      onCancel={(e) => {
        e.preventDefault();
        // A dialog inside another one (a popover in the drawer) must not close its parent too:
        // React bubbles this event through the component tree.
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <h2 id={titleId} className={styles.title}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}

export interface DrawerProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** CSS selector of the element to focus on open (default: the dialog itself). */
  focusSel?: string;
}

/**
 * A panel sliding in from the right edge over a scrim: for content that is inline on wide screens.
 * A modal <dialog>, so focus is trapped, Escape closes it and focus returns to the opener.
 */
export function Drawer({ title, onClose, children, focusSel }: DrawerProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useModalDialog(ref, focusSel, { focusSelf: true });
  return (
    // The native dialog is the interactive element; the click only handles the scrim.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
    <dialog
      ref={ref}
      aria-label={title}
      className={styles.drawer}
      data-testid="drawer"
      onCancel={(e) => {
        e.preventDefault();
        // A dialog inside another one (a popover in the drawer) must not close its parent too:
        // React bubbles this event through the component tree.
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

/** Pixels the on-screen keyboard covers, from `visualViewport`; 0 when there is none. */
function useKeyboardInset(enabled: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!enabled || !vv) return;
    const update = () =>
      setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [enabled]);
  return inset;
}

export interface SheetProps {
  /** Accessible name of the sheet. */
  title: string;
  onClose: () => void;
  /** full: nearly the whole screen (task details). auto: as tall as its content. */
  variant?: 'auto' | 'full';
  /** CSS selector of the element to focus on open. Without it the sheet itself is focused. */
  focusSel?: string;
  /** Lift the sheet above the on-screen keyboard. */
  keyboardAware?: boolean;
  /** Show a close (x) button in the top corner. */
  closeButton?: boolean;
  children: ReactNode;
}

/**
 * A bottom sheet on a native modal <dialog>: focus is trapped, Escape closes, focus returns to the
 * opener. Drag the handle down (or flick) to dismiss; tap the backdrop to dismiss.
 */
export function Sheet({
  title,
  onClose,
  variant = 'auto',
  focusSel,
  keyboardAware,
  closeButton,
  children,
}: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useModalDialog(ref, focusSel, { focusSelf: true });
  const kb = useKeyboardInset(!!keyboardAware);
  const drag = useRef<{ y: number; t: number; id: number } | null>(null);

  const setY = (y: number, animate: boolean) => {
    const d = ref.current;
    if (!d) return;
    d.style.transition = animate ? 'transform 180ms ease-out' : 'none';
    d.style.transform = y > 0 ? `translateY(${y}px)` : '';
  };

  const style = { '--kb': `${kb}px` } as CSSProperties;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- backdrop tap; Escape is the keyboard path
    <dialog
      ref={ref}
      aria-label={title}
      className={cx(styles.sheet, variant === 'full' && styles.full)}
      style={style}
      onCancel={(e) => {
        e.preventDefault();
        // A dialog inside another one (a popover in the drawer) must not close its parent too:
        // React bubbles this event through the component tree.
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        const outside =
          e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (outside) onClose();
      }}
    >
      <div
        className={styles.grab}
        data-testid="sheet-grab"
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, t: e.timeStamp, id: e.pointerId };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const s = drag.current;
          if (s && s.id === e.pointerId) setY(Math.max(0, e.clientY - s.y), false);
        }}
        onPointerUp={(e) => {
          const s = drag.current;
          drag.current = null;
          if (!s) return;
          const dy = e.clientY - s.y;
          if (sheetDismisses(dy, e.timeStamp - s.t)) onClose();
          else setY(0, true);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setY(0, true);
        }}
      >
        <span className={styles.handle} aria-hidden="true" />
      </div>
      {closeButton && (
        <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
          <Icon name="x" size={22} />
        </button>
      )}
      {children}
    </dialog>
  );
}
