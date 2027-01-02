# Setting it up and running it

The short version is in the [README](../README.md#quick-start). On this page: [Running it on your server](#running-it-on-your-server) ·
[Extensions](#extensions) ·
[Tracking (AniList and MyAnimeList)](#tracking-anilist-and-myanimelist) ·
[Accounts](#accounts) ·
[Sync](#sync) ·
[Deploying with Docker](#deploying-with-docker) ·
[Apps](#apps) ·
[Releases](#releases) ·
[Development](#development).

## Running it on your server

### On Windows

`TachiyomiWeb-Server-Setup-v….exe` installs the server for you, without Docker, a terminal or administrator rights:

<p align="center">
  <img src="../site/images/windows-server.jpg" width="560" alt="TachiyomiWeb Server: the server running, with the address to open on phones">
  <img src="../site/images/windows-setup.jpg" width="260" alt="The setup">
</p>

- It installs into `%LOCALAPPDATA%\Programs\TachiyomiWeb Server` (you can pick another folder), with its own Node.js
  and Java runtime, and adds **TachiyomiWeb Server** to the Start menu (and the desktop, if you like).
- On first start, **TachiyomiWeb Server** asks for your admin account and the port (8080), then starts the server.
- Its window shows whether the server runs, how many extensions are installed, and the addresses to open on phones and
  other PCs on the same Wi-Fi (`http://<this PC>:<port>`), with copy and open buttons. **Open in browser** opens the site.
- **Allow through firewall** adds a Windows Firewall rule for the server so other devices can reach it (Windows asks
  for administrator permission for that one step).
- **Accounts** adds people, sets new passwords, makes admins and removes accounts. **Log** shows what the server says.
- **Settings**: port, start the server when the app opens, keep running in the tray when the window is closed,
  start with Windows (in the tray, with the server running), keep the PC awake while serving, the runner's memory,
  nightly backups and how many to keep, and extra settings as `NAME=value` lines (the variables in the table below).
- Closing the window keeps the server running in the tray (right-click the icon to open, stop or quit).

Your accounts, libraries, extensions and backups live in `%LOCALAPPDATA%\TachiyomiWeb Server\data`. Installing a new
version over the old one keeps them, and so does uninstalling (Settings → Apps), unless you tick **Delete my data** there.
Run the setup file with `--quiet` to install without a window (`--dir <folder>`, `--no-desktop`, `--launch`), and
`uninstall.exe --quiet [--delete-data]` to remove it the same way.

### Anywhere else

Without Docker, you need **Node.js 22.13+** and, for extensions, a **Java 21 JDK** and **Gradle 9**.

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
| `SYNC_DATA` | `./data/sync` | Everyone's synced library |
| `BACKUPS` | `1` | Nightly backups of accounts, profile pictures, libraries and extensions; `0` turns them off |
| `BACKUP_DIR` | `./data/backups` | Where they go: one gzipped folder per day |
| `BACKUP_COPY_DIR` | none | A second place each backup is copied to: best on another disk, so one failing disk doesn't take both |
| `BACKUP_KEEP` | `7` | How many days of backups to keep |
| `BACKUP_HOUR` | `4` | The hour (server time) they're made |
| `BOOKS_DIR` | `./data/books` | Where the books (EPUB, PDF) people add on the website are kept. In Docker, mount the folder or disk into the container first. When you change it, move the files along. The nightly backups leave them out |
| `LOCAL_VIDEOS` | `./data/videos` | The folder with your own videos, for the source **Local** ([below](#your-own-videos)). In Docker, mount the folder or disk into the container first. The nightly backups leave it out |
| `LOCAL_CACHE`, `LOCAL_CACHE_GB` | `./data/video-cache`, `10` | Where videos converted for browsers are kept, and how many GB they may take; the ones not watched longest go first |
| `LOCAL_VAAPI` | none | The graphics chip to convert videos with, like `/dev/dri/renderD128` |
| `BOOK_MAX_MB` | `95` | The largest book the server takes. Cloudflare lets no more than 100 MB through |
| `COVER_CACHE` | `./data/cover-cache` | The server's copy of covers, shrunk to card size (400 px wide), so each is fetched from its site once |
| `COVER_CACHE_MB` | `1024` | How much that may hold; the least recently used covers go first |
| `COVER_CACHE_DAYS` | `30` | A cover older than this is fetched again |
| `SERVER_UPDATES` | `1` | The server checks every account's library for new chapters (interval and months are set per account in Settings → Library); `0` turns it off |
| `PUSH_CONTACT` | the repo's address | Contact (`mailto:` or `https:`) sent to browser push services with new chapter notifications |
| `UPDATE_CHECK` | `1` | Checks GitHub once a day for a new release of Tachiyomi Web and tells admins; `0` turns it off |
| `SYNC_DEBUG` | `0` | `1` logs every sync of the Android app (whole or only the changes, and its size) |
| `EXT_AUTO_UPDATE` | `1` | The server updates extensions by itself when their repo has a newer build (how often is set on the admin page); `0` turns it off |
| `SEQUEL_CHECKS` | `1` | Looks up on AniList what follows the series people finished (titles only are sent); `0` turns it off |
| `SOURCE_CHECKS` | `1` | Once a day the server opens a chapter or episode from each source people have series from, and tells the admins when one stops working; `0` turns it off |
| `APP_DOWNLOAD_URL` | the latest GitHub release | Where invite links send people for the Android app |
| `DESKTOP_DOWNLOAD_URL` | the latest GitHub release | Where invite links send people for the Windows app (the viewer) |
| `FLARESOLVERR_URL` | none | A [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) endpoint (e.g. `http://127.0.0.1:8191/v1`) for sites behind Cloudflare's browser check |

## Extensions

Tachiyomi Web comes with no extension repos and no extensions: add a repo's index URL (`index.pb` or `index.min.json`) under
Browse → Extensions → Extension repos, and its extensions are listed there. Pressing **Install** makes the
server download the extension's `.jar` build, check that it's signed with the repo's key, and load it into the **extension runner**:
a small Java program in `runner/` that runs real Tachiyomi/Mihon extensions with stand-ins for the Android parts they use.
Installed extensions are shared by every device that uses the server.

Light novels use **LNReader's plugins**: add the address of a plugin list (`plugins.min.json`) under
Browse → Novels → Extensions → Novel extension repos, and install plugins from it. They need no Java. Each runs in a
process apart from the server that can't read files or start programs, but they aren't signed, so add only lists you trust.
Sites that check for bots may refuse them.

Aniyomi anime extensions have their own place: add an Aniyomi repo's `index.min.json` under
Browse → Anime → Extensions → Anime extension repos, and its extensions are listed there, apart from the manga ones.
Their repos publish only Android `.apk` files, so the server turns the APK into a `.jar` when it installs
one (after checking its signature). Videos play through your server.
The Android app installs the same anime extensions on the phone itself (switch to Anime, then Browse → Extensions;
anime extension stores are listed there too) and plays videos with its own player; its anime library syncs with the website through your account.

**Updates by themselves**: every 12 hours (3 hours to 2 days, on the admin page) the server reads the repos the
installed extensions came from and installs any newer build, with the same signature check. Admins get a notification,
and More → Admin lists what was updated and anything that couldn't be.

**Source health** (Browse → Migrate → Source health) opens each source's first page through your server and shows which
ones work, how fast, and, for any that fail, the error and what it usually means (a site turning the server away, a site
that changed, a site that's down). Results are kept for 15 minutes, so coming back to the page doesn't check everything
again; a source whose extension was updated is checked again by itself, and **Check again** redoes them all.

**When a source breaks**: a site can change so that its first page still loads while every chapter comes back empty. So
once a day the server opens a chapter (or an episode's servers) from each source someone has in their library, and after
two failed checks an hour apart the admins get a notification, and another when it works again. More → Admin → Source
checks shows the results, checks now, or turns it off.

### Your own videos

On the website, an admin adds videos under More → Admin → **Videos on the server** (or **Add videos** in Local): an episode goes in the show you name, and
without a name it is a film. An upload that breaks off goes on when you choose the same file again. Or put files in the folder
`data/videos` (or `LOCAL_VIDEOS`) yourself. An anime source called **Local** is then there, under Browse → Anime. The app finds it
the next time it connects. The nightly backups leave the videos out.

```
videos/My film.mp4                     a film
videos/My film.jpg                     its cover
videos/My show/My show - 01.mkv        a show with its episodes; folders in it (Season 1) are fine
videos/My show/My show - 01.en.srt     subtitles, named as the video
videos/My show/cover.jpg               its cover
```

What a browser can play is sent as it is. The rest is converted while you watch, when the server has **ffmpeg** (the Docker image
does; otherwise install it, or set `FFMPEG` to the program): MKV files, HEVC video, AC3 and DTS sound, files with several
languages, and the text subtitles inside. H.264 video is only put in another wrapper, which is quick. HEVC has to be made anew
for browsers that don't know it, which a small processor can't do as fast as you watch: with an Intel graphics chip, give the
container `/dev/dri/renderD128` and set `LOCAL_VAAPI=/dev/dri/renderD128`. Converted videos are kept for the next time, up to
`LOCAL_CACHE_GB`. The app gets the files as they are, as phones play most of them.

Everyone with an account can watch what's in the folder, so put in only what you may share with them, or hide
**Local** from a group (More → Admin → Groups).

## Tracking (AniList and MyAnimeList)

AniList and MyAnimeList only let registered programs sign people in, and a site you host yourself has its own address,
so an admin registers it once (free, a couple of minutes):

1. On the website, open More → Settings → Tracking and press the settings button next to AniList or MyAnimeList. It links
   to that site's developer page and shows the **redirect address** to enter there: `https://your-address/more/settings/tracking`.
2. Create a client there with that redirect address (for MyAnimeList, choose the app type **other**), and paste its
   **client ID** back. No client secret is needed.

After that everyone on the server signs in with their own AniList or MyAnimeList account on the same page, then opens a
series and presses **Tracking** to link it. Reading on the website or in the app moves the progress up (never down by
itself) and marks a series completed at its last chapter. The Android app also has its own tracking, with more services.

**Import your list** on the same page fills a new library: it looks up what's on your AniList or MyAnimeList on a source
you choose, shows what it found (exact names only), and adds what you tick, marked read or watched up to where your list
says and linked. Your list there isn't changed.

Limits compared to the Android app:

- No WebView: extensions that need one to log in or to solve a check can't do that part.
- Cloudflare's browser check needs FlareSolverr (see above).

## Accounts

Each person signs in with a name and password and gets their own library, history and reading progress.
Extensions are shared; only admins can install or remove them. Everyone else can **request** one: **Request** in
Browse → Extensions on the website, or **Ask for it on the website** in the menu of an extension's page in the app, with an
optional note. Admins get a notification and see what was asked for at the top of Browse → Extensions (or under the
extensions button in the app's Social), install or dismiss it, and the people who asked hear when it's installed.
**Add an account before opening the server to the internet**:
without accounts the site is open to anyone who can reach it.

In the app, **More → Settings → Account** lets everyone change their profile picture (animated GIF, WebP and PNG pictures up to 10 MB stay animated), display name, sign-in name and
password. Admins also see every account there and can add accounts, set a new password, rename, make or remove admins,
and remove accounts. Only admins can add accounts; there is no open sign-up page. Instead of typing someone's password
for them, an admin can make an **invite link** (More → Admin → Invite links, or **Invite someone** in Account): it makes
1 to 25 accounts and works for 1 to 30 days, and the admin can take it back. Whoever opens it picks their own name and
password and is signed in; the page also shows the server's address and a link to the Android app, to sign in there
too. Accounts made this way aren't admins. The same can be done from a terminal:

```sh
node server/users.mjs add alex            # asks for a password; the first account is an admin
node server/users.mjs add sam --admin
node server/users.mjs passwd alex         # also signs alex's devices out
node server/users.mjs rename admin alex
node server/users.mjs admin sam off
node server/users.mjs remove sam          # their synced library stays on disk (as sam.removed-…) until you delete it
node server/users.mjs list
```

With Docker: `docker exec -it tachiyomi-web node server/users.mjs add alex`.

A sign-in lasts a year and renews itself while the device keeps using the site. Signing in to a different account
on a device removes the previous account's library, history and downloads from that device first.

## Sync

Every device signed in to the same account shares its library, categories, reading progress (read, bookmarks, last page),
history, saved searches (with their filters) and feed. Changes are sent within a few seconds, and open tabs hear about
changes from other devices at once (`/sync/events`). If two devices change the same thing, the newer change wins, field by field.
Settings and downloaded chapters stay on each device. Turn it off in Settings → Data → Sync with this server.
The server keeps it in `SYNC_DATA` (default `./data/sync`).
The Android app syncs the same library through `/api/sync/` (the SyncYomi protocol the app speaks), signed in with an app token.
After its first sync it sends and receives only what changed, so a sync with nothing new is one small request.
While the app is open it keeps a live connection to the server (`/api/sync/events`): changes on the website reach it within
seconds, and its own changes are sent a few seconds after the last one. In the background it doesn't sync (Android would
need a permanent notification for that) and catches up as soon as it's opened.

The app's sync is quiet: syncs that run by themselves show nothing, one you start shows a silent progress line, and a
problem is on the More tab (with one silent notification when it needs you).

To restore a nightly backup, stop the server, unzip (gunzip) the files of one day's folder in `data/backups/` back into
`data/`, and start it again. With `BACKUP_COPY_DIR` set, the same folders are in the second place too (in Docker, mount
that disk into the container first).

## Deploying with Docker

`node deploy/deploy.mjs` builds everything, copies it to the server over SSH (host alias `k1mochi`, or `DEPLOY_HOST`) and
runs it with `docker compose` in `~/tachiyomi-web`: container `tachiyomi-web`, port 8097, data in `~/tachiyomi-web/data`,
on the `edge` network so the Cloudflare tunnel can reach it as `http://tachiyomi-web:8080`. On the first deploy it makes a random
password in `~/tachiyomi-web/.env` (`WEB_PASSWORD=…`), which becomes the `admin` account. `--no-build` reuses the last build.

## Apps

### Android

A real Android app: Tachiyomi (in `apps/native`) with your server as its sync.
It runs extensions on the phone, reads offline and downloads like Tachiyomi does. Sign in during the app's **welcome setup**, or later at the top of the **More** tab (address, name, password): your library,
categories, read chapters and history then sync both ways with the website, on app start, on resume and after reading a chapter.
The website's **Account** page lists the phones signed in, with **Sign out all phones**; changing your password signs them out too.

Build: `node apps/android/setup-sdk.mjs` once (Android SDK, asks you to accept Google's licence), then
`node apps/native/build.mjs` → `apps/native/out/TachiyomiWeb.apk` (Android 8.0+). Keep `apps/android/signing/`:
updates must be signed with the same key. It installs over the earlier WebView app (`apps/android`), which is no longer released.

### Windows

**TachiyomiWeb** (`TachiyomiWeb-Desktop-Windows-v….zip`): a window onto your server, with its own sign-in and storage.
Unzip it anywhere and run `TachiyomiWeb.exe`; it asks for your server's address on first start. Uses the WebView2
runtime built into Windows 10/11. Change the server from the window menu (Alt+Space or right-click the title bar) or with
Ctrl+Shift+S, F11 is full screen, and when the server can't be reached it says so, with **Try again** and **Change server**.
Turn on notifications in Social (or Settings → Library) and new chapters, recommendations, messages and comment replies
show up as Windows notifications while the app runs and isn't in front; clicking one brings the app up on that page.

### Building the Windows programs

The desktop programs are written in Rust, in `apps/desktop/`: the desktop app (`reader`), the server manager
(`server-manager`), the setup and uninstaller (`setup`, started by the small `bootstrap` that carries the files), and
`stamp`, which puts the icon into them. With Node.js, [Rust](https://rustup.rs), a Java 21 JDK and Gradle 9:

```powershell
node scripts/build-desktop.mjs
```

builds the website, the extension runner and the programs, downloads Node.js and the Java runtime (pinned versions,
checked against their SHA-256), and writes `TachiyomiWeb-Server-Setup-v<version>.exe` and
`TachiyomiWeb-Desktop-Windows-v<version>.zip` to `apps/desktop/out/`. `--no-site` reuses the website and runner already
built. Tagged releases build them on GitHub (`.github/workflows/windows.yml`), which can also be run by hand.

## Releases

Pushing a version tag (`v1.2.3`) makes GitHub build and publish the release: see [RELEASING.md](../RELEASING.md).

## Development

```sh
npm run dev   # http://localhost:5173, starts the extension runner too if it's built
```
