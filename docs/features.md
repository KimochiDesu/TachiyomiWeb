# Everything it does

Back to the [README](../README.md). [What the website and the app each have](web-vs-app.md), side by side.

## Your library

- **A website** in the style of Tachiyomi: library, updates, history, a paged and webtoon reader (with zoom and keyboard
  shortcuts, and it skips other scanlators' versions of the chapter you just read), downloads, categories, saved
  searches, a feed, and **See recommendations** (from AniList, MangaUpdates and MyAnimeList, as in the app). It installs as an app from the browser too.
- **Your library** on the website: filter by **tags** (only these, or none of these), jump to a letter **A to Z**, take back
  a removal with **Undo**, and keep what you want next in **Up next**, in your own order (More → Up next).
  Hold Shift and click to select a whole range, see a series' new chapters or episodes of a day as one row in **Updates** (press it to open them; in the app too), and pick from what you **searched
  before** in the search of all sources.
- **Go on here** on the website: what you had open on another device a little while ago is offered in your library, at the
  page you were on.
- **Today** (More, on the website and in the app): where you stopped, what's new since yesterday and what comes out today,
  on one page; on the website also whose birthday it is.
- **Quick search** (Ctrl+K on the website; More → Search everything on both): your library, pages, settings and people from one
  box, or your sources for what you typed.
- **Categories that fill themselves** (Edit categories → Fills itself, on the website): by genre and status, such as
  every finished comedy without horror. Series join and leave on their own, and the app sees the same categories.
- **NSFW filter** (on the website and in the app): tag a category as NSFW under Categories, and its series are gone from
  your library, history, updates, Today, statistics, widgets and notifications. To see them, hold the
  logo at the top of More: then only those show, with their own history, until you hold it again or close the tab or the
  app. Nothing in the menus gives it away. What you only read, without adding it to your library, is
  hidden too when it comes from a site whose series in your library are all tagged, or when its genre is hentai. Tags are your own; admins can also tag a whole
  extension for everyone (Browse → Extensions, on the website).
- **Open on your phone** (⋮ on a series, on the website): the app goes to that series the next time you open it, once, or
  right away if it's open. When it's closed you get a notification to tap. A phone's browser with the site open works too.
- **What can I finish?** (More, on the website): say how much time you have and see the series that fit, at your own
  reading speed. **Left behind** next to it lists what you began and stopped opening, and **Pick for me** chooses for you.
- **Journal** and **Library check-up** (More, on the website): what you began and finished, month by month; and which of
  your manga miss chapters, went quiet or have nothing to read, with a search on your other sources.
- **Time left**: "about 6 hours to finish" on each series on the website, from the time your last chapters took and how
  long its episodes are.

## Reading

- **Manga in pages, manhwa as a long strip**, by itself, on the website and in the app: told by a series' tags, its source,
  or the shape of its pages. A reading mode you choose for a series stays, and Settings → Reader turns this off.
- **Reader tools** on the website: crop the empty borders of pages, auto-scroll (or auto page turn) at your own speed,
  and tap **This page** to bookmark it, save or share the picture, or send it straight to a Social chat. Bookmarked
  pages are kept together under More → Page bookmarks, on all your devices. **All pages** shows the whole chapter as small
  pictures to jump by, and **Warm light** (Custom filter) is easier on the eyes at night. On the website the time and
  your battery can stay in the corner, **Data saver** sends smaller pages (always, or only on mobile data), and you can
  choose **your own shortcuts** for the reader and the player (all in Settings → Reader). A **list of the chapters** opens
  while you read, the page number can say how much **time is left** in the chapter, double pages can be moved by one, and
  after the last chapter it says when the next one probably comes. Pages that failed load again by themselves when your
  connection is back, and at the end of a chapter **Talk about this chapter** opens its comments, covered for whoever
  hasn't read that far.
- **Find on another source**: when a chapter or episode won't load, look for the same series on your other sources,
  see which of them have that chapter or episode, and read or watch it there once, or move the library entry there for
  good. On the website and in the app.
- **Ready for a trip** (More, on the website and in the app): say how long you're away and it downloads enough chapters for that. **What
  takes the space** (Settings → Downloads) lists downloaded chapters by series, to delete what you've read.
- **The next chapters on this device** (Settings → Downloads, on the website): while you read, the next 1 to 10 chapters are
  downloaded ahead. **Download only on Wi-Fi** makes downloads wait on mobile data (in Chrome on Android, the browser that
  says which connection it uses).

## Light novels

- On the website and in the app: **LNReader's plugins**, beside manga and anime in Library, Updates, History and Browse. An admin adds
  a plugin list and installs plugins on the website (Browse → Novels → Extensions); they run on the server, so the app
  needs nothing installed and has them right away.
- In the Library, the **Manga ⇄** button beside the title switches to novels; so does tapping **Library** again.
- **A reader for text**: five color themes, size, line space, margins, book or plain letters, straight edges, and it
  **reads aloud** with your device's voice, chapter after chapter.
- It remembers how far you are in a chapter as a percent, and goes on there on your other devices. Bookmarks, downloads,
  categories, **Find on another source**, migration and comments work as they do for manga.
- Downloaded chapters keep their text; pictures in them need a connection.

## Your own books

- **EPUB and PDF** (also CBZ and ZIP): **Add a book** in the library's ⋮ menu, on the website and in the app. In the app also
  **Open with** or **Share** from your files.
- An EPUB with a story is split into its own chapters and opens in the reader for text; a PDF or an EPUB of pictures opens in the
  page reader.
- **EPUB and PDF books you add on the website are kept on your server too**, so your app and your other browsers get them the next time
  they open. Other people on the server don't see them unless you share one. Deleting one on the website takes it off the server; devices that have it keep theirs.
- **Share a book** with someone on your server: Share on its page. They get it in Social and choose **Add to my library**; it's then their own
  copy, on their devices and in their space, and stays when you delete yours. The server keeps the file once.
- **The server's owner decides how much and where**: More → Admin → People's books sets the space each person has (500 MB at first, 0
  for none), and `BOOKS_DIR` the folder or disk ([setup](setup.md)). What isn't taken stays in the browser.
- CBZ and ZIP files, pictures, and books you add in the app stay on that device. Your place in a book isn't shared between devices.
- Books with text are with the **novels** in the Library, PDFs and books of pictures with the manga.
- On the website, clearing the browser's data for the site removes them, and Safari may do so after a week without a
  visit unless the site is on the home screen: keep the originals.
- Books locked by a shop (DRM) or with a password can't be opened.

## Anime

- **Anime** (since 1.2.0): Aniyomi anime extensions, with an anime library (categories, filters, sorting, Continue
  watching), new episodes in Updates, history and a player (MP4 and HLS, servers and qualities, subtitles with your
  own size, colour and timing, skip intro for every show through AniSkip, autoplay of the next episode, on the website your
  own subtitle files (SRT, ASS, VTT, TTML, SAMI, SBV and text SUB; those an admin adds are saved for everyone, in the app
  too; **Auto-sync** lines up ones that come too early or late with the video), and picture-in-picture
  (with the subtitles in Chrome and Edge)
  and casting to a TV with Chromecast or AirPlay; the app casts to a Chromecast too, with the video coming from your server; the subtitles, your own files too, can be changed while it plays there). Updates,
  History and Browse have a Manga | Anime switch; in the app one button by the Library title switches all four. Search all anime sources at once, find an anime from a screenshot (the picture goes to
  [trace.moe](https://trace.moe), which names the show, episode and moment), or move a show to
  another source. On the website they run on the server; in the Android app they run on the phone, with downloads,
  background checks for new episodes and AniList/MyAnimeList tracking. Both players have touch controls: swipe up or
  down on the left for brightness and on the right for volume (on the website in full screen, where brightness darkens
  the picture), double-tap a side to skip 10 seconds, hold for double speed. The anime library syncs between both.
- **Local**: your own shows and films from a folder on the server, as an anime source on the website and in the app. Nothing to
  install: make the folder and put videos in it ([setup](setup.md#your-own-videos)). MKV
  files play too, with the languages and subtitles inside: the server converts what a browser can't play.
  Admins add and remove videos on the Admin page. Library, history,
  watching together and casting work as for any show. Everyone on the server sees it, unless an admin hides it from a group.
- **In the player** on the website: **Lines** lists everything that's said, to search and jump to, **Repeat** plays a part
  or a line again and again, **Sound** goes up to 300% and makes quiet voices clearer (not in Safari), and **Picture**
  changes brightness, contrast and color and cuts off black bars. **Skip openings** leaves openings and endings out by
  themselves (also in the app), at the credits a button goes to the **next episode**, and **When would I be done?** in an anime's menu says when you'd finish it.
- **Phone remote** (More → Remote, on the website and in the app): play, pause and skip what's playing in your browser on another
  screen. **Glow around it** (Picture) puts the video's colors softly around it, **Songs** on a show's page lists its openings
  and endings, and episodes that are **filler or recap** say so (those two also in the app).
- **This season's anime** (Anime → calendar button; in the app, also under ⋮ in the anime library): everything airing this season, or any other, with
  scores, studios, trailers and the next episode's time. What's in your library is marked, and the rest is one tap from a
  search in your sources. A series' own page shows its trailer, its characters and who voices them, and when the next
  episode airs. On the website, tap a character to read about them (spoilers stay covered) or a voice for their other
  roles. On both, see the **watch or reading order** of a series with its sequels and films, and ask to be **told when an
  episode airs**, also for anime that isn't in your library. When a manga you read **gets an anime**, you hear about that too. The player
  remembers the speed of each show. The server asks AniList for the title only; a trailer loads from YouTube once you open it.

## Finding something new

- **Find by mood** (Browse, on the website): pick up to five things, such as calm and healing, time travel or found
  family, and get the series that have all of them. Tap an author's or a studio's name for everything else they made.
- **Charts** (Browse, on the website): what's trending, coming soon, highest rated and best known, also of any year back to
  1960, **hidden gems** few people know, and what's **short and finished**, for manga and anime. **Made for you** picks
  from what people recommend for the series you open most, and says which of them led to it.
- **On a series' page**: **Reviews** from AniList (also in the app), with the spoilers their writers marked kept covered, and
  for anime **If you liked this**, what people who liked it recommend.
- **Blind date** (Browse, on the website): a story without its name and cover; say yes to find out what it is. **Compare two
  series** (More) puts two of them side by side.
- **Authors you follow** (More, on the website and in the app): follow an author, and hear when AniList lists something new of theirs
  (tap an author's name on a series' page, or **More by the author** in the app, then Follow).
- **Sequels** (More → Sequels, on the website and in the app): the new seasons, sequels, side stories and spin-offs of what you
  finished that aren't in your library, with a notification when there's a new one or an announced one starts. The server
  looks up the titles people finished on AniList once a week.

## New chapters and episodes

- **New chapters, found for you**: the server checks everyone's library on its own and can send notifications. Set
  **quiet hours** and nothing comes at night, then one summary (Settings → Library, on the website; the app follows them).
- **Release calendar** (Updates → calendar button, on the website and in the app): when each series in your library will
  likely have its next chapter or episode, guessed from how often it has come out. On the website, anime show the exact day
  and time they air, from AniList, and the characters from your library whose birthday it is, and the button at the top
  saves the coming dates as a file for your calendar app.

## Your reading and watching

- **Your year** (Statistics → Your year): the chapters and episodes of a year, the time, your longest streak, busiest month
  and top series, with a picture of it to save or send in Social. Leave any series out of the picture first. Each
  chapter or episode counts once, in the year you last opened it.
- **When you read** (Statistics, on the website and in the app): your hours, your days of the week and your busiest day, and **Genres**,
  what you read and watch most. **Your week** is a small summary of what you read and watched this week.
- **Tracking** with AniList and MyAnimeList on the website: link a series once and the chapters you read and episodes
  you watch update your list (see [Tracking](setup.md#tracking-anilist-and-myanimelist)).

## Looks

- **Your bar** (Settings → Appearance, on the website): choose which pages the bar has and in which order, and which one the
  site opens with.
- **Your own color**: make a whole theme from any color, and series pages take the color of their cover (Settings →
  Appearance, on the website).
- **TV mode** for the sofa: everything bigger, moved around with a remote, the arrow keys or a gamepad (Settings →
  Appearance, on the website).
- **What's new** (More, on the website): the news as a list, with a short tour if you want one. It never opens by itself.

## Social

- **Social**: share series and anime with other people on your server, see who's online and whether that's on the website, in the app or both, chat, and watch an episode
  together in a watch party (play, pause and seek reach everyone in it, on the website and in the app).
  Every series and anime page has **Comments** shared by everyone on your server: one thread per series, whichever
  source you read it from, with replies, reactions, @mentions, spoiler tags, editing, and reports. Replies and
  mentions notify you, and the notification opens the series with its comments. People delete their own comments;
  admins can delete any. On the website and in the Android app. Social's **Comments**
  tab lists the newest comments on every series (on the website also only on the ones in your library).
  Recommendations, messages and watch party invites come as notifications (web push on the website, Android
  notifications in the app, Windows notifications in the Windows app while it runs), and any conversation can be muted, on either side, without losing its messages.
  While you read or watch, none of it shows: the app tells you once you close the reader or player, the website keeps the
  count on Social. Only watch parties you planned or asked to be reminded of still come, and the chat of a party you're in.
  Read receipts, typing, Like / Added it on recommendations, profiles with downloadable pictures, a personal
  note on anyone's profile that only you see (also shown on the admin page), and reports
  of messages or people that go to the server's admins. The chat works like Discord's: pictures (pasted or
  attached), replies to a message, reactions with any emoji, an emoji picker and `:shortcodes:`, the server's own
  emojis that admins add, polls (when an anime wins, open it and watch it together), and @mentions in Everyone and groups. Make **group chats**
  with the people you choose, and edit a message after sending it (Up in the empty box edits your last one). Search a chat for words, links or
  pictures, and pin what matters. Plan a watch party for a day and time: people say whether they're coming, and those going
  are reminded. Play **Guess the cover**: a blurred cover from someone's library (never saying whose; adult series are
  left out) that gets clearer until someone writes its title, with a scoreboard. Profiles show **badges**, such as 1,000 chapters read or 30
  days in a row, and up to six favorite series. Admins can put an announcement on every page until each person closes it.
  The app has all of this too; only writing an announcement is done on the website. On the website you can also play
  **Guess the character** and the **Cover of the day** (Social → Games: the same cover for everyone, six tries, a streak
  to keep), write a line about yourself, give a group a picture, and find your
  unsent drafts and where you stopped reading in each chat. Conversations show a line between days, and the time under the
  last of a run of messages (the others on hover). The sender's picture is beside that last message, in the app too. Select words you typed to make them bold, italic, struck out or a
  spoiler; the app shows those too, and it also keeps your drafts and marks where the new messages begin. **Forward** a
  message to other chats, on the website and in the app. The app's chat notifications have **Reply** and **Mark as read**,
  so you can answer without opening it.

## The Android app

- **An Android app** (Tachiyomi with your server as its sync): offline
  reading and downloads on the phone, and the same library, reading progress, history, saved searches and feed as the
  website. It installs your server's extensions for you.
- **Out today widget** for the Android home screen: the episodes that come out today, with a countdown to the next one.
- **Continue widget** for the Android home screen: the chapters and episodes you stopped in, or the next ones; a tap goes
  straight there.
- **More widgets**: This week (a strip for each of the next seven days), New for you (cards of what has new chapters or
  episodes, to flick through), Up next (your own list) and Streak (days in a row, and the last weeks as dots). All of
  them take the phone's colors, light or dark, fit any size from a small square to a whole page, and show nothing while
  the app is locked with a fingerprint or PIN.

## Accounts and the server

- **Real Tachiyomi extensions**, run by the server from the extension repos you add, shared by everyone on it.
- **Accounts**: everyone on the server has their own library; admins add people, or send an **invite link** that
  lets someone make their own account (the page also gives the server address and links to the Android and Windows apps).
- **Groups of people** (More → Admin): put people in groups you name, and each group sees only its own people and the
  admins, in Social, chat, comments and scores, with an Everyone chat of its own. An invite link can put someone straight in
  one. You can also **hide extensions from a group**: its people don't see or open them, while the admins still have all. The app
  leaves them out too, but someone who installs one from a repo of their own can still open what they have from it.
- **View as** (More → Admin → Accounts, the eye, on the website): an admin sees the site with someone's rights, to check
  what they can see and do: no admin pages, and only their group's people and extensions. The library and chats stay the
  admin's own, Social is only for looking meanwhile, and a bar at the top goes back.
- **An admin page** (More → Admin, on the website and in the app): accounts and who's online, the extension runner, sources that failed today, storage,
  backups, invite links, and **extension updates** that the server installs by itself. Once a day the server also opens a
  chapter or episode from each source people use, and tells the admins when a source **stops working**.
- **Report a problem** (More, on the website and in the app): people write what went wrong and a debug report goes with it
  (versions, settings, the last errors or the app's log), without passwords, keys and email addresses. Admins get a
  notification and find it on the admin page, to read or download; anyone can also save it as a file.
- **Your data stays with you**: everything lives in one folder on your server, backed up every night, to a second
  disk too if you give it one.
- Backups are compatible with Mihon and Tachiyomi (`.tachibk`), so you can bring your library along.
