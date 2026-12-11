## Website

- **The library opens much faster and uses less memory.** Unread counts and the like are kept per series instead of being worked out from every chapter each time. On a 537-series library it now shows in under half a second instead of about 4 seconds, with about a fifth of the memory.
- **Covers load faster.** The server shrinks big covers to card size and keeps them, so each one is fetched from its site only once, for all your devices. The full-size cover view still shows the original. New optional settings: `COVER_CACHE`, `COVER_CACHE_MB`, `COVER_CACHE_DAYS` (see the README).
- **The side bar stays on wide screens** on every page except the reader, including an entry's page and a source's page.
- **The source name on an entry's page opens that source.**

## Downloads

- **TachiyomiWeb-v1.1.7.apk**: the Android app (Android 8 or newer). Installs over 1.1.6 and earlier.
- **TachiyomiWeb-Server-v1.1.7.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
