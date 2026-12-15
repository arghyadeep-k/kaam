# Kaam

Kaam is a self-hosted, offline-first to-do app with accounts. The server is a single Node process with SQLite files (one per account); the app is a PWA that keeps your data in the browser, works with no network, and syncs with the server when it can.

- Tasks with lists, tags, due date and time, repeat rules, notes (Markdown) and subtasks
- Quick-add syntax: `Call plumber fri 9am #home ^Personal` sets the title, due date and time, tag and list
- Calendar with month and week views; drag an unscheduled task onto a day to schedule it
- Smart lists: save any filter (tags, any/all match, list, due range) as a named list
- Calendar feed (ICS) you can subscribe to from any calendar app, optionally filtered by tag
- Phone PWA (screens at 720px and below) and a three-column desktop layout
- Offline-first: every feature except sign-in and the feed works without a network
- Accounts with a username and password; sign-ups can be open or closed
- A server picker: one app can sign in to any Kaam server
- Light, dark or system theme

## Quick start (Docker Compose)

```sh
git clone <this repository> kaam && cd kaam
cp .env.example .env        # then edit .env: set KAAM_ADMIN_PASSWORD (12 or more characters)
docker compose up -d --build
```

Open http://localhost:8787 and log in with `KAAM_ADMIN_USERNAME` (`admin` in `.env.example`) and the password you set. Data lives in the `kaam-data` Docker volume (`/data` in the container). If you replace the named volume with a bind mount (`./data:/data`), create the directory yourself first with `mkdir data && sudo chown 1000:1000 data`; Docker would create it owned by root and the server, which runs as uid 1000, could not write to it.

