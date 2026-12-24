// Browse → Charts: what everyone reads and watches now, the highest rated, the best known, and what's coming (AniList).
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ShowGrid } from '../components/ShowDialog';
import { Empty, Icon, Spinner, TopBar } from '../components/ui';
import { getChart, type Chart, type Show } from '../lib/anilist';
import { errorMessage } from '../lib/store';

const LISTS: [Chart, string][] = [
  ['trending', 'Trending now'],
  ['top', 'Highest rated'],
  ['popular', 'Best known'],
  ['soon', 'Coming soon'],
];

export default function Charts() {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'anime' ? 'anime' : 'manga';
  const list = LISTS.find(([l]) => l === params.get('list'))?.[0] ?? 'trending';
  const key = `${kind}:${list}`;
  const [got, setGot] = useState<{ key: string; items?: Show[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  const set = (p: Record<string, string>) => setParams({ kind, list, ...p }, { replace: true });
  useEffect(() => {
    let live = true;
    getChart(kind, list).then(
      (items) => live && setGot({ key, items }),
      (e) => live && setGot({ key, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = got?.key === key ? got : undefined;
  return (
    <div className="no-nav-page">
      <TopBar back backTo="/browse" title="Charts" subtitle="From AniList" />
      <div className="chip-row">
        {(['manga', 'anime'] as const).map((k) => (
          <button key={k} className={`chip${k === kind ? ' selected' : ''}`} aria-pressed={k === kind} onClick={() => set({ kind: k })}>
            {k === 'manga' ? 'Manga' : 'Anime'}
          </button>
        ))}
        <span className="chip-gap" />
        {LISTS.map(([l, label]) => (
          <button key={l} className={`chip${l === list ? ' selected' : ''}`} aria-pressed={l === list} onClick={() => set({ list: l })}>
            {label}
          </button>
        ))}
      </div>
      {!cur ? (
        <Spinner />
      ) : cur.error ? (
        <Empty message={cur.error}>
          <button className="btn tonal" onClick={() => (setGot(undefined), setRetry(retry + 1))}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      ) : (
        <ShowGrid items={cur.items!} kind={kind} ranked={list !== 'soon'} />
      )}
    </div>
  );
}
