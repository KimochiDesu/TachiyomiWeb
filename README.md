<p align="center">
  <img src="site/images/icon.svg" width="96" alt="">
</p>

<h1 align="center">Tachiyomi Web</h1>

<p align="center">
  A free, self-hosted manga reader: a web version of Tachiyomi that runs Tachiyomi and Mihon extensions on your own
  server. Read in any browser, or in the Android app, with one library everywhere.
  <br>
  <a href="https://github.com/KimochiDesu/TachiyomiWeb/releases/latest"><b>Download</b></a> ·
  <a href="https://kimochidesu.github.io/TachiyomiWeb/">Website</a> ·
  <a href="#running-it-on-your-server">Set up a server</a>
</p>

<p align="center">
  <img src="site/images/desktop-library.jpg" width="820" alt="The library in a desktop browser">
</p>

<p align="center">
  <img src="site/images/app-library.jpg" width="200" alt="The Android app's library">
  <img src="site/images/app-details.jpg" width="200" alt="An entry in the Android app">
  <img src="site/images/mobile-library.jpg" width="200" alt="The website on a phone">
  <img src="site/images/mobile-details.jpg" width="200" alt="An entry on the website on a phone">
</p>

## What it is

Tachiyomi Web is a manga reader you host yourself, for when you want Tachiyomi (or Mihon) on more than your phone: in a
browser on any computer, on a tablet, or for your family, each with their own library.

