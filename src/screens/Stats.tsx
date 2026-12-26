import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badges } from '../components/Badges';
import { Icon, Spinner, TopBar } from '../components/ui';
import { Cover } from '../components/manga';
import { db, displayTitle, MangaStatus } from '../db';
import { animePath, episodeLabel } from '../lib/anime';
import { coverRef } from '../lib/images';
import { mangaPath } from '../lib/routes';
import { accountStore } from '../lib/account';
import { byGenre, habits, onThisDay, yearOfDays } from '../lib/days';
import { formatBytes, formatDuration } from '../lib/format';
import { libraryAnime, libraryManga, readHistory, shownNow, watchHistory } from '../lib/nsfw';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ margin: '8px 16px 16px' }}>
      <div className="list-header" style={{ padding: '8px 0' }}>
        {title}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, background: 'var(--surface-container)', borderRadius: 16, padding: 16 }}>
        {children}
      </div>
    </section>
  );
}

function Stat({ icon, value, label }: { icon: string; value: ReactNode; label: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 8, textAlign: 'center' }}>
      <Icon name={icon} style={{ color: 'var(--primary)' }} />
      <div style={{ fontSize: 20, fontWeight: 500 }}>{value}</div>
      <div className="muted small-text">{label}</div>
    </div>
  );
}

