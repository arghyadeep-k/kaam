# Kaam

Kaam is a self-hosted, offline-first to-do app for one person. The server is a single Node process with a SQLite file; the app is a PWA that keeps all your data in the browser, works with no network, and syncs with the server when it can.

- Tasks with lists, tags, due date and time, repeat rules, notes (Markdown) and subtasks
- Quick-add syntax: `Call plumber fri 9am #home ^Personal` sets the title, due date and time, tag and list
- Calendar with month and week views; drag an unscheduled task onto a day to schedule it
- Smart lists: save any filter (tags, any/all match, list, due range) as a named list
- Calendar feed (ICS) you can subscribe to from any calendar app, optionally filtered by tag
- Phone PWA (screens at 720px and below) and a three-column desktop layout
- Offline-first: every feature except sign-in and the feed works without a network
- Light, dark or system theme

## Quick start (Docker Compose)

```sh
git clone <this repository> kaam && cd kaam
cp .env.example .env        # then edit .env and set a real KAAM_PASSWORD
docker compose up -d --build
```

Open http://localhost:8787 and sign in. Data lives in the `kaam-data` Docker volume (`/data/kaam.db` in the container). Compose refuses to start if `KAAM_PASSWORD` is not set. If you replace the named volume with a bind mount (`./data:/data`), create the directory yourself first with `mkdir data && sudo chown 1000:1000 data`; Docker would create it owned by root and the server, which runs as uid 1000, could not write to it.

## Run without Docker

Needs Node 22, plus `python3` and `make` for `better-sqlite3`'s install step. It ships prebuilt binaries for Linux (x64, arm64), macOS and Windows, so no C++ compiler is needed.

```sh
npm ci
npm run build
export KAAM_DB="$PWD/data/kaam.db"   # the backup command below reads it too
KAAM_PASSWORD='your password' npm start -w @kaam/server
```

The server listens on `0.0.0.0:8787`, stores data in the file named by `KAAM_DB` and serves the built client from `client/dist`.

## Configuration

All settings are environment variables.

