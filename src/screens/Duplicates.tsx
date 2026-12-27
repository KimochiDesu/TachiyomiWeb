import { isNovel } from '../lib/novels';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, TopBar } from '../components/ui';
import { db, displayTitle, type Manga } from '../db';
import { coverRef } from '../lib/images';
import { refreshManga } from '../lib/library';
import { norm } from '../lib/migrateBroken';
import { mangaPath } from '../lib/routes';
import { toast } from '../lib/store';
import { sourceName } from '../sources';
import { libraryManga } from '../lib/nsfw';

interface Entry {
  manga: Manga;
  read: number;
  total: number;
}

/** Library entries with the same title on more than one source (not merged yet), most read first in each group. */
async function findDuplicates(): Promise<Entry[][]> {
  const favs = await libraryManga();
  const mergedAway = new Set(favs.flatMap((m) => m.merged ?? []));
  const groups = new Map<string, Manga[]>();
  for (const m of favs) {
    if (mergedAway.has(m.id)) continue;
    const name = norm(displayTitle(m));
    if (!name) continue;
    // a novel and its manga aren't the same series
    const key = `${isNovel(m)}:${name}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const dupes = [...groups.values()].filter((g) => g.length > 1);
  const chapters = await db.chapters.where('mangaId').anyOf(dupes.flat().map((m) => m.id)).toArray();
  const counts = new Map<string, { read: number; total: number }>();
  for (const c of chapters) {
    const v = counts.get(c.mangaId) ?? { read: 0, total: 0 };
    v.total++;
    if (c.read) v.read++;
    counts.set(c.mangaId, v);
  }
  return dupes
    .map((g) =>
      g
        .map((manga) => ({ manga, ...(counts.get(manga.id) ?? { read: 0, total: 0 }) }))
        .sort((a, b) => b.read - a.read || b.total - a.total),
    )
    .sort((a, b) => displayTitle(a[0].manga).localeCompare(displayTitle(b[0].manga)));
}

/** Merges the others into the first (SY merged manga): one library entry showing all their chapters. */
async function mergeGroup(group: Entry[]) {
  const [main, ...rest] = group.map((e) => e.manga);
  await db.manga.update(main.id, { merged: [...new Set([...(main.merged ?? []), ...rest.flatMap((m) => [m.id, ...(m.merged ?? [])])])] });
  // the merged ones are kept for their chapters, but leave the library (they show inside the main entry)
  for (const m of rest) await db.manga.update(m.id, { favorite: 0 });
  for (const m of rest) refreshManga(m, { details: !m.initialized }).catch(() => {});
  toast(`Merged into ${displayTitle(main)} (${sourceName(main.sourceId)})`);
}

export default function Duplicates() {
  const nav = useNavigate();
  const groups = useLiveQuery(findDuplicates, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Series in your library twice" subtitle={groups ? `${groups.length} found` : undefined} />
      {groups && !groups.length && <Empty message="No series is in your library more than once." face="(ᵔᴥᵔ)" />}
      {groups && groups.length > 0 && (
        <p className="secondary-text" style={{ padding: '0 16px' }}>
          The same title on more than one source. Merging keeps one library entry that shows the chapters of all of them
          (the one you've read most leads); each keeps its own read progress.
        </p>
      )}
      <div className="list">
        {groups?.map((g) => (
          <section key={g[0].manga.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--outline-variant)' }}>
            {g.map((e, i) => (
              <div className="row" key={e.manga.id} onClick={() => nav(mangaPath(e.manga.id))}>
                <div style={{ width: 40, flexShrink: 0 }}>
                  <Cover src={coverRef(e.manga)} alt="" />
                </div>
                <div className="body">
                  <div className="primary-text">{displayTitle(e.manga)}</div>
                  <div className="secondary-text">
                    {sourceName(e.manga.sourceId)} · {e.read} of {e.total} chapters read{i === 0 ? ' · kept' : ''}
                  </div>
                </div>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0 16px' }}>
              <button className="btn tonal" onClick={() => mergeGroup(g)}>
                Merge {g.length === 2 ? 'both' : `all ${g.length}`}
              </button>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
