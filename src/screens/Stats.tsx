import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badges } from '../components/Badges';
import { Icon, Spinner, TopBar } from '../components/ui';
import { db, MangaStatus } from '../db';
import { accountStore } from '../lib/account';
import { formatBytes, formatDuration } from '../lib/format';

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
    const favs = await db.manga.where('favorite').equals(1).toArray();
    const ids = favs.map((m) => m.id);
    const chapters = await db.chapters.where('mangaId').anyOf(ids).toArray();
    const history = await db.history.toArray();
    const downloads = await db.downloads.where('status').equals('done').count();
    const localChapters = chapters.filter((c) => c.mangaId.startsWith('0::')).length;
    const readTime = history.reduce((n, h) => n + h.timeRead, 0);
    const started = new Set(chapters.filter((c) => c.read).map((c) => c.mangaId));
    const completed = favs.filter((m) => (m.custom?.status ?? m.status) === MangaStatus.Completed).length;
    const sources = new Set(favs.map((m) => m.sourceId)).size;
    const est = await navigator.storage?.estimate?.();
    // anime
    const animeFavs = await db.anime.where('favorite').equals(1).count();
    const episodes = await db.episodes.toArray();
    const seen = episodes.filter((e) => e.seen);
    const watchTime = episodes.reduce((n, e) => n + (e.seen ? e.totalSeconds || e.lastSecondSeen : e.lastSecondSeen), 0) * 1000;
    const animeHistory = await db.animeHistory.toArray();
    const activity = activityOf(
      history.map((h) => h.lastRead),
      animeHistory.map((h) => h.lastWatched),
    );
    return {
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
