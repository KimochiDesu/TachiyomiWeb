## Android app

- **The library opens about twice as fast.** Installed extensions used to load before the first screen showed; they now load alongside it, and the library no longer waits for them (download counts and language badges fill in a moment later). On a 537-series library with 18 extensions it shows in under a second instead of about 2.
- **Syncing is faster.** Each sync (opening the app, coming back to it, reading a chapter) built the library to send with thousands of separate lookups; it now takes less than half the time.
- **Fewer blank covers.** When a source's site fails, or the source isn't installed on the phone, the cover comes through your server instead. Cover links given without their site no longer go missing.

## Website

- **Migrate broken entries** (Browse → Migrate): finds library entries that can't be updated any more (source gone or link dead) and moves each to the same title on its own site or another source in its language, with read progress, categories and history. Nothing changes until you've seen the list.
- **Read progress restored after migration.** Some sources give chapters names but no numbers, so migrating to them carried no progress over. Numbers are now read from chapter names, and Migrate broken entries can copy lost progress back from the entry it came from.
- **Blank library covers fixed** for entries whose source isn't installed on the server, covers given without their site, and covers that moved to a new image site.
- **Extensions that need a main thread** (such as Comix) no longer fail to start in the extension runner.

## Downloads

- **TachiyomiWeb-v1.1.8.apk**: the Android app (Android 8 or newer). Installs over 1.1.7 and earlier.
- **TachiyomiWeb-Server-v1.1.8.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
