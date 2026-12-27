A release of fixes, for the server, the website and the Android app. Update both the server and the app.

## Reading and syncing

- A chapter you finished no longer goes back to its last page when it syncs.
- When a source suddenly sends no chapters or episodes, yours stay, with what you read and bookmarked.
- The server's library update no longer undoes what you read while it was running.
- Moving a series to another source keeps its place in Up next, and on the website its notes too.
- Two tabs changing the same series both keep their change.
- Changes made during an anime sync, or right after a crash, are no longer lost.

## Watching and Social

- Changing the quality or the server in the website's player goes on where you were.
- In the app, an anime download you delete while it's being prepared stays deleted.
- Live messages come back by themselves after the server restarts, and the last ones before it are saved.

## For whoever runs the server

- A malformed address can no longer stop the server. **Updating is recommended for every server that can be reached from the internet.**
- If the accounts file is damaged, the server doesn't start, instead of letting everyone in.
- A new account with a removed account's name starts empty. The old library is kept on the server, in a folder ending in `.removed-` and a number.
- The sign-in page only sends you on to this site.
- Nightly backups have the invites, tracker settings and signed-in browsers too, and devices sync properly again after one is put back.
- Backups made on the website keep chapter 0, chapters like 10.1 and every category.

## Downloads

- **TachiyomiWeb-Server-Setup-v1.7.4.exe**: installs and runs the server on a Windows 10 or 11 PC.
- **TachiyomiWeb-Desktop-Windows-v1.7.4.zip**: the desktop app for Windows 10 and 11. Unzip it anywhere and run TachiyomiWeb.exe.
- **TachiyomiWeb-v1.7.4.apk**: the Android app (Android 8 or newer).
- **TachiyomiWeb-Server-v1.7.4.zip**: the server for Docker or your own setup; see the README inside.
- **SHA256SUMS.txt**: checksums.
