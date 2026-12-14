import { useId, type InputHTMLAttributes, type Ref } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';
import styles from './SearchInput.module.css';

export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Visually hidden label text. */
  label: string;
  /** Trailing keyboard hint, e.g. "/". */
  hint?: string;
  wrapperClassName?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Sidebar search: 40h, radius 10, leading search icon and trailing kbd hint. */
export function SearchInput({
  label,
  hint = '/',
  wrapperClassName,
  className,
  id,
  ...rest
}: SearchInputProps) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <div className={cx(styles.wrap, wrapperClassName)}>
      <VisuallyHidden as="label" htmlFor={inputId}>
        {label}
      </VisuallyHidden>
      <Icon name="search" size={16} className={styles.icon} />
      <input
        id={inputId}
        type="search"
        placeholder={label}
        className={cx(styles.input, className)}
        {...rest}
      />
      {hint && (
        <span aria-hidden="true" className={styles.kbd}>
          {hint}
        </span>
      )}
    </div>
  );
}
