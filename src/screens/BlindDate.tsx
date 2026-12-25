// Browse → Blind date: a series by its story alone. Its name and cover show once you say yes.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ShowDialog } from '../components/ShowDialog';
import { useInLibrary } from '../components/SeriesExtras';
import { Empty, Icon, Spinner, TopBar } from '../components/ui';
import { FORMAT, getChart, type Chart, type Show } from '../lib/anilist';
import { shuffle, withoutNames } from '../lib/discover';
import { errorMessage } from '../lib/store';

const FROM: [Chart, string][] = [['popular', 'Well known'], ['gems', 'Hidden gems'], ['short', 'Short ones']];

export default function BlindDate() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'anime' ? 'anime' : 'manga';
  const from = FROM.find(([f]) => f === params.get('from'))?.[0] ?? 'gems';
  const [deck, setDeck] = useState<Show[] | null>(null);
  const [error, setError] = useState<string>();
  const [at, setAt] = useState(0);
  const [met, setMet] = useState(false);
  const inLibrary = useInLibrary();
  const load = useCallback(() => {
    let live = true;
    setDeck(null);
    setError(undefined);
    setAt(0);
    getChart(kind, from).then(
      (items) => live && setDeck(shuffle(items.filter((x) => x.description.length > 80))),
      (e) => live && setError(errorMessage(e)),
    );
    return () => void (live = false);
  }, [kind, from]);
  useEffect(load, [load]);
  const pathOf = (x: Show) => inLibrary({ kind, names: x.names });
  // what you have already isn't a surprise
  const list = (deck ?? []).filter((x, i) => i < at || met || !pathOf(x));
  const show = list[at];
  const set = (p: Record<string, string>) => setParams({ kind, from, ...p }, { replace: true });
  return (
    <div className="no-nav-page">
      <TopBar back backTo="/browse" title="Blind date" subtitle="Only the story, no name and no cover" />
      <div className="chip-row">
        {(['manga', 'anime'] as const).map((k) => (
          <button key={k} className={`chip${k === kind ? ' selected' : ''}`} aria-pressed={k === kind} onClick={() => set({ kind: k })}>
            {k === 'manga' ? 'Manga' : 'Anime'}
          </button>
        ))}
        <span className="chip-gap" />
        {FROM.map(([f, label]) => (
          <button key={f} className={`chip${f === from ? ' selected' : ''}`} aria-pressed={f === from} onClick={() => set({ from: f })}>
            {label}
          </button>
        ))}
      </div>
      <div className="narrow">
        {error ? (
          <Empty message={error}>
            <button className="btn tonal" onClick={load}>
              <Icon name="refresh" /> Retry
            </button>
          </Empty>
        ) : !deck ? (
          <Spinner />
        ) : !show ? (
          <Empty message="That was everyone. Try another list, or start again">
            <button className="btn tonal" onClick={load}>
              <Icon name="refresh" /> Start again
            </button>
          </Empty>
        ) : (
          <article className="blind" key={show.id}>
            {/* a present, drawn here */}
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <rect x="18" y="52" width="84" height="56" rx="6" fill="var(--secondary-container)" />
              <rect x="12" y="38" width="96" height="20" rx="5" fill="var(--primary)" />
              <rect x="53" y="38" width="14" height="70" fill="var(--tertiary)" />
              <path d="M60 38C44 34 30 26 36 16s20 4 24 22c4-18 18-32 24-22s-8 18-24 22z" fill="none" stroke="var(--tertiary)" strokeWidth="6" strokeLinejoin="round" />
            </svg>
            <p className="muted small-text">{[FORMAT[show.format ?? ''], show.episodes && `${show.episodes} episode${show.episodes === 1 ? '' : 's'}`, ...show.genres].filter(Boolean).join(' · ')}</p>
            <p className="blind-story">{withoutNames(show.description, [show.title, show.english])}</p>
            <div className="pick-buttons">
              <button className="btn outlined" onClick={() => setAt(at + 1)}>
                Not for me
              </button>
              <button className="btn filled" onClick={() => setMet(true)}>
                <Icon name="redeem" /> Show me
              </button>
            </div>
          </article>
        )}
      </div>
      {met && show && (
        <ShowDialog
          show={show}
          kind={kind}
          path={pathOf(show)}
          onClose={() => {
            setMet(false);
            setAt(at + 1);
          }}
          onGo={(to) => nav(to)}
        />
      )}
    </div>
  );
}
