# Website and Android app, side by side

What each one does today (December 2026). The app is TachiyomiSY with your server as its sync; the website is
this repo's own. "Same" means both have it and it syncs through the server.

## Manga

| | Website | App |
|---|---|---|
| Library, categories, filters, sorting | Yes | Yes |
| Library, reading progress, history | Same | Same |
| Updates (new chapters) | Yes, and the server checks on its own with notifications (web push) | Yes, the app's own library update; the server's findings reach it at the next sync, with a notification |
| Update rhythm (check each series as often as it gets chapters) | Yes | Yes: Mihon's "Skip entries outside release period" (on by default) |
| Manga in pages, manhwa as a long strip, by itself | Yes | Yes |
| Reader | Paged and long strip, per-series settings, crop borders, auto-scroll | TachiyomiSY's reader: more modes, filters, double pages |
| Page bookmarks (More → Page bookmarks) | Yes, on all your browsers | No |
| All pages of a chapter at once, warm light at night | Yes | The reader's own color filter |
| Time and battery in the reader, your own shortcuts | Yes | No |
| Data saver for manga pages | Yes | The app's own (Settings) |
| Quick search (library, pages, settings, people) | Yes (Ctrl+K) | Yes (More → Search everything) |
| Theme from your own color, series pages colored by their cover | Yes | No |
| Save or share a page, send it in a chat | Yes | Save and share (the phone's share menu) |
| Downloads for offline reading | Yes (in the browser) | Yes (on the phone) |
| Extensions | Run on the server; admins install them | Installed on the phone from your server's list |
| E-Hentai | The extension | The extension, or TachiyomiSY's own source (series on that one stay on the phone's source and don't open on the website) |
| Saved searches and feed | Same | Same |
| Global search, migration | Yes | Yes |
| Told when a source stops working | Admins, from the server's daily check | Admins, as a notification |
| Source health | Yes | Yes (Browse → Sources → ⋮ → Source health) |
| Migrate broken sources | Yes | Yes (Migrate, from Source health or Browse) |
| Duplicates in the library | Yes | SY's duplicate check when adding |
| Recommendations (AniList, MangaUpdates, MAL) | Yes | Yes |
| Trackers (AniList, MAL, Kitsu…) | AniList and MyAnimeList, once an admin has registered the site; also follows what you read in the app | Yes, all of them |
| Merged entries, custom covers and info | Yes | Yes |
| Stats | Reading and watching, streaks, the last year day by day, a year ago today, genres, when you read | Reading and watching, streaks, the last 12 weeks, genres, when you read, with Mihon's tracker stats |
| Sequels of what you finished, the anime of your manga | Yes, with notifications | Yes, with notifications (More → Sequels and anime) |
| Anime by season, exact air times | Yes | Yes |
| Trailers, characters and voice actors | Yes | Yes |
| Character cards, a voice actor's other roles, birthdays today | Yes | No |
| Watch and reading order, reminders when an episode airs | Yes | Yes |
| Find by mood | Yes | No |
| Everything else an author made, news when your manga gets an anime | Yes | Yes |
| Reviews from AniList | Yes | Yes |
| Charts (also by year, hidden gems, short and finished), made for you, everything else a studio made | Yes | No |
| Recommendations for an anime | Yes | No |
| What can I finish?, series left behind | Yes | No |
| Pick for me | Yes | Yes |
| Today (where you stopped, what's new, what comes out) | Yes | Yes (More → Today) |
| Journal, library check-up | Yes | No |
| List of the chapters while you read, time left in the chapter, when the next one probably comes | Yes | No |
| Failed pages load again when the connection is back | Yes | No |
| Talk about a chapter at its end | Yes | No (such comments show as spoilers) |
| Go on with what was open on another device | Yes (Go on here) | Yes (Today, and the Continue widget) |
| Keep the next chapters on the device while you read | Yes (Settings → Downloads) | Yes (Mihon's Download ahead) |
| Download only on Wi-Fi | In Chrome on Android | Yes |
| Updates with one row per series | Yes, unless turned off | Yes, unless turned off (Updates → Filter) |
| Select a range | Yes (Shift and click) | Yes (long-press the last one) |
| Choose the pages of the bar and the page it opens with | Yes | Can hide Updates and History |
| Earlier searches of all sources | Yes | No |
| Move double pages by one | Yes | Yes |
| Filter the library by tags | Yes | By searching for them |
| Letters A to Z beside the library, Undo after removing a series | Yes | No |
| Up next, ready for a trip | Yes | Yes (one list of Up next; the trip's chapters are downloaded on the phone) |
| What takes the space | Yes | Mihon's own (Data and storage) |
| Blind date, compare two series | Yes | No |
| NSFW filter: tagged categories hidden, with a view and a history of their own | Yes | Yes |
| Tag a whole extension as NSFW for everyone | Admins | Follows it; tag it on the website |
| Open on your phone | Sends a series | Opens it: at once while open, else at the next start (or from a notification) |
| Follow an author, genres you read most, Your week | Yes | Yes |
| Out today on the home screen | No | Yes (a widget) |
| This week, New for you, Up next and Streak on the home screen | No | Yes (widgets) |
| Admin page: invite links, people and groups, problem reports, errors, failing sources, extension updates, people's books, backups | Yes | Yes (More → Admin, for admins). A whole problem report is read on the website |
| What's new, with a tour if you want it | Yes | No |
| Release dates as a file for your calendar app | Yes | No |
| TV mode (remote or gamepad), a speed kept for each show | Yes | No |
| Cover of the day, quiet hours for notifications | Yes | Quiet hours count for the app too |
| Categories that fill themselves | Yes | Shows them; make and change them on the website |
| Time left on a series | Yes | No |
| Backups (.tachibk) | Server makes them nightly (to a second disk too, if set); import/export | Yes |
| Report a problem, with a debug report | Yes (admins read them on the admin page) | Yes, with the app's log |
| Your own files (EPUB, PDF, CBZ, ZIP) | Yes. EPUB and PDF are kept on the server too, for the app and other browsers | Gets the books added on the website. Its own stay on the phone; also Open with and Share |
| Share a book with someone on your server, and add one shared with you | Yes | Yes, for books that are on the server |

## Light novels

| | Website | App |
|---|---|---|
| Library, progress, history, updates | Same | Same |
| Plugins (LNReader's) | Run on the server; admins install them | Uses the server's: nothing to install, but it needs the server to load chapters |
| Reader: themes, text size, reading aloud | Yes | Yes |
| Downloads for offline reading (text, not pictures) | Yes | Yes |

## Anime

| | Website | App |
|---|---|---|
| Anime library, categories, Continue watching | Same | Same |
| New episodes in Updates | Yes | Notification from the background check, and in Updates (Anime side) |
| Player (servers, qualities, subtitles, AniSkip, autoplay) | Yes | Yes |
| Your own videos from the server (**Local**) | Yes; the server converts what the browser can't play (MKV, HEVC, AC3) | Yes, as the phone plays them, and downloads |
| Your own subtitle file, with auto-sync | Yes; an admin's is saved on the server for everyone | Yes, on this phone; and those saved on the server |
| Put videos and subtitles on the server | Yes, admins | No |
| All the lines to search, repeat a part, louder sound and clearer voices | Yes | No |
| Brightness, contrast and color of the picture, no black bars | Yes | No |
| Openings and endings skipped by themselves | Yes (**Skip openings**) | Yes (a switch in the player) |
| Phone as a remote, openings and endings as songs, filler and recap marks | Yes | Yes |
| A glow around the video | Yes | No |
| Cast to a TV | Chromecast (Chrome, Edge) and AirPlay (Safari) | Chromecast. The TV gets the video from your server, which needs the anime's extension too |
| Next episode at the credits | Yes | No |
| When would I be done with this anime? | Yes | No |
| Find an anime from a screenshot (trace.moe) | Yes | Yes |
| Touch controls (brightness, volume, skip, hold for 2×) | Yes (swipes in full screen only; brightness darkens the picture), and keyboard shortcuts | Yes |
| Downloads | No | Yes |
| Tracking (AniList, MAL) | Yes, once set up | Yes |
| Import your AniList or MyAnimeList list (manga and anime) | Yes | No (what you import on the website syncs to it) |
| Extensions | Run on the server | Run on the phone |

## Social

| | Website | App |
|---|---|---|
| For you (recommendations), watch party invites | Yes | Yes |
| Opening a recommended manga | Opens the series | Opens the series (a search when its extension isn't on the phone) |
| Sent tab (what you shared, take back) | Yes | Yes |
| Sharing | Manga and anime, several at once, or a whole list | Manga (from its page, or several selected in the library) and anime (from its page) |
| Chat (Everyone and one to one), mute | Yes | Yes |
| Read receipts, typing | Yes | Yes |
| Reactions to recommendations | Yes | Yes |
| Comments on a series, Comments tab | Yes | Yes (without the "only my library" filter) |
| Watch parties, with a message and "remind me" | Yes | Yes |
| Profile pictures | Shown, open full size, download | Shown, open full size, save |
| Pictures in chat (send, paste, view, save) | Yes | Yes |
| Reactions to messages, emoji picker, :shortcodes: | Yes | Yes |
| The server's own emojis | Yes (admins add them from the picker or Settings → Account) | Yes (admins add them from the picker) |
| Polls | Yes (**Watch together** opens the winner and asks who to invite) | Yes (**Open the winner**) |
| Search in a chat, pinned messages | Yes | Yes |
| Planned watch parties | Yes | Yes |
| Guess the cover | Yes | Yes |
| Badges on profiles | Yes (yours also under Statistics) | Yes |
| Group chats, editing a sent message | Yes | Yes |
| Cover scoreboard, favorites on profiles | Yes | Yes |
| Guess the character, group pictures, a line about yourself | Yes | No |
| Drafts, the "New messages" line | Yes | Yes |
| Forwarding | Yes | Yes |
| Reply and mark as read from the notification | No | Yes |
| Bold, italic, struck out and spoilers in messages | Yes | Shows them |
| Groups of people who see only each other and the admins | Yes (admins set them on the admin page) | Yes (More → Admin) |
| View as: an admin tries out someone's rights | Yes (More → Admin → Accounts) | No |
| Extensions hidden from a group | Not listed, and they don't open | Not listed in Browse. One installed from someone's own repo still opens |
| Announcements from admins | Yes | Shows them; write them on the website |
| @mentions in Everyone | Yes | Yes |
| Delete your own message | Yes | Yes |
| Report a message or a person to the admins | Yes (admins see reports in Settings → Account) | Yes (admins: the flag at the top of Social) |
| Online status | Online on the website, in the app or both, or "Seen 5 min ago" | Online on the website, in the app or both, or "Seen 5 min ago" |
| Notifications | Web push, even with the site closed | At once while open, else every 15 minutes |
| No chat notices while you read or watch | Yes, the count waits on Social | Yes, told once you close the reader or player |

## Offline

The website keeps working without a connection in the browser that saved it: the site itself is kept by the browser
(every screen, saved on the first visit and after each update) and so are your library and downloaded chapters.
Open the same address in the same browser, or the installed icon, and read what you downloaded. Sources, sync and
Social need the server. The app works offline as Mihon does.

## Still different

- Kitsu, Shikimori, Bangumi and the other trackers are app-only.
- Page bookmarks are website-only.
- Anime downloads are app-only.
- Sharing a whole list at once is website-only.
