# Tachiyomi Web

A manga reader for the browser, based on TachiyomiSY. It has a library, updates, history, a reader, downloads, backups (compatible with Mihon / TachiyomiSY `.tachibk`) and Tachiyomi extensions.

## Running it on your server

You need **Node.js 20+** and, for extensions, a **Java 21 JDK** and **Gradle 9**. (On this machine both are unpacked in `.tools/`, and the scripts find them there.)

```sh
npm install
npm run build          # the website
npm run build:runner   # the extension runner (Java)
WEB_PASSWORD=choose-a-password npm start
```

Then open `http://<server>:8080` on any device.

### Settings (environment variables)

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `8080` | Port of the website |
| `WEB_PASSWORD` | none | On first start, makes an admin account (`WEB_ADMIN`, default `admin`) with this password. After that, accounts live in `USERS_FILE`. |
| `USERS_FILE` | `./data/users.json` | The accounts (see **Accounts** below) |
| `RUNNER_DATA` | `./data/runner` | Where installed extensions, their settings and cookies are kept |
| `RUNNER_PORT` | `4590` | Local port of the extension runner (only reachable from the server itself) |
| `RUNNER_MEMORY` | `512m` | Memory limit of the runner |
| `RUNNER_JAVA` | auto | Path to `java` if it isn't found automatically |
| `RUNNER_ENABLED` | `1` | Set to `0` to turn extensions off |
| `FLARESOLVERR_URL` | none | A [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) endpoint (e.g. `http://127.0.0.1:8191/v1`) for sites behind Cloudflare's browser check |

## Extensions

Browse → Extensions lists every extension from the added repos (Keiyoushi and Cursed Manga by default). Pressing **Install** makes the
server download the extension's `.jar` build, check that it's signed with the repo's key, and load it into the **extension runner**:
a small Java program in `runner/` that runs real Tachiyomi/Mihon extensions with stand-ins for the Android parts they use.
Installed extensions are shared by every device that uses the server.

Limits compared to the Android app:

- No WebView: extensions that need one to log in or to solve a check can't do that part.
- Cloudflare's browser check needs FlareSolverr (see above).

## Accounts

Each person signs in with a name and password and gets their own library, history and reading progress.
Extensions are shared; only admins can install or remove them. **Add an account before opening the server to the internet**:
without accounts the site is open to anyone who can reach it.

In the app, **More → Settings → Account** lets everyone change their profile picture (animated GIF, WebP and PNG pictures up to 10 MB stay animated), display name, sign-in name and
password. Admins also see every account there and can add accounts, set a new password, rename, make or remove admins,
and remove accounts. Only admins can add accounts; there is no sign-up page. The same can be done from a terminal:

```sh
node server/users.mjs add alex            # asks for a password; the first account is an admin
node server/users.mjs add sam --admin
node server/users.mjs passwd alex         # also signs alex's devices out
node server/users.mjs rename admin alex
node server/users.mjs admin sam off
node server/users.mjs remove sam          # their synced library stays on disk until you delete it
node server/users.mjs list
```

With Docker: `docker exec -it tachiyomi-web node server/users.mjs add alex`.

A sign-in lasts a year and renews itself while the device keeps using the site. Signing in to a different account
on a device removes the previous account's library, history and downloads from that device first.

## Sync

Every device signed in to the same account shares its library, categories, reading progress (read, bookmarks, last page),
history, saved searches and feed. Changes are sent within a few seconds and picked up every minute and whenever the app
comes back to the foreground. If two devices change the same thing, the newer change wins, field by field.
Settings and downloaded chapters stay on each device. Turn it off in Settings → Data → Sync with this server.
The server keeps it in `SYNC_DATA` (default `./data/sync`).
The Android app syncs the same library through `/api/sync/` (the SyncYomi protocol TachiyomiSY speaks), signed in with an app token.

## Deploying with Docker

`node deploy/deploy.mjs` builds everything, copies it to the server over SSH (host alias `k1mochi`, or `DEPLOY_HOST`) and
runs it with `docker compose` in `~/tachiyomi-web`: container `tachiyomi-web`, port 8097, data in `~/tachiyomi-web/data`,
on the `edge` network so the Cloudflare tunnel can reach it as `http://tachiyomi-web:8080`. On the first deploy it makes a random
password in `~/tachiyomi-web/.env` (`WEB_PASSWORD=…`), which becomes the `admin` account. `--no-build` reuses the last build.

## Apps

### Android

A real Android app: [TachiyomiSY](https://github.com/jobobby04/TachiyomiSY) (in `apps/native`) with your server as its sync.
It runs extensions on the phone, reads offline and downloads like SY does. Sign in under
Sign in during the app's **welcome setup**, or later at the top of the **More** tab (address, name, password): your library,
categories, read chapters and history then sync both ways with the website, on app start, on resume and after reading a chapter.
The website's **Account** page lists the phones signed in, with **Sign out all phones**; changing your password signs them out too.

Build: `node apps/android/setup-sdk.mjs` once (Android SDK, asks you to accept Google's licence), then
`node apps/native/build.mjs` → `apps/native/out/TachiyomiWeb.apk` (Android 8.0+). Keep `apps/android/signing/`:
updates must be signed with the same key. It installs over the earlier WebView app (`apps/android`), which is no longer released.

### Windows

A window onto your server (its address is asked on first start), with its own sign-in and storage:
`apps/windows/build.ps1` → `apps/windows/out/TachiyomiWeb-Windows.zip`. Unzip anywhere and run `TachiyomiWeb.exe`.
Uses the WebView2 runtime built into Windows 10/11. Change the server from the window menu (Alt+Space or right-click the title bar). F11 is full screen.

## Development

```sh
npm run dev   # http://localhost:5173, starts the extension runner too if it's built
```

## Licences

The Android app is [TachiyomiSY](https://github.com/jobobby04/TachiyomiSY) 1.13.2 by jobobby04 and contributors, based on
[Mihon](https://github.com/mihonapp/mihon) and Tachiyomi (Apache 2.0, see `apps/native/LICENSE`), changed to sync with Tachiyomi Web,
with Firebase removed and its own name, icon and updates.

The extension runner includes code from [Mihon](https://github.com/mihonapp/mihon) (`eu.kanade.tachiyomi`, Apache 2.0) and from
[Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)'s AndroidCompat (MPL 2.0, see `runner/LICENSE-MPL-2.0.txt`).
