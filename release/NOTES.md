## Your account in the app

- **Sign in during the welcome setup**: the first time you open the app, enter your server's address, name and password, and your library syncs from the start. You can skip it and sign in later.
- **Your account at the top of the More tab**, with your profile picture and display name. It opens an **Account** page like the website's: change your picture, display name, sign-in name or password, see the phones signed in, sync now, sign out. Changing your password or sign-in name in the app keeps that phone signed in.
- **Admins manage accounts from the app**: add accounts, set a new password, rename, make or remove admins, remove accounts.
- **Sync has its own section in Settings** instead of being inside Data and storage.
- The crash screen and the About page link to the [Tachiyomi Web Discord](https://discord.gg/XqJZJusz5v).

## Server

- The app's sign-in now also works for the account settings (`/__account`), and for nothing else on the site. Update the server for the app's Account page to work.

## Building from source

- The v1.1.0 source on GitHub was missing part of the Android app (folders named `data` were left out by mistake), so it couldn't be built from the repository. They're included now. The v1.1.0 APK itself was complete.

## Downloads

- **TachiyomiWeb-v1.1.1.apk**: the Android app (Android 8 or newer). Installs over 1.1.0 and the earlier 1.0.x app.
- **TachiyomiWeb-Server-v1.1.1.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
