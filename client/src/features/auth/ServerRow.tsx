import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components';
import { probeServer, recentServers, type ProbeFailure } from '../../data/account';
import { hostOf, type ServerView } from './useServer';
import styles from './ServerRow.module.css';

/** Specific copy for each way a probe can fail. */
export function probeFailureCopy(reason: ProbeFailure, url: string | null): string {
  switch (reason) {
    case 'invalid-url':
      return 'That is not a web address. Try something like https://kaam.example.com.';
    case 'mixed-content':
      return "This page is on https, so it can't reach an http:// server. Use the server's https address.";
    case 'unreachable':
      return `Can't reach ${url ? hostOf(url) : 'that server'}. Check the address and your connection. If it is up, the server may not allow this app's address (KAAM_CORS_ORIGINS).`;
    case 'not-kaam':
      return `${url ? hostOf(url) : 'That address'} answered, but it is not a Kaam server.`;
    case 'incompatible':
      return `${url ? hostOf(url) : 'That server'} runs a version of Kaam this app can't talk to. Update the server or this app.`;
    case 'origin-not-allowed':
      return `${url ? hostOf(url) : 'That server'} doesn't allow sign-ins from ${location.origin}. Its admin can add it to KAAM_CORS_ORIGINS.`;
  }
}

interface Props {
  server: ServerView;
  /** "Logging in on server" or "Signing up on server". */
  caption: string;
  /** Hide the Change button (re-login on an existing account keeps its server). */
  locked?: boolean;
}

export function ServerRow({ server, caption, locked }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const panelId = useId();
  const inputId = useId();
  const changeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);

  // Focus moves into the panel on open and back to the button on close.
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (wasOpen.current) changeRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const toggle = () => {
    if (!open) {
      setText(server.isDefault ? '' : server.url);
      setError(null);
      setRecent(recentServers().filter((u) => u !== server.url));
    }
    setOpen(!open);
  };

  async function tryServer(address: string) {
    if (!address.trim()) {
      setError('Enter the address of a Kaam server.');
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const probe = await probeServer(address);
      if (probe.ok) {
        server.apply(probe);
        setOpen(false);
      } else {
        setError(probeFailureCopy(probe.reason, probe.serverUrl ?? address.trim()));
      }
    } finally {
      setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void tryServer(text);
  };

  const dot =
    server.status === 'ok' ? styles.ok : server.status === 'failed' ? styles.bad : styles.wait;

  return (
    <div className={styles.wrap}>
      <div className={styles.row}>
        <div className={styles.what}>
          <span className={styles.caption}>{caption}</span>
          <span className={styles.name}>
            <span aria-hidden="true" className={`${styles.dot} ${dot}`} />
            <span data-testid="server-name" className={styles.nameText}>
              {server.name}
            </span>
          </span>
        </div>
        {!locked && (
          <button
            ref={changeRef}
            type="button"
            className={styles.change}
            aria-expanded={open}
            aria-controls={panelId}
            onClick={toggle}
          >
            {open ? 'Cancel' : 'Change'}
          </button>
        )}
      </div>
      {server.status === 'failed' && !open && (
        <p className={styles.warn} role="status">
          Can&apos;t reach {server.name}. Check your connection or change the server.
        </p>
      )}
      {open && (
        <form id={panelId} className={styles.panel} onSubmit={submit} noValidate>
          <label htmlFor={inputId} className={styles.panelLabel}>
            Server address
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="url"
            inputMode="url"
            placeholder="https://kaam.example.com"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            className={styles.input}
            value={text}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${inputId}-help${error ? ` ${inputId}-err` : ''}`}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
          <span id={`${inputId}-help`} className={styles.help}>
            Use any Kaam server. We check the address and show its name before you continue.
          </span>
          <div aria-live="polite" id={`${inputId}-err`}>
            {error && <p className={styles.error}>{error}</p>}
          </div>
          {recent.length > 0 && (
            <div className={styles.recent}>
              <span className={styles.recentLabel} id={`${inputId}-recent`}>
                Recent servers
              </span>
              <ul className={styles.recentList} aria-labelledby={`${inputId}-recent`}>
                {recent.map((u) => (
                  <li key={u}>
                    <button
                      type="button"
                      className={styles.chip}
                      disabled={busy}
                      onClick={() => {
                        setText(u);
                        void tryServer(u);
                      }}
                    >
                      {hostOf(u)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className={styles.actions}>
            <Button variant="primary" size="md" type="submit" disabled={busy} className={styles.go}>
              {busy ? (
                <>
                  <span aria-hidden="true" className={styles.spinner} />
                  Checking…
                </>
              ) : (
                'Use this server'
              )}
            </Button>
            <Button
              variant="outline"
              size="md"
              disabled={busy}
              onClick={() => {
                server.backToDefault();
                setOpen(false);
              }}
            >
              Back to {server.defaultName}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
