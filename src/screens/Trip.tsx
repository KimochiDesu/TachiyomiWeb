// More → Ready for a trip: enough chapters on this device for a journey without a connection.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cover } from '../components/manga';
import { CheckRow, Empty, Icon, Spinner, TopBar } from '../components/ui';
import { db, displayTitle, type Chapter } from '../db';
import { withoutDuplicates } from '../lib/chapterVersions';
import { enqueueDownloads } from '../lib/downloads';
import { coverRef } from '../lib/images';
import { getMangaChapters, nextUnread, readingOrder } from '../lib/library';
import { paceOf } from '../lib/timeLeft';
import { toast } from '../lib/store';
import { fillTrip, type Taking } from '../lib/trip';
import { loadUpNext } from '../lib/upNext';
import { getSettings } from '../settings';
import { readHistory } from '../lib/nsfw';

const TIMES: [number, string][] = [[1, 'An hour'], [2, '2 hours'], [4, '4 hours'], [8, '8 hours'], [14, 'A long flight']];
/** until you've read a few chapters */
const USUAL = 5 * 60e3;

interface Series extends Taking<Chapter> {
  title: string;
  cover?: string;
  why: string;
}

/** What you read last and what you want to read next, with what's left of each. */
async function load(): Promise<{ list: Series[]; kept: Set<string> }> {
  const history = (await readHistory()).filter((h) => h.lastRead > 0);
  const real = history.filter((h) => h.timeRead > 20_000).slice(0, 300);
  const all = real.map((h) => h.timeRead);
  const ids = new Map<string, string>();
  for (const x of await loadUpNext()) if (x.kind === 'manga') ids.set(x.id, 'Up next');
  for (const h of history) if (ids.size < 12 && !ids.has(h.mangaId)) ids.set(h.mangaId, 'You read it lately');
  const list: Series[] = [];
  for (const [id, why] of ids) {
    const m = await db.manga.get(id);
    if (!m?.favorite || m.sourceId === '0') continue;
    const chapters = await getMangaChapters(m);
    const next = nextUnread(m, chapters);
    if (!next) continue;
    const order = getSettings().skipDuplicates ? withoutDuplicates(readingOrder(m, chapters), next) : readingOrder(m, chapters);
    list.push({ id, title: displayTitle(m), cover: coverRef(m), why, each: paceOf(real.filter((h) => h.mangaId === id).map((h) => h.timeRead), all) || USUAL, chapters: order.slice(order.findIndex((c) => c.id === next.id)).filter((c) => !c.read) });
  }
  return { list, kept: new Set((await db.downloads.where('status').equals('done').toArray()).map((d) => d.chapterId)) };
}

export default function Trip() {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>(null);
  const [hours, setHours] = useState(2);
  const [out, setOut] = useState<Set<string>>(new Set());
  const [asked, setAsked] = useState(false);
  useEffect(() => void load().then(setData, () => setData({ list: [], kept: new Set() })), []);
  const plan = useMemo(() => fillTrip((data?.list ?? []).filter((x) => !out.has(x.id)), hours * 3600e3), [data, out, hours]);
  const taking = plan.flatMap((p) => p.chapters);
  const missing = taking.filter((c) => !data?.kept.has(c.id));
  const time = plan.reduce((n, p) => n + p.each * p.chapters.length, 0) / 3600e3;
  return (
    <div className="no-nav-page">
      <TopBar back title="Ready for a trip" subtitle="Chapters for when there's no connection" />
      <div className="narrow">
        <p className="muted small-text" style={{ padding: '12px 16px 8px', margin: 0 }}>
          How long are you away?
        </p>
        <div className="chip-row" style={{ flexWrap: 'wrap' }}>
          {TIMES.map(([n, label]) => (
            <button key={n} className={`chip${n === hours ? ' selected' : ''}`} aria-pressed={n === hours} onClick={() => (setHours(n), setAsked(false))}>
              {label}
            </button>
          ))}
        </div>
        {!data ? (
          <Spinner />
        ) : !data.list.length ? (
          <Empty message="Read something first, or put series in Up next: those are taken along" />
        ) : (
          <>
            <div className="trip-sum">
              <Icon name="luggage" />
              <div>
                <b>
                  {taking.length} chapter{taking.length === 1 ? '' : 's'}, about {time < 1 ? `${Math.round(time * 60)} minutes` : `${time.toFixed(time < 10 ? 1 : 0)} hours`}
                </b>
                <div className="small-text muted">{missing.length ? `${taking.length - missing.length} already on this device, ${missing.length} to download` : 'All on this device already: have a good trip'}</div>
              </div>
            </div>
            <div style={{ padding: '0 16px 8px' }}>
              <button
                className="btn filled"
                style={{ width: '100%' }}
                disabled={!missing.length || asked}
                onClick={async () => {
                  await enqueueDownloads(missing);
                  setAsked(true);
                  toast(`Queued ${missing.length} chapter${missing.length === 1 ? '' : 's'}`);
                }}
              >
                <Icon name="download" /> {asked ? 'Downloading' : `Download ${missing.length || ''}`}
              </button>
              {asked && (
                <Link className="btn text" style={{ width: '100%' }} to="/more/downloads">
                  See the queue
                </Link>
              )}
            </div>
            {data.list.map((x) => {
              const n = plan.find((p) => p.id === x.id)?.chapters.length ?? 0;
              return (
                <div key={x.id} className="trip-row">
                  <Cover src={x.cover} className="cover share-cover" />
                  <CheckRow
                    label={x.title}
                    sub={`${n ? `${n} chapter${n === 1 ? '' : 's'}` : 'None'} · ${x.why}`}
                    checked={!out.has(x.id)}
                    onChange={(v) => {
                      const next = new Set(out);
                      v ? next.delete(x.id) : next.add(x.id);
                      setOut(next);
                      setAsked(false);
                    }}
                  />
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
