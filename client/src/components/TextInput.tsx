import { useId, type InputHTMLAttributes, type Ref } from 'react';
import { cx } from './cx';
import { Icon } from './Icon';
import { VisuallyHidden } from './VisuallyHidden';
import styles from './TextInput.module.css';

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Visually hidden label text. */
  label: string;
  wrapperClassName?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Quick-add style input: 50h, radius 12, strong border, leading accent plus icon. */
export function TextInput({ label, wrapperClassName, className, id, ...rest }: TextInputProps) {
  const auto = useId();
  const inputId = id ?? auto;
  return (
    <div className={cx(styles.wrap, wrapperClassName)}>
      <VisuallyHidden as="label" htmlFor={inputId}>
        {label}
      </VisuallyHidden>
      <Icon name="plus" size={18} strokeWidth={2} className={styles.icon} />
      <input id={inputId} type="text" className={cx(styles.input, className)} {...rest} />
    </div>
  );
}
