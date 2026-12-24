// Browse → Charts: what's made for you, what everyone reads and watches, the highest rated, hidden gems and more (AniList).
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useInLibrary } from '../components/SeriesExtras';
import { ShowGrid } from '../components/ShowDialog';
import { Empty, Icon, Spinner, TopBar } from '../components/ui';
import { getChart, type Chart, type Show } from '../lib/anilist';
import { blend } from '../lib/discover';
import { loadForYou } from '../lib/forYou';
import { errorMessage } from '../lib/store';

type List = Chart | 'you';
const LISTS: [List, string][] = [
  ['trending', 'Trending now'],
  ['you', 'Made for you'],
  ['gems', 'Hidden gems'],
  ['top', 'Highest rated'],
  ['popular', 'Best known'],
  ['short', 'Short and finished'],
  ['soon', 'Coming soon'],
];
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: THIS_YEAR - 1959 }, (_, i) => String(THIS_YEAR - i));

export default function Charts() {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'anime' ? 'anime' : 'manga';
  const list = LISTS.find(([l]) => l === params.get('list'))?.[0] ?? 'trending';
  const byYear = list === 'top' || list === 'popular';
  const year = byYear && YEARS.includes(params.get('year') ?? '') ? params.get('year')! : '';
  const key = `${kind}:${list}:${year}`;
  const [got, setGot] = useState<{ key: string; items?: Show[]; mine?: { title: string; items: Show[] }[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  const inLibrary = useInLibrary();
  const set = (p: Record<string, string>) => {
    const next = { kind, list, year, ...p };
    if (!next.year) delete (next as Partial<typeof next>).year;
    setParams(next, { replace: true });
  };
  useEffect(() => {
    let live = true;
    (list === 'you' ? loadForYou(kind).then((mine) => ({ mine })) : getChart(kind, list, year).then((items) => ({ items }))).then(
      (x) => live && setGot({ key, ...x }),
      (e) => live && setGot({ key, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = got?.key === key ? got : undefined;
  const forYou = useMemo(() => cur?.mine && blend(cur.mine, (s) => !!inLibrary({ kind, names: s.names })), [cur, inLibrary, kind]);
  const items = forYou?.map((x) => x.show) ?? cur?.items;
  const because = new Map(forYou?.map((x) => [x.show.id, `Because you ${kind === 'anime' ? 'watched' : 'read'} ${x.because.slice(0, 2).join(' and ')}`]));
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
      {byYear && (
        <label className="chart-year muted small-text">
          Came out in
          <select className="textfield" value={year} onChange={(e) => set({ year: e.target.value })}>
            <option value="">any year</option>
            {YEARS.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
      )}
      {list === 'gems' && <p className="muted small-text chart-note">Rated highly by the few people who know them. Sequels are left out.</p>}
      {list === 'short' && <p className="muted small-text chart-note">{kind === 'anime' ? 'Up to 13 episodes' : 'Up to 30 chapters'}, and it has ended.</p>}
      {!!forYou?.length && (
        <p className="muted small-text chart-note">
          What people recommend for what you {kind === 'anime' ? 'watch' : 'read'} most: {cur!.mine!.map((m) => m.title).join(', ')}.
        </p>
      )}
      {!cur ? (
        <Spinner />
      ) : cur.error ? (
        <Empty message={cur.error}>
          <button className="btn tonal" onClick={() => (setGot(undefined), setRetry(retry + 1))}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      ) : !items?.length ? (
        <Empty message={list === 'you' ? `${kind === 'anime' ? 'Watch' : 'Read'} a few series first` : 'Nothing here'} />
      ) : (
        <ShowGrid items={items} kind={kind} ranked={list !== 'you' && list !== 'soon'} note={(x) => because.get(x.id)} />
      )}
    </div>
  );
}
