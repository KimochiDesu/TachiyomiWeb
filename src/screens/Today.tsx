// More → Today: where you stopped, what's new, what comes out today, and whose birthday it is, on one page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Icon, Spinner, TopBar } from '../components/ui';
import { db, displayTitle } from '../db';
import { accountStore } from '../lib/account';
import { animePath, episodeLabel, nextEpisode, watchPath } from '../lib/anime';
import { loadUpcoming, nextRelease, startOfDay, type Upcoming } from '../lib/calendar';
import { formatTime } from '../lib/format';
import { coverRef } from '../lib/images';
import { getMangaChapters, nextUnread } from '../lib/library';
import { mangaPath, readerPath } from '../lib/routes';
import { Birthdays } from './Calendar';
import { OnThisDay } from './Stats';
import { libraryManga, readHistory, shownNow, watchHistory } from '../lib/nsfw';

interface Item {
  key: string;
  title: string;
  cover?: string;
  sub: string;
  to: string;
  /** when it was opened or found */
  at: number;
}
const DAY = 864e5;

/** The next chapter or episode of the four series you opened last. */
async function goOn(): Promise<Item[]> {
  const out: Item[] = [];
  const last = new Map<string, { kind: 'manga' | 'anime'; at: number }>();
  for (const h of await readHistory()) last.set(h.mangaId, { kind: 'manga', at: Math.max(h.lastRead, last.get(h.mangaId)?.at ?? 0) });
  for (const h of await watchHistory()) last.set(h.animeId, { kind: 'anime', at: Math.max(h.lastWatched, last.get(h.animeId)?.at ?? 0) });
  for (const [id, { kind, at }] of [...last].sort((a, b) => b[1].at - a[1].at)) {
    if (out.length === 4) break;
    if (kind === 'manga') {
      const m = await db.manga.get(id);
      const c = m && nextUnread(m, await getMangaChapters(m));
      if (m && c) out.push({ key: id, title: displayTitle(m), cover: coverRef(m), sub: c.name, to: readerPath(c.id), at });
    } else {
      const a = await db.anime.get(id);
      const e = a && nextEpisode(await db.episodes.where('animeId').equals(id).toArray());
      if (a && e) out.push({ key: id, title: a.title, cover: a.thumbnailUrl, sub: episodeLabel(e), to: watchPath(e.id), at });
    }
  }
  return out;
}

/** What was found for your library in the last day, a line for each series. */
async function fresh(): Promise<Item[]> {
  const since = Date.now() - DAY;
  const out = new Map<string, Item & { n: number }>();
  const add = (id: string, x: Omit<Item, 'key'>, what: string) => {
    const n = (out.get(id)?.n ?? 0) + 1;
    out.set(id, { ...x, key: id, n, sub: n > 1 ? `${n} new ${what}s` : x.sub });
  };
  const owner = new Map<string, string>();
  for (const m of await libraryManga()) for (const id of [m.id, ...(m.merged ?? [])]) owner.set(id, m.id);
  for (const c of await db.chapters.where('dateFetch').above(since).toArray()) {
    const m = await db.manga.get(owner.get(c.mangaId) ?? '');
    // all of a series that was only just added is new, and isn't news
    if (m && !c.read && c.dateFetch > m.dateAdded + 60e3) add(m.id, { title: displayTitle(m), cover: coverRef(m), sub: c.name, to: mangaPath(m.id), at: c.dateFetch }, 'chapter');
  }
  const shown = await shownNow();
  for (const e of await db.episodes.where('dateFetch').above(since).toArray()) {
    const a = await db.anime.get(e.animeId);
    if (a?.favorite && shown(a.id) && !e.seen && e.dateFetch > a.dateAdded + 60e3) add(a.id, { title: a.title, cover: a.thumbnailUrl, sub: episodeLabel(e), to: animePath(a.id), at: e.dateFetch }, 'episode');
  }
  return [...out.values()].sort((a, b) => b.at - a.at);
}

function outToday(list: Upcoming[]): Item[] {
  const today = startOfDay(Date.now());
  return list
    .flatMap((u): Item[] => {
      const x = u.exact?.find((e) => startOfDay(e.at) === today);
      if (!x && nextRelease(u) !== today) return [];
      const sub = x ? `Episode ${x.episode} ${x.at > Date.now() ? 'airs' : 'aired'} at ${formatTime(x.at)}` : `Probably a new ${u.kind === 'anime' ? 'episode' : 'chapter'}`;
      return [{ key: u.id, title: u.title, cover: u.cover, sub, to: u.kind === 'anime' ? animePath(u.id) : mangaPath(u.id), at: x?.at ?? Infinity }];
    })
    .sort((a, b) => a.at - b.at);
}

function Section({ title, items, icon, max = 6, more }: { title: string; items: Item[]; icon?: string; max?: number; more?: string }) {
  if (!items.length) return null;
  return (
    <section>
      <div className="list-header">{title}</div>
      {items.slice(0, max).map((x) => (
        <Link key={x.key} to={x.to} className="row share-row entry-row">
          <Cover src={x.cover} className="cover share-cover" />
          <span className="body">
            <span className="primary-text">{x.title}</span>
            <span className="secondary-text small-text wrap">{x.sub}</span>
          </span>
          {icon && <Icon name={icon} style={{ color: 'var(--primary)' }} />}
        </Link>
      ))}
      {items.length > max && more && (
        <Link to={more} className="btn text">
          {items.length - max} more
        </Link>
      )}
    </section>
  );
}

export default function Today() {
  const { me } = accountStore.use();
  const [data, setData] = useState<{ on: Item[]; fresh: Item[]; out: Item[] } | null>(null);
  useEffect(() => {
    void Promise.all([goOn(), fresh(), loadUpcoming().catch(() => [])]).then(([on, f, u]) => setData({ on, fresh: f, out: outToday(u) }));
  }, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Today" subtitle={new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} />
      <div className="narrow">
        {!data ? (
          <Spinner />
        ) : (
          <>
            <Section title="Go on with" items={data.on} icon="play_arrow" />
            <Section title="New since yesterday" items={data.fresh} more="/updates" />
            <Section title="Out today" items={data.out} more="/updates/calendar" />
            {!data.on.length && !data.fresh.length && !data.out.length && <p className="muted center">Nothing new today. Add a few series to your library and this fills up.</p>}
            <Birthdays />
            {me && (
              <Link to="/social?tab=games" className="row">
                <Icon name="today" className="lead" style={{ color: 'var(--primary)' }} />
                <span className="body">
                  <span className="primary-text">Cover of the day</span>
                </span>
                <Icon name="chevron_right" className="muted" />
              </Link>
            )}
            <OnThisDay />
          </>
        )}
      </div>
    </div>
  );
}