| Variable                | Default                                                                   | Meaning                                                                                                                                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `KAAM_PASSWORD`         | none (required)                                                           | The sign-in password. The server refuses to start without it unless `KAAM_INSECURE_NO_AUTH=1`. Changing it signs out every device.                                                                                             |
| `KAAM_INSECURE_NO_AUTH` | unset                                                                     | `1` allows running with no password. Read [Security](#security) first. Ignored (with a warning) when `KAAM_PASSWORD` is set.                                                                                                   |
| `KAAM_PORT`             | `8787` (also reads `PORT`, but not in Docker: the image sets `KAAM_PORT`) | Port to listen on.                                                                                                                                                                                                             |
| `KAAM_HOST`             | `0.0.0.0`                                                                 | Address to bind. Use `127.0.0.1` to accept local connections only.                                                                                                                                                             |
| `KAAM_DB`               | `./data/kaam.db` (Docker: `/data/kaam.db`)                                | Path of the SQLite database. The directory is created if missing. A relative path is relative to the server's working directory, which is `server/` under `npm start -w @kaam/server`, so use an absolute path outside Docker. |
| `KAAM_SERVER_NAME`      | this machine's hostname                                                   | Name shown in the app (Settings) and by `/api/health`.                                                                                                                                                                         |
| `KAAM_SEED`             | on                                                                        | `0` skips the sample lists, tags and tasks that are created on the first run of an empty database.                                                                                                                             |
| `KAAM_STATIC_DIR`       | `client/dist` next to the server                                          | Directory with the built client. The Docker image sets it to `/app/client/dist`.                                                                                                                                               |
| `KAAM_TRUST_PROXY`      | unset                                                                     | `1` trusts `X-Forwarded-For`, `-Proto` and `-Host`. Only behind a reverse proxy; see [Security](#security).                                                                                                                    |
| `KAAM_ALLOWED_HOSTS`    | empty                                                                     | Comma-separated host names accepted in no-auth mode, in addition to IP addresses, `localhost`, this machine's hostname and `hostname.local`. Unused with a password.                                                           |

## Security

**A password is required.** The server will not start without `KAAM_PASSWORD`. Sign-in sets a `kaam_session` cookie (HttpOnly, SameSite=Lax, 30 days, renewed while in use). The cookie is marked `Secure` when the request arrived over HTTPS. Failed logins are limited to 10 per 15 minutes per client address (kept in memory, reset on restart). Sign-out revokes the session on the server.

**No-auth mode.** `KAAM_INSECURE_NO_AUTH=1` runs Kaam with no sign-in. Use it only on localhost or on a single-user machine you trust. The risk is the network: anyone who can reach the server's port can read and change every task, and nothing is logged about who did. Always pair it with `KAAM_HOST=127.0.0.1` (or, in Docker Compose, publish the port as `127.0.0.1:8787:8787`) so only this machine can connect. In this mode only these `Host` headers are accepted, and anything else gets `421`: IP addresses, `localhost`, this machine's hostname and `hostname.local`, and names in `KAAM_ALLOWED_HOSTS`. In Docker, "this machine's hostname" is the container's ID, so LAN names such as `mynas.local` must be listed in `KAAM_ALLOWED_HOSTS`. Behind a trusted proxy both the `Host` header and the `X-Forwarded-Host` the proxy adds must be accepted. This stops DNS-rebinding, where a hostile web page points its own name at your LAN address to talk to Kaam through your browser. With a password this check is off, because such a page has no session cookie.

**Cross-site requests are refused in every mode.** A browser request to `/api/*` that is marked cross-site (`Sec-Fetch-Site`, or a mismatching `Origin`) gets `403`. Tools such as curl send neither header and are not affected.

**Reverse proxy and HTTPS.** Put Kaam behind a proxy that terminates HTTPS if it is reachable beyond your own machine. Then set `KAAM_TRUST_PROXY=1` so the server honours `X-Forwarded-Proto` (for the `Secure` cookie flag), `X-Forwarded-For` (so the login rate limit sees real client addresses) and `X-Forwarded-Host`. Set it only when exactly one proxy hop sits in front and it is the sole way to reach the server: Kaam reads the rightmost entry of each forwarded header (the one that proxy appended), so with two proxies in a chain it would see the inner proxy, and with direct access a client can forge the headers. Plain HTTP sends the password unencrypted, so use HTTPS through a proxy for anything beyond a network you trust. A minimal Caddy setup:

```
kaam.example.com {
	reverse_proxy localhost:8787
}
```

Caddy gets a certificate automatically and sets the forwarded headers. If the proxy runs on the same host, publish the port on loopback only (`127.0.0.1:8787:8787` in `docker-compose.yml`).

**Calendar feed token.** `/feeds/tasks.ics` sits outside the password because calendar apps cannot sign in. It is protected by a random token instead; anyone with the feed URL can read your task titles, dates and notes. Rotate the token in Settings (Calendar feed, Rotate token) if the URL leaks; old URLs stop working immediately and you must re-subscribe with the new one. The token is also exposed by `GET /api/settings`, which needs a session.

**Responses** carry a strict Content-Security-Policy (same-origin only), `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`.

## Installing the PWA

Browsers only allow installation and service workers on HTTPS or on `localhost`. So `http://localhost:8787` can be installed as is; to install on a phone, serve Kaam over HTTPS. Two easy ways:

- A reverse proxy such as Caddy with a real domain (see above).
- [Tailscale](https://tailscale.com/kb/1153/enabling-https) HTTPS certificates, for example with `tailscale serve` (see its documentation for the current syntax).

Then use "Install" or "Add to Home Screen" in the browser. The first load needs the network; after that the app opens offline. Kaam asks the browser to keep its storage persistent (`navigator.storage.persist()`), and an installed app is the least likely to have it evicted.

When a new version is deployed, the app shows a "New version available" toast. It never reloads by itself; choose Reload when convenient.

## Offline and sync

- **The browser is the source of truth for the UI.** Every screen reads from IndexedDB, never from the network. The service worker caches the app shell (HTML, JS, CSS, fonts, icons, manifest) so every route opens offline, including a cold start of the installed app. `/api/*` and `/feeds/*` are never cached.
- **Every change is an operation** (create, patch or delete of a task, list, tag, subtask, tag-on-task or smart list) with a hybrid-logical-clock timestamp and a unique id. It is written to IndexedDB and to an outbox in one transaction, so the UI updates instantly online or offline.
- **Syncing.** The client pushes outbox operations in batches (up to 200, around 1 MB) and pulls changes after its cursor. It syncs shortly after each change, when the network comes back, when the tab regains focus, and every 30 seconds while visible; failures back off exponentially. The unique operation id makes retries safe: a replayed operation is ignored.
- **Conflicts** are resolved on the server, deterministically, per field: the later timestamp wins for each field, so two devices editing different fields of one task both keep their edits. A delete wins over any edit with an older timestamp, and a late edit does not bring a deleted task back. Subtasks and tags on tasks are separate rows and merge independently. Devices apply remote changes with the same rules and keep fields that still have a newer pending local operation.
- **Repeating tasks.** Completing a repeating task creates exactly one next task. Its id is derived from the completed task's id, so two devices completing the same task offline still end up with a single next task.
- **Rejected operations** (for example failed validation, or a device clock more than a day ahead of the server) are dropped from the queue and listed under Sync issues so they never block the rest.
- **Several tabs** share changes through a `BroadcastChannel`, and a Web Lock ensures only one tab syncs at a time.

Status line (sidebar footer, phone header, Settings):

| Message                           | Meaning                                                                                                                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synced · offline ready            | Everything is saved on the server and the app works offline.                                                                                                                                                                                                |
| Syncing…                          | A sync is in progress.                                                                                                                                                                                                                                      |
| Offline · N changes saved locally | The server is unreachable. Changes are kept in the browser and sent when it is back.                                                                                                                                                                        |
| Offline · no pending changes      | Same, with nothing waiting.                                                                                                                                                                                                                                 |
| Sync issue                        | The server returned an error or could not be used (for example `403` or `421`). The dialog shows the server's message; sync keeps retrying. Operations the server rejects do not change this state; they appear as a separate "N issues" button next to it. |
| Signed out · changes kept locally | The session expired or you signed out. Sign in again; queued changes are kept and then sync.                                                                                                                                                                |

What needs the network: signing in, the calendar feed URL (it updates when a device syncs), and Settings actions such as rotating the feed token. Everything else works offline.

## Calendar feed

Settings shows the feed URL: `https://your-host/feeds/tasks.ics?token=...`. Add `&tags=home,work` to limit it to tasks with those tags, and `&mode=all` to require all of them (the default is any). It returns tasks with a due date as iCalendar items (completed ones included). Subscribe to it from any calendar app. Calendar apps poll on their own schedule, so changes can take a while to show up.

## Backup and restore

The database is SQLite in WAL mode, so do not copy `kaam.db` alone while the server runs. Use SQLite's online backup through the bundled driver, which gives a consistent file:

```sh
# Docker Compose
docker compose exec kaam node -e "const D=require('better-sqlite3'); new D(process.env.KAAM_DB,{readonly:true}).backup('/data/backup.db').then(()=>console.log('ok'))"
docker compose cp kaam:/data/backup.db ./kaam-backup.db

# Without Docker (from the repository root, with KAAM_DB set as in "Run without Docker")
node -e "const D=require('better-sqlite3'); new D(process.env.KAAM_DB,{readonly:true}).backup('backup.db').then(()=>console.log('ok'))"
```

Restore:

1. Stop Kaam (`docker compose stop kaam`).
2. Replace `kaam.db` with the backup and delete `kaam.db-wal` and `kaam.db-shm` if present. With Docker, do this in a throwaway container that mounts the `kaam-data` volume (for example `docker run --rm -v kaam-data:/data -v "$PWD":/b alpine sh -c 'rm -f /data/kaam.db* && cp /b/kaam-backup.db /data/kaam.db && chown 1000:1000 /data/kaam.db'`). The volume's name is prefixed with the Compose project name (see `docker volume ls`), and the file must be owned by the `node` user (uid 1000).
3. Start Kaam. If you start with an empty volume and no backup, the sample data is created unless `KAAM_SEED=0`.
4. A backup also carries the calendar feed token, the session signing secret and the list of signed-out sessions as of the backup. After restoring, rotate the feed token in Settings, and change `KAAM_PASSWORD` if you signed a device out since the backup (that sign-out is not in the older file, so the session would work again).

How clients notice a changed server: every pull returns the database's `instanceId` and the current sequence number. A device resets its local copy from the server when the `instanceId` differs (the database was recreated from scratch, so it has a new id) or when its cursor is ahead of the server's sequence (an older backup was restored). A backup keeps the `instanceId` of the database it came from, so a restore is detected only through the cursor check. The reset keeps the device's pending changes and re-sends them, but rows the device had already synced that the new database lacks disappear from that device.

Caveats are listed below; the important one is that restoring a backup of the same database is only detected when it is older than what a device has already synced.

## Known limitations

- **Operations older than 30 days are forgotten by the server.** The server keeps the ids of applied operations for 30 days to ignore retries, then prunes them. A device that stayed offline for more than 30 days, or lost the reply to a push, may send operations the server has already applied. They are merged field by field with the same last-write-wins rule, so an old operation never overwrites a newer value; the cost is only a little redundant work. Separately, a session lasts 30 days, so a device offline longer must sign in again before its queued changes sync (they are kept).
- **Repeating task completed on two devices, plus an edit in between.** If you complete a repeating task on two devices while offline, and edit the generated next task on one of them before syncing, the other device's creation of that next task can overwrite the edit. There is still exactly one next task. Creates are last-writer-wins.
- **Restoring an older backup into the same database cannot always be detected.** Clients compare their cursor with the server's sequence number. If other devices have kept writing so that a client's cursor is not ahead of the restored database's sequence, and the instance is the same, that client keeps rows the backup does not have, and they are never removed from it. Replacing the database with a brand-new one (new `instanceId`) is detected. To be safe after restoring a backup, clear site data (or reinstall the PWA) on each device after its changes have synced.
- **Single user, single server process.** There are no accounts. Do not run several Kaam processes on one database, and keep the database on a local disk (WAL does not work on network file systems).
- **Reminders are stored, not delivered.** The reminder field is saved and synced, but Kaam sends no notifications.
- **The calendar feed is read-only** and only lists tasks that have a due date.
- **Browser storage can be cleared** by the browser or the user. Unsynced changes are lost with it. Sync regularly and use the installed app.
- **Login rate limit is in memory** and per client address; it resets when the server restarts.
- **Clock skew.** The server rejects operations whose timestamp is more than a day ahead of its own clock; they show up in Sync issues.

## Development

```sh
npm ci
npm run dev        # server (127.0.0.1:8787, no sign-in) and Vite client (http://localhost:5173) together
npm test           # Vitest: shared, server and client
npm run test:tz    # shared and server tests under four time zones
npm run e2e        # Playwright; builds first (browsers must be installed: npx playwright install)
npm run lint
npm run typecheck
npm run format:check
```

`npm run dev` loads `server/.env.development`, which sets `KAAM_HOST=127.0.0.1` and `KAAM_INSECURE_NO_AUTH=1`, so development never exposes an open server to your network. The Vite dev server proxies `/api` and `/feeds` to port 8787.

Layout (npm workspaces):

```
shared/   types, hybrid logical clock, operations and merge rules, filters, quick-add parser,
          dates, repeat rules, ICS builder (TypeScript source, bundled into the server)
server/   Hono app, better-sqlite3 store, sync, auth, static serving, seed data
client/   React app, IndexedDB data layer and sync engine (src/data), service worker (src/sw)
e2e/      Playwright tests, including the offline scenarios
```

## Tech stack

TypeScript everywhere. Client: React 19, React Router, Vite, Workbox (via vite-plugin-pwa), `idb`, `marked` and DOMPurify, fonts self-hosted through Fontsource. Server: Node 22, Hono, better-sqlite3, zod. Tests: Vitest, Testing Library, Playwright, axe-core.
