## Sync within seconds

- **The app and the website now sync within seconds while the app is open.** The app keeps a live connection to your server: a chapter you read or bookmark on the website shows in the app a few seconds later, and changes made in the app reach the website just as fast. Reading progress is sent at least every 30 seconds while you read, and at once when you finish a chapter.
- **Coming back to the app syncs right away** (after 30 seconds away instead of 5 minutes). With nothing new it's a single small request.
- In the background the app doesn't sync (that would need a permanent notification); it catches up within seconds of being opened.

Update both your server and the app to get it. Either one alone keeps syncing the way it did before.

## Also

- **No extension repos come built in.** New installs start with an empty list: add the repos you choose under Browse → Extensions → Extension repos. Browsers that already have repos keep them.
- **The project page and README** say more clearly what Tachiyomi Web is, and link previews show a proper image.
- **Your server stays out of search engines.** Every page it serves, sign-in included, asks search engines not to index it.

See [v1.1.9](https://github.com/KimochiDesu/TachiyomiWeb/releases/tag/v1.1.9) for the server's own checks for new chapters, notifications, smart updates, Source health and more.

## Downloads

- **TachiyomiWeb-v1.1.10.apk**: the Android app (Android 8 or newer). Installs over 1.1.9 and earlier.
- **TachiyomiWeb-Server-v1.1.10.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
