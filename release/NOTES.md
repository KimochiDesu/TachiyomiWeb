## A real Android app

The Android app is now a native app instead of a window onto the website: it is [TachiyomiSY](https://github.com/jobobby04/TachiyomiSY) 1.13.2, renamed Tachiyomi Web, with your server as its sync.

- Extensions run on the phone, with SY's reader, downloads and offline reading.
- **More → Settings → Data and storage → Sign in to your Tachiyomi Web server**: enter the server's address, your name and password. Your library, categories, read chapters, bookmarks and history then sync both ways with the website, when the app starts, when you come back to it and after you read a chapter.
- The website's **Account** page lists the phones signed in, with **Sign out all phones**. Changing your password signs them out too, and **Sign out** in the app removes that phone.
- Install your extensions in the app (**Browse → Extensions**, add your extension repository) to read from your sources on the phone.
- It installs over the earlier app (1.0.x) as an update. Its sign-in and server address aren't carried over: sign in once in the settings above.
- It checks this page for new versions and asks before updating.
- Firebase (crash reports and analytics) is removed.

## Server

- New `/api/sync/` endpoints that the Android app syncs through (the SyncYomi protocol). Update the server before signing in on the app.

## Downloads

- **TachiyomiWeb-v1.1.0.apk**: the Android app (Android 8 or newer).
- **TachiyomiWeb-Server-v1.1.0.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
