<p align="center">
  <a href="https://kimochidesu.github.io/TachiyomiWeb/">
    <img src="site/images/icon.svg" width="128" alt="">
  </a>
</p>

<h1 align="center">Tachiyomi Web</h1>

<p align="center">
  Tachiyomi Web is a free and open source reader for manga, light novels and anime that you host yourself.
  <br>
  Read in any browser, on Android and on Windows, with one library everywhere.
</p>

<div align="center">
  <a href="https://github.com/KimochiDesu/TachiyomiWeb/releases">
    <img alt="Downloads" src="https://img.shields.io/github/downloads/KimochiDesu/TachiyomiWeb/total?label=downloads&labelColor=27303D&color=0D1117&logo=github&logoColor=FFFFFF&style=flat">
  </a>
  <a href="LICENSE">
    <img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-1a73e8?labelColor=27303D&style=flat">
  </a>
  <a href="https://kimochidesu.github.io/TachiyomiWeb/">
    <img alt="Website" src="https://img.shields.io/badge/website-open-2979ff?labelColor=27303D&style=flat">
  </a>
  <a href="https://discord.gg/trJfSHdksb">
    <img alt="Discord" src="https://img.shields.io/badge/discord-join-5865F2?labelColor=27303D&logo=discord&logoColor=FFFFFF&style=flat">
  </a>
</div>

<h2 align="center">Download</h2>

<p align="center">
  <a href="https://github.com/KimochiDesu/TachiyomiWeb/releases/latest">
    <img alt="Latest release" src="https://img.shields.io/github/v/release/KimochiDesu/TachiyomiWeb?label=Stable&labelColor=0d7377&color=084c4e&style=flat">
  </a>
</p>

<p align="center">
  Get the server and the apps from the <a href="https://github.com/KimochiDesu/TachiyomiWeb/releases/latest">releases page</a>.
</p>

<p align="center">
  <em>Server: Windows 10 or 11, or anything with Docker. Apps: Android 8.0 or newer, Windows 10 or 11.</em>
</p>

<h2 align="center">Screenshots</h2>

<p align="center">
  <img src="site/images/desktop-library.jpg" width="820" alt="The library in a desktop browser">
</p>

<p align="center">
  <img src="site/images/app-library.jpg" width="200" alt="The Android app's library">
  <img src="site/images/app-details.jpg" width="200" alt="An entry in the Android app">
  <img src="site/images/mobile-library.jpg" width="200" alt="The website on a phone">
  <img src="site/images/mobile-details.jpg" width="200" alt="An entry on the website on a phone">
</p>

## Features

- **Manga**: Tachiyomi's library, updates, history and reader, with Tachiyomi and Mihon extensions and downloads for offline.
- **Light novels**: LNReader's plugins, with a reader for text: colors, letters, sizes, and reading aloud.
- **Your own books**: EPUB, PDF and CBZ files, opened from your device. The EPUB and PDF ones you add on the website show up in your app too.
- **Anime**: Aniyomi extensions, subtitles, skipped openings, casting to a TV and watch parties.
- **Social**: chats, groups, comments on every series with spoilers covered, polls and games.
- **Your server**: an account and library for each person, new chapters found by themselves, notifications, AniList and
  MyAnimeList, nightly backups, and import and export of Tachiyomi and Mihon backups.

[Everything it does](docs/features.md) · [Website and app compared](docs/web-vs-app.md) · [Setup guide and settings](docs/setup.md)

## Quick start

**On a Windows PC**: run `TachiyomiWeb-Server-Setup-v….exe` from the [latest release](https://github.com/KimochiDesu/TachiyomiWeb/releases/latest).
It installs everything the server needs, makes your account and shows the address to open on your phone. See [On Windows](docs/setup.md#on-windows).

**With Docker**:

1. Unzip `TachiyomiWeb-Server-v….zip` from the [latest release](https://github.com/KimochiDesu/TachiyomiWeb/releases/latest) on the
   computer or server that will keep your library.
2. Start it, and add yourself as the first (admin) account:

   ```sh
   docker compose up -d --build
   docker exec -it tachiyomi-web node server/users.mjs add yourname
   ```

3. Open `http://<that computer>:8080`, sign in, and add the extension repos you choose under **Browse → Extensions**.
4. On Android, install `TachiyomiWeb-v….apk` from the same release and sign in with the same address, name and password.
   On an iPhone, open the website and add it to the home screen.

## Extensions and plugins

None come built in: you add the repos you choose. Tachiyomi Web doesn't include or host any manga, novels or anime, and has
no affiliation with Tachiyomi, Mihon, Aniyomi, LNReader or the content providers available.

Requests for a source belong with the makers of its extension or plugin.

## Help and news

Join the [Discord server](https://discord.gg/trJfSHdksb) to ask questions and hear about new versions.

## Building

See [Development](docs/setup.md#development) in the setup guide.

## Licence

[MIT](LICENSE), for the website, the server and the Windows programs. Parts that come from others keep their own licences:

- The Android app is [TachiyomiSY](https://github.com/jobobby04/TachiyomiSY) 1.13.2 by jobobby04 and contributors, based on
  [Mihon](https://github.com/mihonapp/mihon) and Tachiyomi: Apache 2.0, see [apps/native/LICENSE](apps/native/LICENSE). It is changed to sync with
  Tachiyomi Web, with Firebase removed and its own name, icon and updates.
- The extension runner includes code from [Mihon](https://github.com/mihonapp/mihon) (`eu.kanade.tachiyomi`, Apache 2.0) and from
  [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server)'s AndroidCompat (MPL 2.0, see [runner/LICENSE-MPL-2.0.txt](runner/LICENSE-MPL-2.0.txt)).
- PDFs on the website are drawn by Mozilla's [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0).
- What novel plugins run on follows [LNReader](https://github.com/lnreader/lnreader): MIT, see [docs/licenses/LNReader.txt](docs/licenses/LNReader.txt).
