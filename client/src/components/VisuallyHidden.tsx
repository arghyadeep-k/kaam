import type { HTMLAttributes, LabelHTMLAttributes } from 'react';
import { cx } from './cx';
import styles from './VisuallyHidden.module.css';

export type VisuallyHiddenProps =
  | ({ as?: 'span' } & HTMLAttributes<HTMLSpanElement>)
  | ({ as: 'label' } & LabelHTMLAttributes<HTMLLabelElement>);

/** Content available to assistive tech only. Use `as="label"` for hidden input labels. */
export function VisuallyHidden(props: VisuallyHiddenProps) {
  if (props.as === 'label') {
    const { as: _as, className, ...rest } = props;
    void _as;
    // htmlFor is supplied by the caller.
    // eslint-disable-next-line jsx-a11y/label-has-associated-control
    return <label className={cx(styles.root, className)} {...rest} />;
  }
  const { as: _as, className, ...rest } = props;
  void _as;
  return <span className={cx(styles.root, className)} {...rest} />;
}
