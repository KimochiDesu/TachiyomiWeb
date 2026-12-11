## Your server's extensions in the app

- **Install your server's extensions in one go**: the Account page (and the welcome setup, right after you sign in) shows which of the extensions installed on your server aren't in the app, with an **Install all** button. It adds the repositories they came from and installs them inside the app, with no prompt for each one.
- **The More tab tells you when there are new ones**: your account row says how many of your server's extensions the app doesn't have yet. Nothing installs on its own.
- The in-app installer used for this is now also listed in Settings → Advanced → Extension installer, so you can switch back to the system installer there.

## Sync

- **History syncs as soon as you leave the reader**, not only when you finish a chapter or reopen the app. Finishing a chapter now syncs after the read mark is saved, and a sync asked for while another is running now runs after it instead of being dropped.
- **The website picks up changes faster**: it checks for them every 15 seconds while it's open, instead of every minute.

## Account

- **Animated profile pictures play** in the app (they showed a still frame).
- The list of signed-in phones is now called **Devices**, in the app and on the website.

## Server

- The server remembers which repository each extension was installed from, and lists its extensions for the app (`/api/sync/extensions`, with the app's sign-in). For extensions installed before this update, open the website's Extensions page once as an admin so the server learns their repositories. Update the server for the app's extension install to work.

## Downloads

- **TachiyomiWeb-v1.1.2.apk**: the Android app (Android 8 or newer). Installs over 1.1.1 and earlier.
- **TachiyomiWeb-Server-v1.1.2.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
