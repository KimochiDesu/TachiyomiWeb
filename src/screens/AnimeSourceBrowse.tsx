import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { defaultFilterValues, FilterSheet } from '../components/FilterSheet';
import { MangaCard, MangaGrid } from '../components/manga';
import { Empty, Icon, IconButton, OverflowMenu, SearchBar, Spinner, TopBar } from '../components/ui';
import { animeId, db } from '../db';
import { animePath, setAnimeFavorite, upsertAnime } from '../lib/anime';
import { accountStore } from '../lib/account';
import { errorMessage, toast } from '../lib/store';
import { useSettings } from '../settings';
import { animeSource, animeSourceName, LOCAL_VIDEOS, type SAnime } from '../sources/anime';
import type { Filter, FilterValues } from '../sources/types';

type Mode = 'popular' | 'latest' | 'search';

export default function AnimeSourceBrowse() {
  const { sourceId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const st = useSettings();
  const { admin } = accountStore.use();
  const source = animeSource(sourceId);
  const initialQ = params.get('q') ?? '';
  const [mode, setMode] = useState<Mode>(initialQ ? 'search' : params.get('mode') === 'latest' ? 'latest' : 'popular');
  const [query, setQuery] = useState(initialQ);
  const [submitted, setSubmitted] = useState(initialQ);
  const [searchOpen, setSearchOpen] = useState(!!initialQ);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [values, setValues] = useState<FilterValues>({});
  const [sheet, setSheet] = useState(false);
  const [items, setItems] = useState<SAnime[]>([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    source
      ?.getFilters()
      .then((f) => {
        setFilters(f);
        setValues((v) => ({ ...defaultFilterValues(f), ...v }));
      })
      .catch(() => {});
  }, [source]);

  const load = useCallback(
    async (p: number, reset: boolean) => {
      if (!source) return;
      const id = ++reqId.current;
      setLoading(true);
      setError(undefined);
      try {
        const res = mode === 'popular' ? await source.getPopular(p) : mode === 'latest' ? await source.getLatest(p) : await source.search(p, submitted, values);
        if (id !== reqId.current) return;
        setItems((prev) => {
          const all = reset ? res.animes : [...prev, ...res.animes];
          const seen = new Set<string>();
          return all.filter((a) => !seen.has(a.url) && seen.add(a.url));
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
    const io = new IntersectionObserver(
      (e) => {
        if (e[0].isIntersecting && hasNext && !loading && !error && items.length) load(page + 1, false);
      },
      { rootMargin: '600px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNext, loading, error, page, load, items.length]);

  const ids = useMemo(() => items.map((a) => animeId(sourceId, a.url)), [items, sourceId]);
  const library = useLiveQuery(async () => new Set((await db.anime.bulkGet(ids)).filter((a) => a?.favorite).map((a) => a!.id)), [ids.join('|')]);

  if (!source)
    return (
      <div>
        <TopBar back title={animeSourceName(sourceId)} />
        <Empty message="This anime source isn't installed. Install its extension from Anime → Extensions." />
      </div>
    );

  const submit = () => {
    setSubmitted(query.trim());
    setMode('search');
    setParams(query.trim() ? { q: query.trim() } : {}, { replace: true });
  };
  // the server's own videos: admins add them on the Admin page
  const addVideos = source.id === LOCAL_VIDEOS && admin ? () => nav('/more/admin#videos') : undefined;
  const displayMode = st.displayMode === 'list' ? 'comfortable' : st.displayMode;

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
          subtitle={source.lang === 'all' ? 'Multi' : source.lang.toUpperCase()}
          actions={
            <>
              <IconButton icon="search" label="Search" onClick={() => setSearchOpen(true)} />
              <OverflowMenu items={[{ label: 'Open in web browser', icon: 'public', hidden: !source.homepage, onClick: () => window.open(source.homepage, '_blank', 'noopener') }]} />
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
        {addVideos && (
          <button className="chip" onClick={addVideos}>
            <Icon name="upload_file" /> Add videos
          </button>
        )}
      </div>

      {items.length === 0 && loading && <Spinner />}
      {items.length === 0 && !loading && error && (
        <Empty message={error}>
          <button className="btn tonal" onClick={() => load(1, true)}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      )}
      {items.length === 0 && !loading && !error && <Empty message={source.id === LOCAL_VIDEOS && mode !== 'search' ? (addVideos ? 'No videos yet: add some with the button above' : 'No videos on this server yet') : 'No results found'} />}
      {items.length > 0 && (
        <MangaGrid mode={displayMode} columns={st.columns}>
          {items.map((a) => {
            const id = animeId(sourceId, a.url);
            const inLib = library?.has(id);
            return (
              <MangaCard
                key={a.url}
                title={a.title}
                cover={a.thumbnailUrl}
                mode={displayMode}
                dim={inLib}
                badges={inLib ? [{ kind: 'lib', text: 'In library' }] : []}
                onClick={async () => {
                  await upsertAnime(sourceId, a);
                  nav(animePath(id));
                }}
                onLongPress={async () => {
                  const entry = await upsertAnime(sourceId, a);
                  const fresh = (await db.anime.get(entry.id)) ?? entry;
                  await setAnimeFavorite(fresh, !fresh.favorite);
                  toast(fresh.favorite ? 'Removed from library' : 'Added to library');
                }}
              />
            );
          })}
        </MangaGrid>
      )}
      <div ref={sentinel} style={{ height: 1 }} />
      {items.length > 0 && loading && <Spinner />}
      {items.length > 0 && error && (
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
        />
      )}
    </div>
  );
}
