import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { ServerInfo } from '@kaam/shared';
import { Icon, Logo } from '../../components';
import { defaultServerUrl, probeServer } from '../../data/account';
import { hostOf } from './useServer';
import styles from './LandingPage.module.css';

const COMPOSE = `services:
  kaam:
    build: .
    ports:
      - "8787:8787"
    volumes:
      - kaam-data:/data
    environment:
      KAAM_ADMIN_USERNAME: you
      KAAM_ADMIN_PASSWORD: change-me-please
    restart: unless-stopped

volumes:
  kaam-data:`;

function Check() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--ok)"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function Feature({ icon, title, children }: { icon: ReactNode; title: string; children: string }) {
  return (
    <div className={styles.feature}>
      <span aria-hidden="true" className={styles.featureIcon}>
        {icon}
      </span>
      <h3 className={styles.featureTitle}>{title}</h3>
      <p className={styles.featureText}>{children}</p>
    </div>
  );
}

function Preview() {
  const rows: { title: string; meta: string; done?: boolean; time?: boolean }[] = [
    { title: 'Renew TLS certs on the reverse proxy', meta: '9:00 AM', time: true },
    { title: 'Rotate offsite backup drive', meta: 'Thu' },
    { title: 'Renew domain names', meta: 'Done', done: true },
    { title: 'Patch the hypervisor host', meta: 'Sun' },
  ];
  const days = [
    ['M', '14'],
    ['T', '15'],
    ['W', '16'],
    ['T', '17'],
    ['F', '18'],
    ['S', '19'],
    ['S', '20'],
  ];
  return (
    <div aria-hidden="true" className={styles.preview}>
      <div className={styles.pvHead}>
        <div className={styles.pvTitle}>
          <span className={styles.pvDate}>Tuesday, December 15</span>
          <span className={styles.pvH}>Today</span>
        </div>
        <div className={styles.pvSeg}>
          <span className={styles.pvSegOn}>List</span>
          <span className={styles.pvSegOff}>Calendar</span>
        </div>
      </div>
      <div className={styles.pvTags}>
        <span className={styles.pvTagOn}>#homelab</span>
        <span className={styles.pvTag}>#work</span>
        <span className={styles.pvTag}>#home</span>
        <span className={styles.pvTag}>#errands</span>
      </div>
      <div>
        {rows.map((r, i) => (
          <div key={r.title} className={`${styles.pvRow} ${i > 0 ? styles.pvRowTop : ''}`}>
            {r.done ? (
              <span className={styles.pvBoxDone}>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </span>
            ) : (
              <span className={styles.pvBox} />
            )}
            <span className={r.done ? styles.pvDoneTitle : styles.pvRowTitle}>{r.title}</span>
            <span className={r.time ? styles.pvTime : styles.pvMeta}>{r.meta}</span>
          </div>
        ))}
      </div>
      <div className={styles.pvDays}>
        {days.map(([d, n], i) => (
          <span key={i} className={i === 1 ? styles.pvDayOn : styles.pvDay}>
            {d}
            <br />
            <b className={styles.pvNum}>{n}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

export function LandingPage() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const base = defaultServerUrl();

  // Ask the server that served this page whether sign-ups are open. Unknown (still loading, or
  // unreachable) counts as open: the Sign up page repeats the check.
  useEffect(() => {
    let live = true;
    void probeServer(base).then((p) => {
      if (live && p.ok) setInfo(p.info);
    });
    return () => {
      live = false;
    };
  }, [base]);

  const setup = info?.setupRequired === true;
  const canCreate = !setup && info?.signups !== 'closed';
  const serverName = info?.name ?? hostOf(base);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMPOSE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable: the text is selectable */
    }
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerIn}>
          <Logo size={30} className={styles.logo} />
          <nav aria-label="Primary" className={styles.nav}>
            <a href="#features" className={styles.navLink}>
              Features
            </a>
            <a href="#self-host" className={styles.navLink}>
              Self-host
            </a>
            <Link to="/login" className={`${styles.navLink} ${styles.navStrong}`}>
              Log in
            </Link>
            {canCreate && (
              <Link to="/signup" className={styles.navCta}>
                Create account
              </Link>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className={styles.hero}>
          <div className={styles.heroText}>
            <span className={styles.badge}>Runs on your own server</span>
            <h1 className={styles.h1}>Your to-dos, on hardware you own.</h1>
            <p className={styles.lead}>
              Kaam keeps lists, tags and a calendar in one quiet app. Install it on your server,
              open it in any browser, and add it to your phone&apos;s home screen.
            </p>
            <div className={styles.heroActions}>
              {canCreate && (
                <Link to="/signup" className={styles.btnPrimary}>
                  Create your account
                </Link>
              )}
              <Link to="/login" className={canCreate ? styles.btnOutline : styles.btnPrimary}>
                Log in
              </Link>
            </div>
            {setup && (
              <p className={styles.setup} role="status">
                This server has no accounts yet — see the README.
              </p>
            )}
            <p className={styles.fine}>
              Works on desktop browsers, iPhone and Android. Offline edits sync when you reconnect.
            </p>
          </div>
          <Preview />
        </section>

        <section id="features" className={styles.features} aria-labelledby="features-h">
          <div className={styles.sectionIn}>
            <div className={styles.sectionHead}>
              <h2 id="features-h" className={styles.h2}>
                Everything a to-do app needs. Nothing it doesn&apos;t.
              </h2>
              <p className={styles.sectionLead}>
                Organize by list, slice by tag, plan on a calendar.
              </p>
            </div>
            <div className={styles.grid}>
              <Feature icon={<Icon name="list" size={20} />} title="Lists">
                Inbox, work, groceries, homelab. As many as you like, each with its own counts.
              </Feature>
              <Feature icon={<Icon name="tag" size={20} />} title="Tags and filters">
                Tag anything, then filter by any or all of them. Save a filter as a smart list.
              </Feature>
              <Feature icon={<Icon name="calendar" size={20} />} title="Calendar view">
                See the month at a glance, drag tasks onto days, and subscribe from any calendar
                app.
              </Feature>
              <Feature
                icon={
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                  >
                    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
                    <path d="M10.5 18.5h3" />
                  </svg>
                }
                title="Desktop and phone"
              >
                One web app that installs to your home screen and keeps working offline.
              </Feature>
              <Feature
                icon={
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />
                  </svg>
                }
                title="Light and dark"
              >
                Follows your system setting, or pick one and stick with it.
              </Feature>
              <Feature icon={<Icon name="server" size={20} />} title="Your data stays home">
                Everything lives in a database on your server. Export it whenever you want.
              </Feature>
            </div>
          </div>
        </section>

        <section id="self-host" className={styles.selfHost} aria-labelledby="self-host-h">
          <div className={styles.shText}>
            <h2 id="self-host-h" className={styles.h2}>
              Up and running in one command
            </h2>
            <p className={styles.sectionLead}>
              Run it with Docker Compose next to your other services. Put it behind your reverse
              proxy and share it with your household or team.
            </p>
            <ul className={styles.checks}>
              <li>
                <Check />
                Open or closed sign-ups, your choice
              </li>
              <li>
                <Check />
                One folder to back up
              </li>
            </ul>
          </div>
          <div className={styles.code}>
            <div className={styles.codeHead}>
              <span>docker-compose.yml</span>
              <button type="button" className={styles.copy} onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            {/* Keyboard users scroll long lines with the arrow keys. */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <pre className={styles.pre} tabIndex={0} aria-label="docker-compose.yml">
              {COMPOSE}
            </pre>
          </div>
        </section>

        <section className={styles.ctaWrap} aria-labelledby="cta-h">
          <div className={styles.cta}>
            <div className={styles.ctaText}>
              <h2 id="cta-h" className={styles.ctaH}>
                Get your list out of your head.
              </h2>
              <p className={styles.ctaSub}>
                {canCreate
                  ? 'Create an account on this server and add your first task in a few seconds.'
                  : 'Log in to this server and pick up your tasks.'}
              </p>
            </div>
            <div className={styles.ctaActions}>
              {canCreate && (
                <Link to="/signup" className={styles.ctaBtn}>
                  Create account
                </Link>
              )}
              <Link to="/login" className={styles.ctaBtnOutline}>
                Log in
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerIn}>
          <span>Kaam on {serverName}</span>
          <span className={styles.footerLinks}>
            <a href="#self-host">Docs</a>
            <a href="#self-host">Source code</a>
            <a href="#self-host">Privacy</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