export default function Stats() {
  const { me } = accountStore.use();
  const data = useLiveQuery(async () => {
    const favs = await libraryManga();
    const ids = favs.map((m) => m.id);
    const chapters = await db.chapters.where('mangaId').anyOf(ids).toArray();
    const history = await readHistory();
    const downloads = await db.downloads.where('status').equals('done').count();
    const localChapters = chapters.filter((c) => c.mangaId.startsWith('0::')).length;
    const readTime = history.reduce((n, h) => n + h.timeRead, 0);
    const started = new Set(chapters.filter((c) => c.read).map((c) => c.mangaId));
    const completed = favs.filter((m) => (m.custom?.status ?? m.status) === MangaStatus.Completed).length;
    const sources = new Set(favs.map((m) => m.sourceId)).size;
    const est = await navigator.storage?.estimate?.();
    // anime
    const animeFavs = (await libraryAnime()).length;
    const shown = await shownNow();
    const episodes = (await db.episodes.toArray()).filter((e) => shown(e.animeId));
    const seen = episodes.filter((e) => e.seen);
    const watchTime = episodes.reduce((n, e) => n + (e.seen ? e.totalSeconds || e.lastSecondSeen : e.lastSecondSeen), 0) * 1000;
    const animeHistory = await watchHistory();
    const activity = activityOf(
      history.map((h) => h.lastRead),
      animeHistory.map((h) => h.lastWatched),
    );
    const times = [...history.map((h) => h.lastRead), ...animeHistory.map((h) => h.lastWatched)];
    const opened = new Map<string, number>();
    for (const id of [...history.map((h) => h.mangaId), ...animeHistory.map((h) => h.animeId)]) opened.set(id, (opened.get(id) ?? 0) + 1);
    const known = [...(await db.manga.bulkGet([...opened.keys()])), ...(await db.anime.bulkGet([...opened.keys()]))];
    return {
      genres: byGenre(known.flatMap((s) => (s ? [{ genres: ('custom' in s && s.custom?.genres) || s.genres || [], n: opened.get(s.id)! }] : []))).slice(0, 10),
      year: yearOfDays(times),
      habits: habits(times),
      longest: Math.max(0, ...history.map((h) => h.timeRead)),
      library: favs.length,
      completed,
      started: started.size,
      sources,
      total: chapters.length,
      read: chapters.filter((c) => c.read).length,
      bookmarked: chapters.filter((c) => c.bookmark).length,
      downloaded: downloads + localChapters,
      readTime,
      storage: est?.usage ?? 0,
      animeFavs,
      episodesSeen: seen.length,
      watchTime,
      activity,
    };
  }, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Statistics" />
      {!data ? (
        <Spinner />
      ) : (
        <div className="narrow">
          <Link to="/more/wrapped" className="wrapped-link">
            <Icon name="celebration" />
            <span>
              <b>Your {new Date().getFullYear()}</b>
              <span className="small-text">Your year of reading and watching, with a picture to share</span>
            </span>
            <Icon name="chevron_right" />
          </Link>
          <Link to="/more/wrapped?week=0" className="wrapped-link plain">
            <Icon name="calendar_view_week" />
            <span>
              <b>Your week</b>
              <span className="small-text">What you read and watched since Monday</span>
            </span>
            <Icon name="chevron_right" />
          </Link>
          <Card title="Overview">
            <Stat icon="collections_bookmark" value={data.library} label="In library" />
            <Stat icon="schedule" value={formatDuration(data.readTime)} label="Read duration" />
            <Stat icon="storage" value={formatBytes(data.storage)} label="Storage used" />
          </Card>
          <Card title="Activity">
            <Stat icon="local_fire_department" value={daysText(data.activity.streak)} label="Current streak" />
            <Stat icon="emoji_events" value={daysText(data.activity.longest)} label="Longest streak" />
            <Stat icon="menu_book" value={data.activity.weeks[data.activity.weeks.length - 1].chapters} label="Chapters this week" />
            <Stat icon="movie" value={data.activity.weeks[data.activity.weeks.length - 1].episodes} label="Episodes this week" />
          </Card>
          <Weeks weeks={data.activity.weeks} />
          <Year weeks={data.year} />
          {data.habits.best && <Habits {...data.habits} longest={data.longest} />}
          {data.genres.length > 1 && <Genres list={data.genres} />}
          <OnThisDay />
          {me && (
            <div style={{ margin: '0 16px' }}>
              <Badges personId={me.id} mine />
            </div>
          )}
          <Card title="Titles">
            <Stat icon="local_library" value={data.started} label="Started" />
            <Stat icon="done_all" value={data.completed} label="Completed" />
            <Stat icon="extension" value={data.sources} label="Sources" />
          </Card>
          <Card title="Chapters">
            <Stat icon="menu_book" value={data.total} label="Total" />
            <Stat icon="check" value={data.read} label="Read" />
            <Stat icon="bookmark" value={data.bookmarked} label="Bookmarked" />
            <Stat icon="download_done" value={data.downloaded} label="Downloaded" />
          </Card>
          <Card title="Anime">
            <Stat icon="video_library" value={data.animeFavs} label="In library" />
            <Stat icon="check" value={data.episodesSeen} label="Episodes watched" />
            <Stat icon="schedule" value={formatDuration(data.watchTime)} label="Watch time" />
          </Card>
        </div>
      )}
    </div>
  );
}

const DAY = 86_400_000;
const WEEKS = 12;
const dayOf = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / DAY);
const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

interface Week {
  start: number; // ms, Monday 00:00 local
  chapters: number;
  episodes: number;
}

/**
 * Reading and watching by week (each chapter or episode counts in the week it was last opened), and streaks:
 * days in a row with any of either.
 */
function activityOf(read: number[], watched: number[]) {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime();
  const weeks: Week[] = Array.from({ length: WEEKS }, (_, i) => ({ start: monday - (WEEKS - 1 - i) * 7 * DAY, chapters: 0, episodes: 0 }));
  const place = (t: number, key: 'chapters' | 'episodes') => {
    const i = Math.floor((t - weeks[0].start) / (7 * DAY));
    if (i >= 0 && i < WEEKS) weeks[i][key]++;
  };
  read.forEach((t) => place(t, 'chapters'));
  watched.forEach((t) => place(t, 'episodes'));

  const days = new Set([...read, ...watched].filter((t) => t > 0).map(dayOf));
  const today = dayOf(Date.now());
  // today not done yet doesn't break the streak
  let streak = 0;
  for (let d = days.has(today) ? today : today - 1; days.has(d); d--) streak++;
  let longest = 0;
  for (const d of days) {
    if (days.has(d - 1)) continue;
    let n = 1;
    while (days.has(d + n)) n++;
    longest = Math.max(longest, n);
  }
  return { weeks, streak, longest };
}

