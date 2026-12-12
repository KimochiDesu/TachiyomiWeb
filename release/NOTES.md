## Website

- **Your server checks for new chapters itself.** Every 12 hours by default (Settings → Library → Global update), even with no browser open, and the chapters it finds reach every device through sync. Series in several accounts are checked once for all of them.
- **New chapter notifications.** Turn on "Notify this device about new chapters" in the same place to get a notification when the server finds some (needs the site over https).
- **Smart updates, on by default.** Library updates only check series you've read or added in the last 3 months (change it under "Only update series read in the last"), which keeps the load on sources and your server down.
- **Search from the series page.** Tapping a series' title, author or artist searches every source for it.
- **Global search lists sources with results first**, then those still loading, then those with nothing.
- **Source health** (Browse → Migrate): checks every source and lists the broken and slow ones first, with how many library series each has; tapping a broken one offers to migrate them.
- **Series in your library twice** (Browse → Migrate): finds the same title added from more than one source and merges each set into one entry, keeping the one you've read most.
- **Update notices.** Your server checks GitHub once a day for a new release and tells admins on the More tab; About shows the real version and has "Check for updates". (Set `UPDATE_CHECK=0` to turn the daily check off.)
- **Your server stays out of search engines.** Every page it serves, sign-in included, asks search engines not to index it.
- **Covers are shared between accounts and kept when a site fails.** One copy of each cover serves every account on the server, and an older copy is shown when the site can't be reached.

## Android app

- **Smart updates.** Library updates only check series you've read or added in the last 3 months (Settings → Library → "Only update series").
- **Quieter, lighter syncing.** Opening the app when nothing changed on either side no longer builds and compares the whole library: it asks your server whether anything changed and stops there. Automatic syncs without internet no longer show error notifications.
- **Last sync on the More tab.** Under your account: when the library last synced, or why the last sync failed.
- **Covers through your server for every series.** Smaller, card-sized covers that load faster and use less data, with the site's own cover as the fallback.

## Downloads

- **TachiyomiWeb-v1.1.9.apk**: the Android app (Android 8 or newer). Installs over 1.1.8 and earlier.
- **TachiyomiWeb-Server-v1.1.9.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
