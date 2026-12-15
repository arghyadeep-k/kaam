import { useId, useState, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { cx } from '../../components';
import styles from './Field.module.css';

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  /** "(optional)" after the label. */
  optional?: boolean;
  /** Helper text under the input. */
  help?: string;
  /** Inline error: sets aria-invalid and is announced with the input. */
  error?: string | null;
  /** Shown at the right of the label row (e.g. "Forgot password?"). */
  labelAction?: ReactNode;
  /** Extra element ids appended to aria-describedby. */
  describedBy?: string;
  inputRef?: Ref<HTMLInputElement>;
}

function describe(id: string, help?: string, error?: string | null, extra?: string) {
  return (
    [help ? `${id}-help` : '', error ? `${id}-err` : '', extra ?? ''].filter(Boolean).join(' ') ||
    undefined
  );
}

function Notes({ id, help, error }: { id: string; help?: string; error?: string | null }) {
  return (
    <>
      {help && (
        <span id={`${id}-help`} className={styles.help}>
          {help}
        </span>
      )}
      {error && (
        <p id={`${id}-err`} className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}

export function Field({
  label,
  optional,
  help,
  error,
  labelAction,
  describedBy,
  inputRef,
  className,
  ...rest
}: FieldProps) {
  const id = useId();
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id} className={styles.label}>
          {label}
          {optional && <span className={styles.optional}> (optional)</span>}
        </label>
        {labelAction}
      </div>
      <input
        id={id}
        ref={inputRef}
        className={cx(styles.input, className)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe(id, help, error, describedBy)}
        {...rest}
      />
      <Notes id={id} help={help} error={error} />
    </div>
  );
}

/** A password input with the show/hide button. */
export function PasswordField({
  label,
  help,
  error,
  labelAction,
  describedBy,
  inputRef,
  className,
  ...rest
}: Omit<FieldProps, 'type' | 'optional'>) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id} className={styles.label}>
          {label}
        </label>
        {labelAction as ReactNode}
      </div>
      <div className={styles.pw}>
        <input
          id={id}
          ref={inputRef}
          type={shown ? 'text' : 'password'}
          className={cx(styles.input, styles.withToggle, className)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describe(id, help, error, describedBy)}
          {...rest}
        />
        <button
          type="button"
          className={styles.toggle}
          aria-label={shown ? 'Hide password' : 'Show password'}
          onClick={() => setShown((s) => !s)}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
            <circle cx="12" cy="12" r="3" />
            {shown && <path d="M4 4l16 16" />}
          </svg>
        </button>
      </div>
      <Notes id={id} help={help} error={error} />
    </div>
  );
}
