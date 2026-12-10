First release of Tachiyomi Web: a manga reader for the browser, based on TachiyomiSY.

## Downloads

- **TachiyomiWeb-Server-v1.0.0.zip**: the web app. It contains the website, its server and the runner for Tachiyomi extensions. Unzip it and run `docker compose up -d --build`, or see the README inside for running it without Docker (Node.js 22 and Java 21).
- **TachiyomiWeb-v1.0.0.apk**: the Android app (Android 8 or newer). It opens your Tachiyomi Web server in an app window; it asks for the server's address on first start.
- **SHA256SUMS.txt**: checksums of the files above.

## What's in it

- Library, categories, updates, history, reader, downloads and backups, like the Android app it's based on
- Tachiyomi extensions from extension repositories, run on the server
- User accounts: everyone has their own library and reading progress, synced between their devices
- Account settings: profile picture (animated GIFs too), display name, sign-in name and password; admins manage accounts
