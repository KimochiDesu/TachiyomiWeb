## Anime

- **A new Anime section on the website and in the app.** It runs Aniyomi anime extensions: browse a source's Popular, Latest and search (with filters), open a show, add it to your anime library and watch. On the website they run on your server, the same way manga extensions already run there.
- **The player** plays what the extension finds: MP4 and HLS videos, every server and quality the extension lists, subtitles (SRT and ASS converted for the browser), audio tracks of HLS videos, and Skip intro/outro buttons when the source has timestamps. It remembers where you stopped, marks an episode watched near the end and moves on to the next one. Keys: Space, ←/→, J/L, F, M, Shift+N/P.
- **Your anime library, watch progress and history sync** between your browsers and the app, like manga.
- **Adding anime extensions:** add the URL of an Aniyomi extension repo under Browse → Extensions → Extension repos (none come built in). Anime extensions show "Anime" in the list; install them like any other. The server checks each one against the repo's signing key.
- **In the app, anime run on the phone**, like Aniyomi: anime extensions install, update and are trusted like manga extensions in Browse → Extensions, and the new Anime tab has your anime library, history and sources (with each source's settings). The player (Media3) plays every server and quality the extension finds, with subtitles, audio tracks, skip opening/ending, +85 s, next episode and picture-in-picture. Without a server account the anime library stays on the phone; signed in, it syncs with the website within seconds.
- Torrent and magnet videos aren't supported, and sites behind a Cloudflare check need FlareSolverr as for manga.

## Social

- **Share a series with other people on your server.** Use Share on a series page, or select series in your library and tap Share, pick accounts and add a note.
- **A new Social tab** lists what others recommended to you, what you sent, who's online, and a chat: one room for everyone on the server and private conversations.

## Link previews

- **Links to your server show a card in Discord**, Telegram, Slack, WhatsApp, Mastodon and other apps: a series or anime link shows its cover, title, status, source and summary, and other links show the site's name and icon. Only these apps' link fetchers get the card, and it shows only what the source's site says about the series; everything else still needs signing in.

## Also

- **Adding a series that's already in your library** from another source now asks, as Mihon does: open the one you have, migrate it to the new source, merge the two, or add it anyway.

## Downloads

- **TachiyomiWeb-v1.2.0.apk**: the Android app (Android 8 or newer). Installs over 1.1.10 and earlier.
- **TachiyomiWeb-Server-v1.2.0.zip**: the web app to host yourself; see the README inside.
- **SHA256SUMS.txt**: checksums.
