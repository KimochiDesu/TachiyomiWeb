Your own videos on your server, MKV files in the browser, and subtitles that line themselves up. Update both the server and the app.

## Website and server

- **Local**: an anime source with your own videos. Admins add shows and films under More → Admin → Videos on the server, or put them in the `data/videos` folder. They show for everyone, in the app too. Put in only what you may share.
- **MKV files play in the browser**, with the languages and subtitles inside them. The server converts what a browser can't play (HEVC video, AC3 and DTS sound) while you watch. Docker has what it needs; elsewhere, install ffmpeg.
- **Subtitles for everyone**: a subtitle file an admin opens in the player is saved on the server for that episode, for any anime.
- **Auto-sync** in the subtitle menu moves subtitles that come too early or too late. It compares them with the video's other subtitles, or listens for when people speak.
- **Updates: one row per series.** Press it to see its chapters or episodes.

## App

- **Local** is there too, under Browse → Anime.
- **Your own subtitle files**: open one from the subtitle menu, line it up with Auto-sync, or move it with Sooner and Later. Those saved on the server show by themselves.
- **Updates: one row per series**, as on the website, and "last updated" counts the server's checks.

## Downloads

- **TachiyomiWeb-Server-Setup-v1.8.6.exe**: installs and runs the server on a Windows 10 or 11 PC.
- **TachiyomiWeb-Desktop-Windows-v1.8.6.zip**: the desktop app for Windows 10 and 11. Unzip it anywhere and run TachiyomiWeb.exe.
- **TachiyomiWeb-v1.8.6.apk**: the Android app (Android 8 or newer).
- **TachiyomiWeb-Server-v1.8.6.zip**: the server for Docker or your own setup; see the README inside.
- **SHA256SUMS.txt**: checksums.
