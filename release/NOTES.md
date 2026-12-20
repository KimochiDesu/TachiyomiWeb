## New

- **Admin page** (More → Admin): who's online, each account's library checks, the extension runner, sources that failed today, storage, backups (with Back up now), extension updates and invite links, on one page.
- **Invite links**: instead of typing someone's password, make a link (for 1 to 25 accounts, working 1 to 30 days) and send it. Whoever opens it picks their own name and password; the page also shows the server's address and where to download the Android app. Links can be taken back.
- **Extensions update by themselves**: the server checks the repos your extensions came from and installs newer builds (with the same signature check), every 3 hours to 2 days. Admins get a notification.
- **Release calendar** (the calendar button in Updates): when each series in your library will likely have its next chapter or episode, guessed from how often it has come out.
- **Find on another source**: when a chapter or episode won't load, the reader and player look for the same series on your other sources and show which have it. Read or watch it there once, or move the library entry there for good.
- **Extension requests**: people who aren't admins can ask for an extension (Request in Browse → Extensions, or "Ask for it on the website" in the app). Admins see the requests and get notified; whoever asked hears when it's installed.
- **Cast to a TV** from the website's player (Chromecast in Chrome and Edge, AirPlay in Safari).

## Fixes

- Subtitles no longer show drawing code ("m 0 0 l …") from ASS subtitles, and signs stay where the file puts them.
- Sources behind Cloudflare's browser check (AnimePahe and others) work with FlareSolverr, which the Docker setup now runs next to the server.
- Extension settings (logins, addresses) can only be changed by admins, and others don't see what was typed in.
- The show's title in the player opens its series page.

## Downloads

- **TachiyomiWeb-Server-Setup-v1.5.0.exe**: installs and runs the server on a Windows 10 or 11 PC.
- **TachiyomiWeb-Desktop-Windows-v1.5.0.zip**: the desktop app for Windows 10 and 11. Unzip it anywhere and run TachiyomiWeb.exe.
- **TachiyomiWeb-v1.5.0.apk**: the Android app (Android 8 or newer).
- **TachiyomiWeb-Server-v1.5.0.zip**: the server for Docker or your own setup; see the README inside.
- **SHA256SUMS.txt**: checksums.