- **A website** in the style of Tachiyomi: library, updates, history, a paged and webtoon reader (with zoom and keyboard
  shortcuts, and it skips other scanlators' versions of the chapter you just read), downloads, categories, saved
  searches, a feed, and **See recommendations** (from AniList, MangaUpdates and MyAnimeList, as in the app). It installs as an app from the browser too.
- **Reader tools** on the website: crop the empty borders of pages, auto-scroll (or auto page turn) at your own speed,
  and tap **This page** to bookmark it, save or share the picture, or send it straight to a Social chat. Bookmarked
  pages are kept together under More → Page bookmarks, on all your devices. **All pages** shows the whole chapter as small
  pictures to jump by, and **Warm light** (Custom filter) is easier on the eyes at night. On the website the time and
  your battery can stay in the corner, **Data saver** sends smaller pages (always, or only on mobile data), and you can
  choose **your own shortcuts** for the reader and the player (all in Settings → Reader). A **list of the chapters** opens
  while you read, the page number can say how much **time is left** in the chapter, double pages can be moved by one, and
  after the last chapter it says when the next one probably comes. Pages that failed load again by themselves when your
  connection is back, and at the end of a chapter **Talk about this chapter** opens its comments, covered for whoever
  hasn't read that far.
- **Go on here** on the website: what you had open on another device a little while ago is offered in your library, at the
  page you were on.
- **Your bar** (Settings → Appearance, on the website): choose which pages the bar has and in which order, and which one the
  site opens with.
- **Your library** on the website: filter by **tags** (only these, or none of these), jump to a letter **A to Z**, take back
  a removal with **Undo**, and keep what you want next in **Up next**, in your own order (More → Up next).
  Hold Shift and click to select a whole range, show **Updates** with one row per series, and pick from what you **searched
  before** in the search of all sources.
- **Ready for a trip** (More, on the website and in the app): say how long you're away and it downloads enough chapters for that. **What
  takes the space** (Settings → Downloads) lists downloaded chapters by series, to delete what you've read.
- **The next chapters on this device** (Settings → Downloads, on the website): while you read, the next 1 to 10 chapters are
  downloaded ahead. **Download only on Wi-Fi** makes downloads wait on mobile data (in Chrome on Android, the browser that
  says which connection it uses).
- **NSFW filter** (on the website and in the app): tag a category as NSFW under Categories, and its series are gone from
  your library, history, updates, Today, statistics, widgets and notifications. To see them, hold the
  logo at the top of More: then only those show, with their own history, until you hold it again or close the tab or the
  app. Nothing in the menus gives it away. Tags are your own; admins can also tag a whole
  extension for everyone (Browse → Extensions, on the website).
- **Open on your phone** (⋮ on a series, on the website): the app goes to that series the next time you open it, once, or
  right away if it's open. When it's closed you get a notification to tap. A phone's browser with the site open works too.
- **What's new** (More, on the website): the news as a list, with a short tour if you want one. It never opens by itself.
- **Quick search** (Ctrl+K on the website; More → Search everything on both): your library, pages, settings and people from one
  box, or your sources for what you typed.
- **Your own color**: make a whole theme from any color, and series pages take the color of their cover (Settings →
  Appearance, on the website).
- **TV mode** for the sofa: everything bigger, moved around with a remote, the arrow keys or a gamepad (Settings →
  Appearance, on the website).
- **Find by mood** (Browse, on the website): pick up to five things, such as calm and healing, time travel or found
  family, and get the series that have all of them. Tap an author's or a studio's name for everything else they made.
- **Charts** (Browse, on the website): what's trending, coming soon, highest rated and best known, also of any year back to
  1960, **hidden gems** few people know, and what's **short and finished**, for manga and anime. **Made for you** picks
  from what people recommend for the series you open most, and says which of them led to it.
- **On a series' page**: **Reviews** from AniList (also in the app), with the spoilers their writers marked kept covered, and
  for anime **If you liked this**, what people who liked it recommend.
- **Blind date** (Browse, on the website): a story without its name and cover; say yes to find out what it is. **Compare two
  series** (More) puts two of them side by side.
- **Today** (More, on the website and in the app): where you stopped, what's new since yesterday and what comes out today,
  on one page; on the website also whose birthday it is.
- **What can I finish?** (More, on the website): say how much time you have and see the series that fit, at your own
  reading speed. **Left behind** next to it lists what you began and stopped opening, and **Pick for me** chooses for you.
- **Authors you follow** (More, on the website and in the app): follow an author, and hear when AniList lists something new of theirs
  (tap an author's name on a series' page, or **More by the author** in the app, then Follow).
- **Journal** and **Library check-up** (More, on the website): what you began and finished, month by month; and which of
  your manga miss chapters, went quiet or have nothing to read, with a search on your other sources.
- **In the player** on the website: **Lines** lists everything that's said, to search and jump to, **Repeat** plays a part
  or a line again and again, **Sound** goes up to 300% and makes quiet voices clearer (not in Safari), and **Picture**
  changes brightness, contrast and color and cuts off black bars. **Skip openings** leaves openings and endings out by
  themselves (also in the app), at the credits a button goes to the **next episode**, and **When would I be done?** in an anime's menu says when you'd finish it.
- **Phone remote** (More → Remote, on the website and in the app): play, pause and skip what's playing in your browser on another
  screen. **Glow around it** (Picture) puts the video's colors softly around it, **Songs** on a show's page lists its openings
  and endings, and episodes that are **filler or recap** say so (those two also in the app).
- **Tracking** with AniList and MyAnimeList on the website: link a series once and the chapters you read and episodes
  you watch update your list (see **Tracking** below).
- **Release calendar** (Updates → calendar button, on the website and in the app): when each series in your library will
  likely have its next chapter or episode, guessed from how often it has come out. On the website, anime show the exact day
  and time they air, from AniList, and the characters from your library whose birthday it is, and the button at the top
  saves the coming dates as a file for your calendar app.
- **This season's anime** (Anime → calendar button; in the app, also under ⋮ in the anime library): everything airing this season, or any other, with
  scores, studios, trailers and the next episode's time. What's in your library is marked, and the rest is one tap from a
  search in your sources. A series' own page shows its trailer, its characters and who voices them, and when the next
  episode airs. On the website, tap a character to read about them (spoilers stay covered) or a voice for their other
  roles. On both, see the **watch or reading order** of a series with its sequels and films, and ask to be **told when an
  episode airs**, also for anime that isn't in your library. When a manga you read **gets an anime**, you hear about that too. The player
  remembers the speed of each show. The server asks AniList for the title only; a trailer loads from YouTube once you open it.
- **Categories that fill themselves** (Edit categories → Fills itself, on the website): by genre and status, such as
  every finished comedy without horror. Series join and leave on their own, and the app sees the same categories.
- **Find on another source**: when a chapter or episode won't load, look for the same series on your other sources,
  see which of them have that chapter or episode, and read or watch it there once, or move the library entry there for
  good. On the website and in the app.
- **Your year** (Statistics → Your year): the chapters and episodes of a year, the time, your longest streak, busiest month
  and top series, with a picture of it to save or send in Social. Leave any series out of the picture first. Each
  chapter or episode counts once, in the year you last opened it.
- **When you read** (Statistics, on the website and in the app): your hours, your days of the week and your busiest day, and **Genres**,
  what you read and watch most. **Your week** is a small summary of what you read and watched this week.
- **Sequels** (More → Sequels, on the website and in the app): the new seasons, sequels, side stories and spin-offs of what you
  finished that aren't in your library, with a notification when there's a new one or an announced one starts. The server
  looks up the titles people finished on AniList once a week.
- **Time left**: "about 6 hours to finish" on each series on the website, from the time your last chapters took and how
  long its episodes are.
- **Out today widget** for the Android home screen: the episodes and chapters that come out today.
- **Continue widget** for the Android home screen: the chapters and episodes you stopped in, or the next ones; a tap goes
  straight there. It shows nothing while the app is locked with a fingerprint or PIN.
- **Real Tachiyomi extensions**, run by the server from the extension repos you add, shared by everyone on it.
- **Anime** (since 1.2.0): Aniyomi anime extensions, with an anime library (categories, filters, sorting, Continue
  watching), new episodes in Updates, history and a player (MP4 and HLS, servers and qualities, subtitles with your
  own size, colour and timing, skip intro for every show through AniSkip, autoplay of the next episode, on the website your
  own subtitle files (SRT, ASS, VTT), and picture-in-picture
  (with the subtitles in Chrome and Edge)
  and casting to a TV with Chromecast or AirPlay; the app casts to a Chromecast too, with the video coming from your server). Updates,
  History and Browse have a Manga | Anime switch; in the app one button by the Library title switches all four. Search all anime sources at once, find an anime from a screenshot (the picture goes to
  [trace.moe](https://trace.moe), which names the show, episode and moment), or move a show to
  another source. On the website they run on the server; in the Android app they run on the phone, with downloads,
  background checks for new episodes and AniList/MyAnimeList tracking. Both players have touch controls: swipe up or
  down on the left for brightness and on the right for volume (on the website in full screen, where brightness darkens
  the picture), double-tap a side to skip 10 seconds, hold for double speed. The anime library syncs between both.
- **Social**: share series and anime with other people on your server, see who's online, chat, and watch an episode
  together in a watch party (play, pause and seek reach everyone in it, on the website and in the app).
  Every series and anime page has **Comments** shared by everyone on your server: one thread per series, whichever
  source you read it from, with replies, reactions, @mentions, spoiler tags, editing, and reports. Replies and
  mentions notify you, and the notification opens the series with its comments. People delete their own comments;
  admins can delete any. On the website and in the Android app. Social's **Comments**
  tab lists the newest comments on every series (on the website also only on the ones in your library).
  Recommendations, messages and watch party invites come as notifications (web push on the website, Android
  notifications in the app, Windows notifications in the Windows app while it runs), and any conversation can be muted, on either side, without losing its messages.
  Read receipts, typing, Like / Added it on recommendations, profiles with downloadable pictures, a personal
  note on anyone's profile that only you see (also shown on the admin page), and reports
  of messages or people that go to the server's admins. The chat works like Discord's: pictures (pasted or
  attached), replies to a message, reactions with any emoji, an emoji picker and `:shortcodes:`, the server's own
  emojis that admins add, polls (when an anime wins, open it and watch it together), and @mentions in Everyone and groups. Make **group chats**
  with the people you choose, and edit a message after sending it (Up in the empty box edits your last one). Search a chat for words, links or
  pictures, and pin what matters. Plan a watch party for a day and time: people say whether they're coming, and those going
  are reminded. Play **Guess the cover**: a blurred cover from someone's library (never saying whose; adult series are
  left out) that gets clearer until someone writes its title, with a scoreboard. Profiles show **badges**, such as 1,000 chapters read or 30
  days in a row, and up to six favorite series. Admins can put an announcement on every page until each person closes it.
  The app has all of this too; only writing an announcement is done on the website. On the website you can also play
  **Guess the character** and the **Cover of the day** (Social → Games: the same cover for everyone, six tries, a streak
  to keep), write a line about yourself, give a group a picture, and find your
  unsent drafts and where you stopped reading in each chat. Conversations show a line between days, and the time under the
  last of a run of messages (the others on hover). Select words you typed to make them bold, italic, struck out or a
  spoiler; the app shows those too, and it also keeps your drafts and marks where the new messages begin. **Forward** a
  message to other chats, on the website and in the app. The app's chat notifications have **Reply** and **Mark as read**,
  so you can answer without opening it.
- **An Android app** (Tachiyomi with your server as its sync): offline
  reading and downloads on the phone, and the same library, reading progress, history, saved searches and feed as the
  website. It installs your server's extensions for you.
- **Accounts**: everyone on the server has their own library; admins add people, or send an **invite link** that
  lets someone make their own account (the page also gives the server address and links to the Android and Windows apps).
- **Groups of people** (More → Admin): put people in groups you name, and each group sees only its own people and the
  admins, in Social, chat, comments and scores, with an Everyone chat of its own. An invite link can put someone straight in
  one. Extensions and sources stay the same for everyone.
- **An admin page** (More → Admin, on the website and in the app): accounts and who's online, the extension runner, sources that failed today, storage,
  backups, invite links, and **extension updates** that the server installs by itself. Once a day the server also opens a
  chapter or episode from each source people use, and tells the admins when a source **stops working**.
- **Report a problem** (More, on the website and in the app): people write what went wrong and a debug report goes with it
  (versions, settings, the last errors or the app's log), without passwords, keys and email addresses. Admins get a
  notification and find it on the admin page, to read or download; anyone can also save it as a file.
- **Your data stays with you**: everything lives in one folder on your server, backed up every night, to a second
  disk too if you give it one.
- Backups are compatible with Mihon and Tachiyomi (`.tachibk`), so you can bring your library along.
- **New chapters, found for you**: the server checks everyone's library on its own and can send notifications. Set
  **quiet hours** and nothing comes at night, then one summary (Settings → Library, on the website; the app follows them).

It doesn't include or host any manga: it reads what the extensions you choose find on the sites they're made for.
Not affiliated with Mihon, Tachiyomi or any of those sites.

## Quick start

**On a Windows PC**: download `TachiyomiWeb-Server-Setup-v….exe` from the [latest release](https://github.com/KimochiDesu/TachiyomiWeb/releases/latest)
and run it. It installs everything the server needs (Node.js and Java come with it) and opens **TachiyomiWeb Server**,
which makes your account, starts the server and shows the address to open on your phone. See [On Windows](#on-windows) below.

**On any computer or server, with Docker**:

1. Download `TachiyomiWeb-Server-v….zip` from the [latest release](https://github.com/KimochiDesu/TachiyomiWeb/releases/latest)
   and unzip it on the computer or server that will keep your library.
2. Start it with Docker and add yourself as the first (admin) account:

   ```sh
   docker compose up -d --build
   docker exec -it tachiyomi-web node server/users.mjs add yourname
   ```

3. Open `http://<that computer>:8080`, sign in, add the extension repos you choose under **Browse → Extensions → Extension repos**, and install
   extensions from them. None come built in.
4. On Android, install `TachiyomiWeb-v….apk` from the same release and sign in during its setup with the same address,
   name and password.

The rest of this page is the full guide.

## Running it on your server

### On Windows

`TachiyomiWeb-Server-Setup-v….exe` installs the server for you, without Docker, a terminal or administrator rights:

<p align="center">
  <img src="site/images/windows-server.jpg" width="560" alt="TachiyomiWeb Server: the server running, with the address to open on phones">
  <img src="site/images/windows-setup.jpg" width="260" alt="The setup">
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

Without Docker, you need **Node.js 20+** and, for extensions, a **Java 21 JDK** and **Gradle 9**. (On this machine both are unpacked in `.tools/`, and the scripts find them there.)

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
node server/users.mjs remove sam          # their synced library stays on disk until you delete it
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
It runs extensions on the phone, reads offline and downloads like Tachiyomi does. Sign in under
Sign in during the app's **welcome setup**, or later at the top of the **More** tab (address, name, password): your library,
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

Pushing a version tag (`v1.2.3`) makes GitHub build and publish the release: see [RELEASING.md](RELEASING.md).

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
