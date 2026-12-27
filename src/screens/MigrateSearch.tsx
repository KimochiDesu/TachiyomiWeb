import { isNovel } from '../lib/novels';
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SourceCarousel } from '../components/SourceResults';
import { Cover } from '../components/manga';
import { CheckRow, Dialog, IconButton, Spinner, TopBar } from '../components/ui';
import { db, displayTitle, type Manga } from '../db';
import { coverRef } from '../lib/images';
import { migrateManga, refreshManga, type MigrateOptions } from '../lib/library';
import { mangaPath } from '../lib/routes';
import { errorMessage, toast } from '../lib/store';
import { getEnabledSources, sourceName } from '../sources';
import type { Source } from '../sources/types';

/** Search other sources for a replacement (migration) or an entry to merge (SY merged manga). */
export default function MigrateSearch() {
  const { mangaId = '' } = useParams();
  const [params] = useSearchParams();
  const merge = params.get('merge') === '1';
  const nav = useNavigate();
  const manga = useLiveQuery(() => db.manga.get(mangaId), [mangaId]);
  const [q, setQ] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [target, setTarget] = useState<Manga | null>(null);
  const query = q ?? (manga ? displayTitle(manga) : '');

  if (!manga) return <Spinner />;
  const sources = getEnabledSources(isNovel(manga));

  return (
    <div className="no-nav-page">
      <TopBar back title={merge ? 'Merge with…' : 'Migrate'} subtitle={displayTitle(manga)} />
      <div className="row" style={{ cursor: 'default' }}>
        <Cover src={coverRef(manga)} className="thumb large cover" />
        <div className="body">
          <div className="primary-text">{displayTitle(manga)}</div>
          <div className="secondary-text">{sourceName(manga.sourceId)}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '0 16px 8px' }}>
        <input
          className="textfield"
          placeholder={query}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && setQ(input.trim() || null)}
        />
        <IconButton icon="search" label="Search" onClick={() => setQ(input.trim() || null)} />
      </div>
      {sources.map((s) => (
        <Results
          key={`${s.id}:${query}`}
          source={s}
          q={query}
          onPick={async (id) => {
            if (id === manga.id) return toast('That is the same entry');
            const m = await db.manga.get(id);
            if (m) setTarget(m);
          }}
        />
      ))}
      {target && !merge && (
        <MigrateDialog
          from={manga}
          to={target}
          onClose={() => setTarget(null)}
          onDone={() => nav(mangaPath(target.id), { replace: true })}
        />
      )}
      {target && merge && (
        <Dialog
          title="Merge"
          small
          onClose={() => setTarget(null)}
          actions={
            <>
              <button className="btn text" onClick={() => setTarget(null)}>
                Cancel
              </button>
              <button
                className="btn text"
                onClick={async () => {
                  const merged = [...new Set([...(manga.merged ?? []), target.id])];
                  await db.manga.update(manga.id, { merged });
                  refreshManga(target, { details: !target.initialized }).catch(() => {});
                  toast(`Merged ${target.title} into ${displayTitle(manga)}`);
                  nav(mangaPath(manga.id), { replace: true });
                }}
              >
                Merge
              </button>
            </>
          }
        >
          Show the chapters of <b>{target.title}</b> ({sourceName(target.sourceId)}) together with <b>{displayTitle(manga)}</b>?
        </Dialog>
      )}
    </div>
  );
}

function Results({ source, q, onPick }: { source: Source; q: string; onPick: (id: string) => void }) {
  const load = useCallback(() => source.search(1, q, {}), [source, q]);
  return <SourceCarousel title={sourceName(source.id)} load={load} sourceId={source.id} onPick={(_, id) => onPick(id)} />;
}

export function MigrateDialog({ from, to, onClose, onDone }: { from: Manga; to: Manga; onClose: () => void; onDone: () => void }) {
  const [opts, setOpts] = useState<MigrateOptions>({ chapters: true, categories: true, customInfo: true, deleteDownloads: false, removeOld: true });
  const [busy, setBusy] = useState(false);
  const run = async (removeOld: boolean) => {
    setBusy(true);
    try {
      await migrateManga(from, to, { ...opts, removeOld });
      toast(removeOld ? 'Migrated' : 'Copied');
      onDone();
    } catch (e) {
      toast(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Migrate?"
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn text" onClick={() => run(false)} disabled={busy}>
            Copy
          </button>
          <button className="btn text" onClick={() => run(true)} disabled={busy}>
            Migrate
          </button>
        </>
      }
    >
      <p style={{ padding: '0 24px', margin: '0 0 8px' }}>
        {displayTitle(from)} → {to.title} ({sourceName(to.sourceId)})
      </p>
      {busy && <Spinner />}
      <CheckRow label="Chapters (read progress & bookmarks)" checked={opts.chapters} onChange={(v) => setOpts({ ...opts, chapters: v })} />
      <CheckRow label="Categories" checked={opts.categories} onChange={(v) => setOpts({ ...opts, categories: v })} />
      <CheckRow label="Custom info (edited title, cover…)" checked={opts.customInfo} onChange={(v) => setOpts({ ...opts, customInfo: v })} />
      <CheckRow label="Delete downloaded chapters" checked={opts.deleteDownloads} onChange={(v) => setOpts({ ...opts, deleteDownloads: v })} />
    </Dialog>
  );
}
