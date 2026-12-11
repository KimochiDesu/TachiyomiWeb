## App

- **Automatic syncs are quiet.** Only a sync you start yourself shows notifications, and coming back to the app within 5 minutes no longer starts another sync.
- **Syncs send only what changed.** After the first sync, the app sends and receives only the series that changed, so a sync with nothing new is one small request instead of the whole library.
- **Fixed: every sync downloaded the whole library.** A sync put back the app's own sync settings as they were at its start.
- **Extension updates.** The Account page (and the More tab) also offers updates when your server has a newer version of an extension than the app.
- **Saved searches keep their filters** both ways between the app and the website.

## Website

- **Changes from your other devices appear at once** in open tabs, instead of within a minute.
- **Fixed: a change made right before closing or reloading the tab could be lost**, so a series you removed came back.

## Server

- **Nightly backups** of accounts, profile pictures, libraries and extensions, in `data/backups`, keeping 7 days (`BACKUPS=0` turns them off; see the README).
- **Smaller sync data:** the server compacts its sync file on start and as it grows (about half the size).

## Downloads

- **TachiyomiWeb-v1.1.5.apk**: the Android app (Android 8 or newer). Installs over 1.1.4 and earlier.
- **TachiyomiWeb-Server-v1.1.5.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
