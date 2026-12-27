import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { defaultFilterValues, FilterSheet } from '../components/FilterSheet';
import { MangaCard, MangaGrid, useFavoriteToggle } from '../components/manga';
import { Dialog, Empty, Icon, IconButton, OverflowMenu, SearchBar, Spinner, TopBar } from '../components/ui';
import { db, mangaId } from '../db';
import { upsertNetworkManga } from '../lib/library';
import { addBooks, serverBooks, type ServerBooks } from '../lib/books';
import { formatBytes } from '../lib/format';
import { mangaPath } from '../lib/routes';
import { errorMessage, toast } from '../lib/store';
import { setSettings, useSettings } from '../settings';
import { getSource, sourceName } from '../sources';
import { IMPORT_TYPES, LOCAL_SOURCE_ID, type ImportProgress } from '../sources/local';
import type { Filter, FilterValues, SManga } from '../sources/types';

type Mode = 'popular' | 'latest' | 'search';

export default function SourceBrowse() {
  const { sourceId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const st = useSettings();
  const source = getSource(sourceId);
  const initialQ = params.get('q') ?? '';
  const savedId = params.get('saved');
  const [mode, setMode] = useState<Mode>(initialQ || savedId ? 'search' : params.get('mode') === 'latest' ? 'latest' : 'popular');
  const [query, setQuery] = useState(initialQ);
  const [submitted, setSubmitted] = useState(initialQ);
  const [searchOpen, setSearchOpen] = useState(!!initialQ);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [values, setValues] = useState<FilterValues>({});
  const [sheet, setSheet] = useState(false);
  const [items, setItems] = useState<SManga[]>([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [importing, setImporting] = useState(params.has('import'));
  const [listMode, setListMode] = useState(false);
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const { toggle, dialog } = useFavoriteToggle();
  const saved = useLiveQuery(() => db.savedSearches.where('sourceId').equals(sourceId).toArray(), [sourceId]) ?? [];

  useEffect(() => {
    source?.getFilters?.().then((f) => {
      setFilters(f);
      setValues((v) => ({ ...defaultFilterValues(f), ...v }));
    });
  }, [source]);

  // load a saved search from the url (feed links)
  useEffect(() => {
    if (!savedId) return;
    db.savedSearches.get(Number(savedId)).then((s) => {
      if (!s) return;
      setQuery(s.query);
      setSubmitted(s.query);
      setValues(s.filters as FilterValues);
      setMode('search');
    });
  }, [savedId]);

  const load = useCallback(
    async (p: number, reset: boolean) => {
      if (!source) return;
      const id = ++reqId.current;
      setLoading(true);
      setError(undefined);
      try {
        const res =
          mode === 'popular' ? await source.getPopular(p) : mode === 'latest' ? await source.getLatest(p) : await source.search(p, submitted, values);
        if (id !== reqId.current) return;
        setItems((prev) => {
          const all = reset ? res.mangas : [...prev, ...res.mangas];
          const seen = new Set<string>();
          return all.filter((m) => !seen.has(m.url) && seen.add(m.url));
        });
        setHasNext(res.hasNextPage);
        setPage(p);
      } catch (e) {
        if (id === reqId.current) setError(errorMessage(e));
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [source, mode, submitted, values],
  );

  useEffect(() => {
    setItems([]);
    setHasNext(true);
    load(1, true);
  }, [load]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => {
      if (e[0].isIntersecting && hasNext && !loading && !error && items.length) load(page + 1, false);
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNext, loading, error, page, load, items.length]);

  const ids = useMemo(() => items.map((m) => mangaId(sourceId, m.url)), [items, sourceId]);
  const library = useLiveQuery(async () => new Set((await db.manga.bulkGet(ids)).filter((m) => m?.favorite).map((m) => m!.id)), [ids.join('|')]);

  if (!source)
    return (
      <div>
        <TopBar back title={sourceName(sourceId)} />
        <Empty message="This source isn't installed. Install its extension from Browse → Extensions." />
      </div>
    );

  const submit = () => {
    setSubmitted(query.trim());
    setMode('search');
    setParams(query.trim() ? { q: query.trim() } : {}, { replace: true });
  };

  const visible = st.hideInLibrary ? items.filter((_, i) => !library?.has(ids[i])) : items;
  const displayMode = listMode ? 'list' : st.displayMode === 'list' ? 'comfortable' : st.displayMode;

  return (
    <div className="no-nav-page">
      {searchOpen ? (
        <TopBar>
          <SearchBar
            value={query}
            onChange={setQuery}
            onSubmit={submit}
            placeholder={`Search ${source.name}…`}
            onClose={() => {
              setSearchOpen(false);
              if (submitted) {
                setQuery('');
                setSubmitted('');
                setMode('popular');
                setParams({}, { replace: true });
              }
            }}
          />
          <IconButton icon="search" label="Search" onClick={submit} />
        </TopBar>
      ) : (
        <TopBar
          back
          title={source.name}
          subtitle={source.isLocal ? undefined : source.lang.toUpperCase()}
          actions={
            <>
              <IconButton icon="search" label="Search" onClick={() => setSearchOpen(true)} />
              {source.isLocal && <IconButton icon="upload_file" label="Import" onClick={() => setImporting(true)} />}
              <OverflowMenu
                items={[
                  { label: listMode ? 'Show as grid' : 'Show as list', icon: listMode ? 'grid_view' : 'view_list', onClick: () => setListMode(!listMode) },
                  { label: 'Hide entries already in library', icon: 'visibility_off', checked: st.hideInLibrary, onClick: () => setSettings({ hideInLibrary: !st.hideInLibrary }) },
                  {
                    label: 'Open in web browser',
                    icon: 'public',
                    hidden: !source.homepage,
                    onClick: () => window.open(source.homepage, '_blank', 'noopener'),
                  },
                ]}
              />
            </>
          }
        />
      )}
      <div className="chip-row">
        <button className={`chip${mode === 'popular' ? ' selected' : ''}`} onClick={() => (setMode('popular'), setSubmitted(''), setQuery(''))}>
          <Icon name="favorite" /> Popular
        </button>
        {source.supportsLatest && (
          <button className={`chip${mode === 'latest' ? ' selected' : ''}`} onClick={() => (setMode('latest'), setSubmitted(''), setQuery(''))}>
            <Icon name="new_releases" /> Latest
          </button>
        )}
        {filters.length > 0 && (
          <button className={`chip${mode === 'search' ? ' selected' : ''}`} onClick={() => setSheet(true)}>
            <Icon name="filter_list" /> Filter
          </button>
        )}
        {saved.map((s) => (
          <button
            key={s.id}
            className="chip"
            onClick={() => {
              setQuery(s.query);
              setSubmitted(s.query);
              setValues(s.filters as FilterValues);
              setMode('search');
            }}
          >
            <Icon name="bookmark" /> {s.name}
          </button>
        ))}
      </div>

      {visible.length === 0 && loading && <Spinner />}
      {visible.length === 0 && !loading && error && (
        <Empty message={error}>
          <button className="btn tonal" onClick={() => load(1, true)}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      )}
      {visible.length === 0 && !loading && !error && (
        <Empty message={source.isLocal ? 'No local entries yet. Add books (EPUB, PDF), .cbz/.zip archives or image folders from your device.' : 'No results found'}>
          {source.isLocal && (
            <button className="btn filled" onClick={() => setImporting(true)}>
              <Icon name="upload_file" /> Import
            </button>
          )}
        </Empty>
      )}
      {visible.length > 0 && (
        <MangaGrid mode={displayMode} columns={st.columns}>
          {visible.map((m) => {
            const id = mangaId(sourceId, m.url);
            const inLib = library?.has(id);
            return (
              <MangaCard
                key={m.url}
                title={m.title}
                cover={m.thumbnailUrl}
                mode={displayMode}
                dim={inLib}
                badges={inLib ? [{ kind: 'lib', text: 'In library' }] : []}
                subtitle={m.author}
                onClick={async () => {
                  await upsertNetworkManga(sourceId, m);
                  nav(mangaPath(id));
                }}
                onLongPress={async () => toggle(await upsertNetworkManga(sourceId, m).then((x) => db.manga.get(x.id).then((y) => y ?? x)))}
              />
            );
          })}
        </MangaGrid>
      )}
      <div ref={sentinel} style={{ height: 1 }} />
      {visible.length > 0 && loading && <Spinner />}
      {visible.length > 0 && error && (
        <div className="center" style={{ padding: 16 }}>
          <div className="error-text small-text">{error}</div>
          <button className="btn text" onClick={() => load(page + 1, false)}>
            Retry
          </button>
        </div>
      )}

      {sheet && (
        <FilterSheet
          filters={filters}
          values={values}
          onClose={() => setSheet(false)}
          onApply={(v) => {
            setValues(v);
            setSubmitted(query.trim());
            setMode('search');
          }}
          savedSearches={saved}
          onSave={async (name, v) => {
            await db.savedSearches.add({ sourceId, name, query: query.trim(), filters: v });
            toast(`Saved search "${name}"`);
          }}
          onLoadSaved={(id) => {
            const s = saved.find((x) => x.id === id);
            if (!s) return;
            setQuery(s.query);
            setSubmitted(s.query);
            setValues(s.filters as FilterValues);
            setMode('search');
          }}
          onDeleteSaved={async (id) => {
            await db.savedSearches.delete(id);
            await db.feed.where('order').aboveOrEqual(0).filter((f) => f.savedSearchId === id).delete();
          }}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={(slug) => {
            setImporting(false);
            load(1, true);
            nav(mangaPath(mangaId('0', slug)));
          }}
        />
      )}
      {dialog}
    </div>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (slug: string) => void }) {
  const [title, setTitle] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string>();
  const [server, setServer] = useState<ServerBooks>();
  useEffect(() => void serverBooks().then(setServer, () => {}), []);
  const run = async () => {
    setError(undefined);
    try {
      onDone(await addBooks(files, title, setProgress));
    } catch (e) {
      setError((e as Error).name === 'QuotaExceededError' ? 'There is no room left in this browser for it' : errorMessage(e));
      setProgress(null);
    }
  };
  return (
    <Dialog
      title="Add from this device"
      onClose={progress ? () => {} : onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose} disabled={!!progress}>
            Cancel
          </button>
          <button className="btn text" disabled={!files.length || !!progress} onClick={run}>
            Import
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        Pick a book (<b>EPUB</b> or <b>PDF</b>), <b>.cbz/.zip</b> archives (one chapter each), loose images (one chapter), or a whole folder (each sub-folder
        becomes a chapter). They're kept in this browser and can be read offline. Importing with an existing title adds chapters to it.
      </p>
      <p>
        {server?.limit
          ? `EPUB and PDF books are kept on your server too, for the app and your other browsers: ${formatBytes(server.used)} of ${formatBytes(server.limit)} used. Everything else stays on this device.`
          : "They stay on this device. Clearing the browser's data for this site removes them, so keep the originals."}
      </p>
      <label className="field-label">Title (optional, taken from the file otherwise)</label>
      <input className="textfield" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
        <label className="btn tonal">
          <Icon name="attach_file" /> Choose files
          <input hidden type="file" multiple accept={IMPORT_TYPES} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </label>
        <label className="btn tonal">
          <Icon name="folder_open" /> Choose folder
          <input
            hidden
            type="file"
            multiple
            // @ts-expect-error non-standard attribute supported by all major browsers
            webkitdirectory=""
            onChange={(e) => setFiles([...(e.target.files ?? [])])}
          />
        </label>
      </div>
      {files.length > 0 && (
        <p className="small-text">
          {files.length} file{files.length === 1 ? '' : 's'} selected
        </p>
      )}
      {progress && (
        <div style={{ marginTop: 12 }}>
          <div className="small-text" style={{ marginBottom: 6 }}>
            {progress.message}
          </div>
          <div className="progress-bar">
            <div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
          </div>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </Dialog>
  );
}
