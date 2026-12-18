# Website and Android app, side by side

What each one does today (December 2026). The app is TachiyomiSY with your server as its sync; the website is
this repo's own. "Same" means both have it and it syncs through the server.

## Manga

| | Website | App |
|---|---|---|
| Library, categories, filters, sorting | Yes | Yes |
| Library, reading progress, history | Same | Same |
| Updates (new chapters) | Yes, and the server checks on its own with notifications (web push) | Yes, the app's own library update; the server's checks reach it at the next sync, without a notification |
| Update rhythm (check each series as often as it gets chapters) | Yes | No (the app's own update settings) |
| Reader | Paged and long strip, per-series settings | TachiyomiSY's reader: more modes, filters, double pages |
| Downloads for offline reading | Yes (in the browser) | Yes (on the phone) |
| Extensions | Run on the server; admins install them | Installed on the phone from your server's list |
| Saved searches and feed | Same | Same |
| Global search, migration | Yes | Yes |
| Migrate broken sources, source health | Yes | No |
| Duplicates in the library | Yes | SY's duplicate check when adding |
| Recommendations (AniList, MangaUpdates, MAL) | Yes | Yes |
| Trackers (AniList, MAL, Kitsu…) | No: a self-hosted site can't register their login | Yes |
| Merged entries, custom covers and info | Yes | Yes |
| Stats | Reading and watching, streaks, rhythm | Mihon's stats (manga only) |
| Backups (.tachibk) | Server makes them nightly; import/export | Yes |
| Local source | Server folder | Phone folder |

## Anime

| | Website | App |
|---|---|---|
| Anime library, categories, Continue watching | Same | Same |
| New episodes in Updates | Yes | Notification from the background check, and in the Anime tab |
| Player (servers, qualities, subtitles, AniSkip, autoplay) | Yes | Yes |
| Downloads | No | Yes |
| Tracking (AniList, MAL) | No | Yes |
| Extensions | Run on the server | Run on the phone |

## Social

| | Website | App |
|---|---|---|
| For you (recommendations), watch party invites | Yes | Yes |
| Opening a recommended manga | Opens the series | A search by its title |
| Sent tab (what you shared, take back) | Yes | No |
| Sharing | Manga and anime, several at once, or a whole list | One anime at a time |
| Chat (Everyone and one to one), mute | Yes | Yes |
| Read receipts, typing | Yes | Yes |
| Reactions to recommendations | Yes | Yes |
| Watch parties, with a message and "remind me" | Yes | Yes |
| Profile pictures | Shown, open full size, download | Shown, open full size, save |
| Report a message or a person to the admins | Yes (admins see reports in Settings → Account) | Yes (admins see them on the website) |
| Online status | Online, or "Seen 5 min ago" | Online, or "Seen 5 min ago" |
| Notifications | Web push, even with the site closed | At once while open, else every 15 minutes |

## Next steps for the app

1. Open a recommended manga directly (find the source and the entry, as anime does).
2. Share manga, and several entries at once.
3. The Sent tab.
4. Notifications for the chapters the server finds (done: the background check tells about the server's last
   update when it found new chapters).
5. Reports list for admins in the app.
6. The website's update rhythm and source health.