function Weeks({ weeks }: { weeks: Week[] }) {
  const max = Math.max(1, ...weeks.map((w) => w.chapters + w.episodes));
  return (
    <section style={{ margin: '0 16px 16px' }}>
      <div style={{ background: 'var(--surface-container)', borderRadius: 16, padding: 16 }}>
        <div className="muted small-text" style={{ marginBottom: 8 }}>
          Last {WEEKS} weeks: <span style={{ color: 'var(--primary)' }}>chapters</span> and <span style={{ color: 'var(--tertiary)' }}>episodes</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 96 }} role="img" aria-label="Chapters and episodes per week">
          {weeks.map((w) => (
            <div
              key={w.start}
              title={`Week of ${new Date(w.start).toLocaleDateString()}: ${w.chapters} chapters, ${w.episodes} episodes`}
              style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%', gap: 2 }}
            >
              {w.episodes > 0 && <div style={{ height: `${(w.episodes / max) * 100}%`, background: 'var(--tertiary)', borderRadius: 4 }} />}
              {w.chapters > 0 && <div style={{ height: `${(w.chapters / max) * 100}%`, background: 'var(--primary)', borderRadius: 4 }} />}
              {w.chapters + w.episodes === 0 && <div style={{ height: 2, background: 'var(--outline-variant)', borderRadius: 1 }} />}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** What you read and watch most, by genre: a bar each. */
function Genres({ list }: { list: ReturnType<typeof byGenre> }) {
  return (
    <section style={{ margin: '0 16px 16px' }}>
      <div className="year-days">
        <b>Mostly {list[0].name}</b>
        <ol className="genre-bars">
          {list.map((g) => (
            <li key={g.name}>
              <span>{g.name}</span>
              <i style={{ width: `${(g.n / list[0].n) * 100}%` }} />
              <b>{g.n.toLocaleString()}</b>
            </li>
          ))}
        </ol>
        <div className="muted small-text">Chapters and episodes opened, by the genres of their series. One series counts in each of its genres.</div>
      </div>
    </section>
  );
}

/** A year at a glance: one square a day, darker the more was opened on it. */
function Year({ weeks }: { weeks: { at: number; n: number }[][] }) {
  const days = weeks.flat();
  const busy = days.filter((d) => d.n);
  const max = Math.max(1, ...days.map((d) => d.n));
  const level = (n: number) => (n ? Math.max(1, Math.ceil((n / max) * 4)) : 0);
  const most = busy.reduce<{ at: number; n: number } | null>((a, b) => (a && a.n >= b.n ? a : b), null);
  const date = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  const text = `${busy.length} day${busy.length === 1 ? '' : 's'} with something read or watched${most ? `, the most on ${date(most.at)}: ${most.n}` : ''}`;
  return (
    <section style={{ margin: '0 16px 16px' }}>
      <div className="year-days">
        <div className="muted small-text">The last year, day by day</div>
        {/* the newest weeks are in view on a phone */}
        <div className="year-scroll" ref={(el) => void (el && (el.scrollLeft = el.scrollWidth))}>
          <div className="year-grid" role="img" aria-label={text}>
            {weeks.map((w, i) => {
              const first = w.find((d) => new Date(d.at).getDate() === 1);
              return (
                <div key={w[0].at}>
                  <span>{first && i < weeks.length - 1 ? new Date(first.at).toLocaleDateString([], { month: 'short' }) : ''}</span>
                  {w.map((d) => (
                    <i key={d.at} data-level={level(d.n)} title={`${date(d.at)}: ${d.n || 'nothing'}`} />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        <div className="muted small-text">{text}. Each chapter or episode counts on the day it was last opened.</div>
      </div>
    </section>
  );
}

/** At what time of the day and on which days of the week you read and watch. */
function Habits({ hours, weekdays, hour, weekday, best, longest }: ReturnType<typeof habits> & { longest: number }) {
  // a Monday, for the names of the days in your language
  const day = (i: number, style: 'long' | 'narrow') => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: style });
  const clock = (h: number) => new Date(2024, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
  const bars = (list: number[], label: (i: number) => string, under: (i: number) => string, text: string) => {
    const max = Math.max(1, ...list);
    return (
      <div className="habit-bars" role="img" aria-label={text}>
        {list.map((n, i) => (
          <div key={i} title={`${label(i)}: ${n}`}>
            <i className={n === max ? 'most' : undefined} style={{ height: `${n ? Math.max(4, (n / max) * 100) : 0}%` }} />
            <span>{under(i)}</span>
          </div>
        ))}
      </div>
    );
  };
  return (
    <section style={{ margin: '0 16px 16px' }}>
      <div className="year-days">
        <b>
          Mostly around {clock(hour)}, and on a {day(weekday, 'long')}
        </b>
        <div className="habits">
          {bars(hours, clock, (i) => (i % 6 ? '' : clock(i)), `By hour: most around ${clock(hour)}`)}
          {bars(weekdays, (i) => day(i, 'long'), (i) => day(i, 'narrow'), `By day of the week: most on ${day(weekday, 'long')}`)}
        </div>
        <div className="muted small-text">
          Your busiest day was {new Date(best!.at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}, with {best!.n} chapters and episodes.
          {longest > 60e3 && ` The longest you spent on one chapter: ${formatDuration(longest)}.`}
        </div>
      </div>
    </section>
  );
}

/** What you were reading and watching on this date before. */
export function OnThisDay() {
  const found = useLiveQuery(async () => {
    const all = [
      ...(await readHistory()).map((h) => ({ at: h.lastRead, kind: 'manga' as const, series: h.mangaId, item: h.chapterId })),
      ...(await watchHistory()).map((h) => ({ at: h.lastWatched, kind: 'anime' as const, series: h.animeId, item: h.episodeId })),
    ];
    const out = [];
    for (const g of onThisDay(all).slice(0, 2)) {
      const rows = [];
      const seen = new Set<string>();
      for (const x of g.items) {
        if (seen.has(x.series) || rows.length === 5) continue;
        seen.add(x.series);
        const n = g.items.filter((y) => y.series === x.series).length;
        if (x.kind === 'manga') {
          const [m, c] = [await db.manga.get(x.series), await db.chapters.get(x.item)];
          if (m) rows.push({ key: x.series, title: displayTitle(m), cover: coverRef(m), to: mangaPath(m.id), sub: n > 1 ? `${n} chapters` : (c?.name ?? 'A chapter') });
        } else {
          const [a, e] = [await db.anime.get(x.series), await db.episodes.get(x.item)];
          if (a) rows.push({ key: x.series, title: a.title, cover: a.thumbnailUrl, to: animePath(a.id), sub: n > 1 ? `${n} episodes` : e ? episodeLabel(e) : 'An episode' });
        }
      }
      if (rows.length) out.push({ ago: g.ago, rows });
    }
    return out;
  }, []);
  if (!found?.length) return null;
  return (
    <section>
      {found.map((g) => (
        <div key={g.ago}>
          <div className="list-header">{g.ago} today</div>
          {g.rows.map((r) => (
            <Link key={r.key} to={r.to} className="row share-row entry-row">
              <Cover src={r.cover} className="cover share-cover" />
              <span className="body">
                <span className="primary-text">{r.title}</span>
                <span className="secondary-text small-text">{r.sub}</span>
              </span>
            </Link>
          ))}
        </div>
      ))}
    </section>
  );
}