`KAAM_ADMIN_USERNAME` and `KAAM_ADMIN_PASSWORD` are optional in `docker-compose.yml` on purpose: the server needs them only on its first start (or when it migrates an old database, see [Upgrading](#upgrading-from-the-single-user-version)). If they are needed and missing or invalid, it refuses to start and says why in `docker compose logs kaam`. Every other setting in the [table below](#configuration) that `docker-compose.yml` lists (`KAAM_SIGNUPS`, `KAAM_CORS_ORIGINS`, `KAAM_SERVER_NAME`, `KAAM_TRUST_PROXY`, `KAAM_SEED`) is read from `.env` the same way; add the line there and run `docker compose up -d` to apply it.

## Run without Docker

Needs Node 22, plus `python3` and `make` for `better-sqlite3`'s install step. It ships prebuilt binaries for Linux (x64, arm64), macOS and Windows, so no C++ compiler is needed.

```sh
npm ci
npm run build
export KAAM_DB="$PWD/data/kaam.db"   # the CLI and the backup command below read it too
KAAM_ADMIN_USERNAME=admin KAAM_ADMIN_PASSWORD='a long password' npm start -w @kaam/server
```

The server listens on `0.0.0.0:8787`, keeps its data in the directory of `KAAM_DB` and serves the built client from `client/dist`.

## Accounts

- **Usernames** are 3 to 32 characters from `a-z 0-9 . _ -`, starting with a letter or digit. They are case-insensitive (stored in lowercase) and unique. A display name is optional.
- **Passwords** are 12 to 256 characters and must differ from the username. They are hashed with scrypt (Node's built-in) and never stored in the clear.
- **Sign-ups** are closed by default: `POST /api/auth/signup` answers `403`, and the sign-up page and the landing page's "Create account" buttons are hidden. Set `KAAM_SIGNUPS=open` to let anyone who can reach the server create an account. Sign-up creates ordinary users; admins are the bootstrap admin and accounts added with `--admin`.
- **The first admin** comes from the environment: with `KAAM_ADMIN_USERNAME` and `KAAM_ADMIN_PASSWORD` set and no accounts yet, the server creates that admin on startup. They are used only while the server has zero accounts or an old single-user database is waiting to be migrated; with accounts in place they are ignored (the server logs a note). Without them the server still starts and logs how to create an account, and the log-in page tells visitors that setup is required. `KAAM_PASSWORD` is a deprecated alias, see [Upgrading](#upgrading-from-the-single-user-version).
- **There is no email**, so nobody can reset their own password. "Forgot password?" tells the user to ask the server admin, who resets it with the CLI.
- **Roles.** The admin flag is stored, but only the CLI cares for now; there is no admin web UI.

### Managing accounts (CLI)

The CLI works on the same data directory as the server, also while the server is running:

```sh
# Docker Compose
docker compose exec kaam node server/dist/cli.js user add alice --admin --name "Alice"
docker compose exec kaam node server/dist/cli.js user list
docker compose exec kaam node server/dist/cli.js user reset-password alice
docker compose exec kaam node server/dist/cli.js user disable alice
docker compose exec kaam node server/dist/cli.js user enable alice
docker compose exec kaam node server/dist/cli.js user delete alice --yes
docker compose exec kaam node server/dist/cli.js sessions revoke alice

# Without Docker (from the repository root, with KAAM_DB set as in "Run without Docker")
node server/dist/cli.js user add alice --admin
```

| Command                                     | What it does                                                                                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user add <name> [--admin] [--name "..."]`  | Creates an account. `--admin` sets the admin flag; `--name` sets the display name.                                                                 |
| `user list`                                 | Username, role, active or disabled, number of live sessions, creation date, display name.                                                          |
| `user reset-password <name>`                | Sets a new password and signs the user out everywhere.                                                                                             |
| `user disable <name>`, `user enable <name>` | A disabled account cannot log in, and its sessions end.                                                                                            |
| `user delete <name> [--yes]`                | Deletes the account and its tasks (its database file). Without `--yes` it asks you to type the username, and refuses when input is not a terminal. |
| `sessions revoke <name>`                    | Signs the user out everywhere without changing the password.                                                                                       |

Passwords are never arguments (they would show up in the process list and shell history). The CLI asks on the terminal (hidden, twice), or reads one line from stdin when it is piped, for example `printf '%s\n' "$PASSWORD" | docker compose exec -T kaam node server/dist/cli.js user add alice`. Use `-T` with `docker compose exec` when piping.

### Lockout trade-off

Failed logins are limited per client address **and per username** (10 failures per 15 minutes each). The per-username limit stops one account being guessed at from many addresses, but it also means anyone can lock a known username out of logging in for 15 minutes by failing 10 times. That is accepted. Locked-out users wait it out; there is nothing to unlock. Limits are kept in memory and reset when the server restarts.

## Upgrading from the single-user version

Earlier versions had one shared password (`KAAM_PASSWORD`) and one database. On the first start of this version, if `KAAM_DB` is such a database with tasks in it:

1. The server needs the admin settings. Your old `KAAM_PASSWORD` still works: with only `KAAM_PASSWORD` set (and at least 12 characters), the admin account is named `admin` and that is its password; the server logs a deprecation warning. Preferably set `KAAM_ADMIN_USERNAME` and `KAAM_ADMIN_PASSWORD` instead. If the settings are missing or the password is too short, the server refuses to start and leaves the database untouched.
2. It writes a backup of the old database next to it, as `<KAAM_DB>.pre-accounts.bak` (`/data/kaam.db.pre-accounts.bak` in Docker).
3. All your tasks, lists and tags move into the admin account (its own database under `users/`), including the calendar feed token, so your calendar subscription keeps working.
4. `kaam.db` becomes the auth database. Old cookie sessions no longer exist, so everyone signs in again, now with a username and password.

On a browser that used the old version, changes that had not synced yet are kept: the first time the admin signs in on that browser (to the server that served the app) they are uploaded to the admin account, and then the old local copy is removed. Other accounts never see them.

Afterwards the admin settings and `KAAM_PASSWORD` are ignored. Changing `KAAM_PASSWORD` no longer signs anyone out or changes any password; use the CLI. Remove it from your `.env` when convenient. `KAAM_INSECURE_NO_AUTH` and `KAAM_ALLOWED_HOSTS` no longer exist (accounts are always required); setting them only logs a warning. Sample data is now off by default (`KAAM_SEED`). The server cannot undo the migration; to go back to the old version, stop the server, restore the `.pre-accounts.bak` file as `kaam.db` and delete the `users/` directory.

## Configuration

All settings are environment variables.

| Variable              | Default                                                                   | Meaning                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KAAM_ADMIN_USERNAME` | unset                                                                     | Username of the first admin. Used only while the server has no accounts, or to migrate an old database. Set it together with the password.                                                                                                                                         |
| `KAAM_ADMIN_PASSWORD` | unset                                                                     | Password of that admin (12 or more characters, not equal to the username). A bad or half-set pair stops startup when it is needed.                                                                                                                                                 |
| `KAAM_PASSWORD`       | unset                                                                     | Deprecated alias for `KAAM_ADMIN_PASSWORD`, with username `admin` unless `KAAM_ADMIN_USERNAME` is set. Logs a warning.                                                                                                                                                             |
| `KAAM_SIGNUPS`        | `closed`                                                                  | `open` lets anyone who can reach the server create an account. Any other value means closed.                                                                                                                                                                                       |
| `KAAM_CORS_ORIGINS`   | none                                                                      | Comma-separated web origins (for example `https://kaam.example.com`) or `*` that may use this server's API from another address. See [Server picker](#server-picker-and-several-servers).                                                                                          |
| `KAAM_PORT`           | `8787` (also reads `PORT`, but not in Docker: the image sets `KAAM_PORT`) | Port to listen on.                                                                                                                                                                                                                                                                 |
| `KAAM_HOST`           | `0.0.0.0`                                                                 | Address to bind. Use `127.0.0.1` to accept local connections only.                                                                                                                                                                                                                 |
| `KAAM_DB`             | `./data/kaam.db` (Docker: `/data/kaam.db`)                                | Path of the auth database. User databases go in a `users/` directory next to it. The directory is created if missing. A relative path is relative to the server's working directory, which is `server/` under `npm start -w @kaam/server`, so use an absolute path outside Docker. |
| `KAAM_SERVER_NAME`    | this machine's hostname                                                   | Name shown in the app, by `/api/health` and in the server picker.                                                                                                                                                                                                                  |
| `KAAM_SEED`           | off                                                                       | `1` gives every NEW account sample lists, tags and tasks. Existing accounts are not touched.                                                                                                                                                                                       |
| `KAAM_STATIC_DIR`     | `client/dist` next to the server                                          | Directory with the built client. The Docker image sets it to `/app/client/dist`.                                                                                                                                                                                                   |
| `KAAM_TRUST_PROXY`    | unset                                                                     | `1` trusts `X-Forwarded-For`, `-Proto` and `-Host`. Only behind a reverse proxy; see [Security](#security).                                                                                                                                                                        |

## Server picker and several servers

Sign up and Log in show a **Server** row above the form. It defaults to the server that served the app; **Change** lets you type any other Kaam server's address (`https://` is added when you leave it out). The app checks it first and shows its name and version, or an error: not a Kaam server, unreachable, incompatible version, or its origin is not allowed. Recent servers are remembered. A link such as `/login?server=https://kaam.example.com` preselects a server. Because a link should not quietly send your password elsewhere, the page asks first ("This link wants you to sign in on <host>, not <your server>") and you choose to use that host or stay on your own server.

Each account is identified by its server and user and has its own local database in the browser, so two accounts or two servers never share data. **One account is active per browser**: to use another account or server, log out and log in again. Being signed in to several at once is not supported.

To use an app served by server A with server B:

- Server B must list A's web origin in `KAAM_CORS_ORIGINS` (for example `KAAM_CORS_ORIGINS=https://a.example.com`: the exact scheme, host and port; `*` allows every origin). This is needed for logging in as well as for syncing: B refuses cross-site log-in and sign-up from origins that are not listed, and browsers block calls that lack CORS headers. The picker reports such a server as not allowing this app's origin.
- `/api/health` and `/api/auth/server-info` are open to every origin so the picker can recognise a server. Nothing else is.
- **Mixed content:** a page served over HTTPS cannot call a plain `http://` server; the browser blocks it and the picker says so. Give the other server HTTPS too. A page served over HTTP can reach both kinds.
- Tokens travel in an `Authorization` header, never in cookies, and CORS never allows credentials, so a foreign site cannot ride your session.

## Security

**Accounts are always required.** Passwords are hashed with scrypt (N=2^15, per-user salt) and compared in constant time. Logging in as an unknown user costs the same time as a wrong password, so timing does not reveal which usernames exist. (Sign-up necessarily says "username taken".)

**Sessions are bearer tokens.** Log-in returns a random 256-bit token. The server stores only its SHA-256. The app keeps the token in the browser's IndexedDB for that account and sends it as `Authorization: Bearer`. Unlike an HttpOnly cookie, script running on the page could read it, which is why the page's Content-Security-Policy is strict (see below). A session lasts 30 days from last use with "Keep me signed in", otherwise 24 hours from last use. Settings › Account lists your active sessions, with Revoke and "Sign out everywhere else". Changing your password ends your other sessions; so do `reset-password`, `disable` and `sessions revoke` for the user they name. Logging out revokes the token on the server first. If the server cannot be reached the app still logs out on that device, but the token stays valid on the server until it expires or you revoke it from another device.

**Rate limits** (in memory, reset on restart): log-in 10 failures per 15 minutes per client address and per username (see the [trade-off](#lockout-trade-off)); sign-up 5 attempts per hour per address; at most 4 password hashes run at once (each costs about 32 MiB) with a short queue, and beyond that the server answers `503` with `Retry-After`. Account requests are limited to 16 KB. Behind a proxy set `KAAM_TRUST_PROXY=1`, otherwise every client shares the proxy's address.

**Cross-site protections.** There are no cookies. `/api` requests with a body must be JSON (`415` otherwise), which stops cross-site HTML forms. A cross-site browser request to log in or sign up is refused (`403`) unless its origin is in `KAAM_CORS_ORIGINS`. CORS never allows credentials. Tools such as curl send no `Origin` and are not affected.

**Content-Security-Policy.** Responses carry a strict policy, plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. One part is deliberately loose: `connect-src` is `'self' https: http:`. The server picker lets you type any server, and the policy cannot know which, so the app may connect to any https or http origin. The cost: script injected into the page could send data to any server. The rest of the policy (no third-party scripts, no inline scripts except the hashed theme script, Markdown sanitised with DOMPurify) exists to keep injection out in the first place.

**Reverse proxy and HTTPS.** Put Kaam behind a proxy that terminates HTTPS if it is reachable beyond your own machine. Then set `KAAM_TRUST_PROXY=1` so the server honours `X-Forwarded-For` (so the rate limits see real client addresses), `-Proto` and `-Host`. Set it only when exactly one proxy hop sits in front and it is the sole way to reach the server: Kaam reads the rightmost entry of each forwarded header (the one that proxy appended), so with two proxies in a chain it would see the inner proxy, and with direct access a client can forge the headers. Plain HTTP sends passwords and tokens unencrypted, so use HTTPS through a proxy for anything beyond a network you trust. A minimal Caddy setup:

```
kaam.example.com {
	reverse_proxy localhost:8787
}
```

Caddy gets a certificate automatically and sets the forwarded headers. If the proxy runs on the same host, publish the port on loopback only (`127.0.0.1:8787:8787` in `docker-compose.yml`).

**Calendar feed token.** `/feeds/tasks.ics` sits outside the sign-in because calendar apps cannot send a bearer token. It is protected by a random per-user token instead (stored hashed on the server); anyone with the feed URL can read that user's task titles, dates and notes. Rotate the token in Settings (Calendar feed, Rotate token) if the URL leaks; old URLs stop working immediately and you must re-subscribe.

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

| Message                           | Meaning                                                                                                                                                                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synced · offline ready            | Everything is saved on the server and the app works offline.                                                                                                                                                                                       |
| Syncing…                          | A sync is in progress.                                                                                                                                                                                                                             |
| Offline · N changes saved locally | The server is unreachable. Changes are kept in the browser and sent when it is back.                                                                                                                                                               |
| Offline · no pending changes      | Same, with nothing waiting.                                                                                                                                                                                                                        |
| Sync issue                        | The server returned an error or could not be used (for example `403`). The dialog shows the server's message; sync keeps retrying. Operations the server rejects do not change this state; they appear as a separate "N issues" button next to it. |
| Signed out · changes kept locally | The session expired or was revoked. Log in again as the same account (its server and username are pre-filled); queued changes are kept and then sync. Logging in as a different account does not send them.                                        |

What needs the network: logging in and signing up, the calendar feed URL (it updates when a device syncs), and Settings actions such as rotating the feed token. Everything else works offline.

## Calendar feed

Every account has its own feed, and the token in the URL identifies the account. Settings shows the feed URL: `https://your-host/feeds/tasks.ics?token=...`. Add `&tags=home,work` to limit it to tasks with those tags, and `&mode=all` to require all of them (the default is any). It returns tasks with a due date as iCalendar items (completed ones included). Subscribe to it from any calendar app. Calendar apps poll on their own schedule, so changes can take a while to show up.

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

## Data layout, backup and restore

```
data/kaam.db            auth database: accounts, sessions, feed tokens
data/kaam.db-wal, -shm  SQLite write-ahead files (present while running)
data/users/<id>.db      one database per account: that user's tasks, lists and tags
```

Each account's data is a separate SQLite file, so one user's data cannot be reached through another's, and deleting an account deletes its file. The files are in WAL mode, so do not copy them while the server runs. Use SQLite's online backup through the bundled driver, which gives consistent copies. This command backs up `kaam.db` and every `users/*.db` into a directory, given as its argument:

```sh
# Docker Compose
docker compose exec kaam node -e "
const D = require('better-sqlite3'), fs = require('fs'), path = require('path');
const src = path.dirname(process.env.KAAM_DB), out = process.argv[1];
const files = [process.env.KAAM_DB];
const users = path.join(src, 'users');
if (fs.existsSync(users)) for (const f of fs.readdirSync(users)) if (f.endsWith('.db')) files.push(path.join(users, f));
fs.mkdirSync(path.join(out, 'users'), { recursive: true });
(async () => {
  for (const f of files) {
    const db = new D(f, { readonly: true });
    await db.backup(path.join(out, path.relative(src, f)));
    db.close();
    console.log('backed up', path.relative(src, f));
  }
})().catch((e) => { console.error(e); process.exit(1); });
" /data/backup
docker compose cp kaam:/data/backup ./kaam-backup
docker compose exec kaam rm -rf /data/backup
```

Without Docker, run the same `node -e "..."` from the repository root with `KAAM_DB` set as in "Run without Docker", and a destination such as `./kaam-backup` instead of `/data/backup`. Use a new directory each time (for example one named with the date); an existing backup of the same name is overwritten file by file. The files are copied one after another, so a change made during the backup may land in one file and not in another; run it at a quiet moment if that matters. If you upgraded from the single-user version, also keep `<KAAM_DB>.pre-accounts.bak`. Copying the whole data directory with the server stopped works too.

Restore:

1. Stop Kaam (`docker compose stop kaam`).
2. Replace the data: delete `kaam.db`, its `-wal` and `-shm` files and the whole `users/` directory, then put the backed-up `kaam.db` and `users/` in place. With Docker, do this in a throwaway container that mounts the `kaam-data` volume, for example `docker run --rm -v kaam-data:/data -v "$PWD/kaam-backup":/b alpine sh -c 'rm -rf /data/kaam.db* /data/users && cp -r /b/. /data/ && chown -R 1000:1000 /data'`. The volume's name is prefixed with the Compose project name (see `docker volume ls`), and the files must be owned by the `node` user (uid 1000).
3. Start Kaam.

A restore rolls back **everything together**: accounts (password changes, and accounts created or deleted since the backup), sessions (a token revoked since then works again, and sign-outs are undone), feed tokens (rotate one you rotated because it leaked) and every user's tasks. Restore `kaam.db` and `users/` from the same backup; files from different times can leave an account without its tasks or tasks without an account.

How clients notice a changed server: every pull returns the user database's `instanceId` and the current sequence number. A device resets its local copy from the server when the `instanceId` differs (the database was recreated from scratch, so it has a new id) or when its cursor is ahead of the server's sequence (an older backup was restored). A backup keeps the `instanceId` of the database it came from, so a restore is detected only through the cursor check. The reset keeps the device's pending changes and re-sends them, but rows the device had already synced that the new database lacks disappear from that device.

Caveats are listed below; the important one is that restoring a backup of the same database is only detected when it is older than what a device has already synced.

## Known limitations

- **One active account per browser.** You cannot be signed in to several accounts or servers at once; log out and in to switch. Each account keeps separate local data, and logging out deletes that account's local copy (after syncing it, or after asking you to confirm that unsynced changes will be lost).
- **No email and no admin web UI.** Password resets and account management (beyond your own in Settings › Account) are done by an admin with the CLI. A user can change their own password and display name, manage their sessions and delete their own account.
- **Per-username lockout** lets anyone lock a known username out for 15 minutes (see [Lockout trade-off](#lockout-trade-off)). Rate limits are in memory and reset on restart.
- **Logging out offline** cannot revoke the token on the server; it stays valid there until it expires or you revoke it from another session.
- **Using another server from an HTTPS app needs HTTPS** on that server, and that server must list the app's origin in `KAAM_CORS_ORIGINS`.
- **Operations older than 30 days are forgotten by the server.** The server keeps the ids of applied operations for 30 days to ignore retries, then prunes them. A device that stayed offline for more than 30 days, or lost the reply to a push, may send operations the server has already applied. They are merged field by field with the same last-write-wins rule, so an old operation never overwrites a newer value; the cost is only a little redundant work. Separately, a session ends after 24 hours (30 days with "Keep me signed in") without use, so a device offline longer must log in again before its queued changes sync (they are kept).
- **Repeating task completed on two devices, plus an edit in between.** If you complete a repeating task on two devices while offline, and edit the generated next task on one of them before syncing, the other device's creation of that next task can overwrite the edit. There is still exactly one next task. Creates are last-writer-wins.
- **Restoring an older backup into the same database cannot always be detected.** Clients compare their cursor with the server's sequence number. If other devices have kept writing so that a client's cursor is not ahead of the restored database's sequence, and the instance is the same, that client keeps rows the backup does not have, and they are never removed from it. Replacing a database with a brand-new one (new `instanceId`) is detected. To be safe after restoring a backup, clear site data (or reinstall the PWA) on each device after its changes have synced.
- **A single server process.** Do not run several Kaam processes on one data directory, and keep it on a local disk (WAL does not work on network file systems).
- **Reminders are stored, not delivered.** The reminder field is saved and synced, but Kaam sends no notifications.
- **The calendar feed is read-only** and only lists tasks that have a due date.
- **Browser storage can be cleared** by the browser or the user. Unsynced changes are lost with it. Sync regularly and use the installed app.
- **Clock skew.** The server rejects operations whose timestamp is more than a day ahead of its own clock; they show up in Sync issues.

## Development

```sh
npm ci
npm run dev        # server (127.0.0.1:8787, account dev / dev-password-123) and Vite client (http://localhost:5173) together
npm test           # Vitest: shared, server and client
npm run test:tz    # shared and server tests under four time zones
npm run e2e        # Playwright; builds first (browsers must be installed: npx playwright install)
npm run lint
npm run typecheck
npm run format:check
```

`npm run dev` loads `server/.env.development`, which binds to `127.0.0.1`, creates the admin `dev` (password `dev-password-123`), opens sign-ups and seeds sample data, so development never exposes that server to your network. The Vite dev server proxies `/api` and `/feeds` to port 8787.

Layout (npm workspaces):

```
shared/   types, hybrid logical clock, operations and merge rules, filters, quick-add parser,
          dates, repeat rules, ICS builder (TypeScript source, bundled into the server)
server/   Hono app, better-sqlite3 stores (auth database plus one per user), sync, accounts, CLI, static serving, seed data
client/   React app, IndexedDB data layer and sync engine (src/data), service worker (src/sw)
e2e/      Playwright tests, including the offline scenarios
```

## Tech stack

TypeScript everywhere. Client: React 19, React Router, Vite, Workbox (via vite-plugin-pwa), `idb`, `marked` and DOMPurify, fonts self-hosted through Fontsource. Server: Node 22, Hono, better-sqlite3, zod. Tests: Vitest, Testing Library, Playwright, axe-core.
