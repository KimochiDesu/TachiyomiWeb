import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db, displayTitle, type Manga } from '../db';
import { coverRef } from '../lib/images';
import { refreshManga } from '../lib/library';
import { norm } from '../lib/migrateBroken';
import { mangaPath } from '../lib/routes';
import { toast } from '../lib/store';
import { MigrateDialog } from '../screens/MigrateSearch';
import { sourceName } from '../sources';
import { Cover } from './manga';
import { Dialog } from './ui';

/** Library entries with the same title as `m` from other sources (as Mihon checks before adding). */
export async function findLibraryDuplicates(m: Manga): Promise<Manga[]> {
  const want = new Set([m.title, displayTitle(m)].map(norm).filter(Boolean));
  if (!want.size) return [];
  const favs = await db.manga.where('favorite').equals(1).toArray();
  // an entry already merged into another one is shown through that one
  const mergedAway = new Set(favs.flatMap((f) => f.merged ?? []));
  return favs.filter((f) => f.id !== m.id && !mergedAway.has(f.id) && !(f.merged ?? []).includes(m.id) && (want.has(norm(f.title)) || want.has(norm(displayTitle(f)))));
}

/**
 * "Already in your library": the series being added is there from another source.
 * Migrate the one you have to this source, merge this one into it, open it, or add this one anyway.
 */
export function DuplicateDialog({ manga, existing, onAddAnyway, onClose }: { manga: Manga; existing: Manga[]; onAddAnyway: () => void; onClose: () => void }) {
  const nav = useNavigate();
  const [pick, setPick] = useState(existing[0]);
  const [migrating, setMigrating] = useState(false);
  const read = useLiveQuery(async () => {
    const out: Record<string, number> = {};
    for (const e of existing) out[e.id] = await db.chapters.where('mangaId').equals(e.id).filter((c) => !!c.read).count();
    return out;
  }, [existing]);

  if (migrating) {
    return <MigrateDialog from={pick} to={manga} onClose={() => setMigrating(false)} onDone={() => (onClose(), nav(mangaPath(manga.id), { replace: true }))} />;
  }

  const merge = async () => {
    const merged = [...new Set([...(pick.merged ?? []), manga.id])];
    await db.manga.update(pick.id, { merged });
    refreshManga(manga, { details: !manga.initialized }).catch(() => {});
    toast(`Merged into ${displayTitle(pick)}`);
    onClose();
    nav(mangaPath(pick.id));
  };

  return (
    <Dialog
      title="Already in your library"
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" style={{ marginRight: 'auto' }} onClick={() => (onClose(), onAddAnyway())}>
            Add anyway
          </button>
          <button className="btn text" onClick={() => setMigrating(true)}>
            Migrate
          </button>
          <button className="btn text" onClick={merge}>
            Merge
          </button>
        </>
      }
    >
      <p style={{ padding: '0 24px', margin: '0 0 8px' }}>
        You already have <b>{displayTitle(pick)}</b> from {sourceName(pick.sourceId)}. Move it to {sourceName(manga.sourceId)} (migrate), show both sources' chapters together (merge), or keep both.
      </p>
      <div className="list">
        {existing.map((e) => (
          <div key={e.id} className={`row${e.id === pick.id && existing.length > 1 ? ' selected' : ''}`} onClick={() => setPick(e)}>
            <Cover src={coverRef(e)} className="thumb" />
            <div className="body">
              <div className="primary-text">{displayTitle(e)}</div>
              <div className="secondary-text">
                {sourceName(e.sourceId)}
                {read?.[e.id] ? ` · ${read[e.id]} read` : ''}
              </div>
            </div>
            <button
              className="btn text"
              onClick={(ev) => {
                ev.stopPropagation();
                onClose();
                nav(mangaPath(e.id));
              }}
            >
              Open
            </button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
