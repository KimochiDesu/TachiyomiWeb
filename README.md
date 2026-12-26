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
  <a href="#quick-start">Set up a server</a>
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

Host your own manga library and read it on any computer, tablet or phone. Everyone in your home gets their own library,
and everything stays on your server.

- **Read** paged or as a long strip, with downloads, categories, saved searches and recommendations.
- **Watch anime** with Aniyomi extensions, skip openings, cast to a TV, or use your phone as the remote.
- **One library everywhere**: the website and the Android app sync within seconds.
- **Real Tachiyomi and Mihon extensions**, from the repos you add.
- **New chapters and episodes** are found for you, with notifications and a release calendar.
- **Find what's next**: charts, search by mood, sequels, authors you follow, and reviews.
- **Track** with AniList and MyAnimeList, and import your list from there.
- **Social**: share series, chat, comment, and watch together with the others on your server.
- **Accounts** with invite links, groups of people, and an admin page.
- **Your backups work**: import and export Tachiyomi and Mihon backups (`.tachibk`), and the server backs itself up every night.

[Everything it does](docs/features.md) · [Setup guide and settings](docs/setup.md) ·
[Website and app compared](docs/web-vs-app.md)

It doesn't include or host any manga: it reads what the extensions you choose find on the sites they're made for.
Not affiliated with Mihon, Tachiyomi or any of those sites.

## Quick start

**On a Windows PC**: download `TachiyomiWeb-Server-Setup-v….exe` from the [latest release](https://github.com/KimochiDesu/TachiyomiWeb/releases/latest)
and run it. It installs everything the server needs (Node.js and Java come with it) and opens **TachiyomiWeb Server**,
which makes your account, starts the server and shows the address to open on your phone. See [On Windows](docs/setup.md#on-windows).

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

More in the [setup guide](docs/setup.md): settings, extensions, tracking, accounts, sync, the Android and Windows apps, and
building it yourself.

## Licences

The Android app is [TachiyomiSY](https://github.com/jobobby04/TachiyomiSY) 1.13.2 by jobobby04 and contributors, based on
[Mihon](https://github.com/mihonapp/mihon) and Tachiyomi (Apache 2.0, see `apps/native/LICENSE`), changed to sync with Tachiyomi Web,
with Firebase removed and its own name, icon and updates.

The extension runner includes code from [Mihon](https://github.com/mihonapp/mihon) (`eu.kanade.tachiyomi`, Apache 2.0) and from
[Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)'s AndroidCompat (MPL 2.0, see `runner/LICENSE-MPL-2.0.txt`).
