// More → Library check-up: series with chapters missing, series that went quiet, and series with nothing to read.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, Icon, Spinner, Tabs, TopBar } from '../components/ui';
import { db, displayTitle, MangaStatus } from '../db';
import { gapsOf } from '../lib/days';
import { chapterNumberText, formatDate } from '../lib/format';
import { coverRef } from '../lib/images';
import { mangaPath } from '../lib/routes';
import { libraryManga } from '../lib/nsfw';

type Kind = 'missing' | 'quiet' | 'empty';
interface Found {
  id: string;
  title: string;
  cover?: string;
  sub: string;
  /** to sort by, the most first */
  weight: number;
}
const QUIET = 180 * 864e5;
const WHAT: Record<Kind, [string, string, string]> = {
  missing: ['Missing chapters', 'Numbers your source skips. Another source may have them.', 'No chapters are missing'],
  quiet: ['Gone quiet', 'Still marked as ongoing, with nothing new for half a year or more.', 'Everything ongoing had something new lately'],
  empty: ['Nothing to read', 'In your library, without a single chapter.', 'Every series has chapters'],
};

async function check(): Promise<Record<Kind, Found[]>> {
  const out: Record<Kind, Found[]> = { missing: [], quiet: [], empty: [] };
  const manga = await libraryManga();
  const owner = new Map<string, string>();
  for (const m of manga) for (const id of m.merged ?? []) owner.set(id, m.id);
  for (const m of manga) owner.set(m.id, m.id);
  const has = new Map<string, { numbers: number[]; last: number }>();
  await db.chapters.where('mangaId').anyOf([...owner.keys()]).each((c) => {
    const id = owner.get(c.mangaId)!;
    const e = has.get(id) ?? { numbers: [], last: 0 };
    e.numbers.push(c.chapterNumber);
    e.last = Math.max(e.last, c.dateUpload || c.dateFetch);
    has.set(id, e);
  });
  for (const m of manga) {
    const e = has.get(m.id);
    const add = (k: Kind, sub: string, weight: number) => out[k].push({ id: m.id, title: displayTitle(m), cover: coverRef(m), sub, weight });
    if (!e) {
      add('empty', 'No chapters', 0);
      continue;
    }
    const gaps = gapsOf(e.numbers);
    const n = gaps.reduce((sum, [a, b]) => sum + b - a + 1, 0);
    const text = gaps.slice(0, 4).map(([a, b]) => (a === b ? chapterNumberText(a) : `${chapterNumberText(a)}–${chapterNumberText(b)}`));
    if (n) add('missing', `${n} missing: ${text.join(', ')}${gaps.length > 4 ? ' and more' : ''}`, n);
    if ((m.custom?.status ?? m.status) === MangaStatus.Ongoing && e.last && Date.now() - e.last > QUIET) add('quiet', `Last chapter ${formatDate(e.last)}`, Date.now() - e.last);
  }
  for (const list of Object.values(out)) list.sort((a, b) => b.weight - a.weight || a.title.localeCompare(b.title));
  return out;
}

export default function Checkup() {
  const [found, setFound] = useState<Record<Kind, Found[]> | null>(null);
  const [tab, setTab] = useState<Kind>('missing');
  useEffect(() => void check().then(setFound), []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Library check-up" subtitle="Your manga" />
      <Tabs fill value={tab} onChange={setTab} tabs={(Object.keys(WHAT) as Kind[]).map((k) => ({ value: k, label: `${WHAT[k][0]}${found?.[k].length ? ` (${found[k].length})` : ''}` }))} />
      <div className="narrow">
        {!found ? (
          <Spinner />
        ) : !found[tab].length ? (
          <Empty message={WHAT[tab][2]} />
        ) : (
          <>
            <p className="muted small-text" style={{ padding: '12px 16px 0', margin: 0 }}>
              {WHAT[tab][1]}
            </p>
            {found[tab].map((x) => (
              <div key={x.id} className="check-row">
                <Link to={mangaPath(x.id)} className="row share-row entry-row">
                  <Cover src={x.cover} className="cover share-cover" />
                  <span className="body">
                    <span className="primary-text">{x.title}</span>
                    <span className="secondary-text small-text wrap">{x.sub}</span>
                  </span>
                </Link>
                <Link to={`/migrate/${encodeURIComponent(x.id)}`} className="btn small tonal">
                  <Icon name="swap_horiz" /> Other sources
                </Link>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
