// More → What can I finish?: series of your library that fit in the time you have, and the ones you left behind.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, Icon, Spinner, Tabs, TopBar } from '../components/ui';
import { inText } from '../lib/anilist';
import { animePath } from '../lib/anime';
import { fitting, leftBehind, type Leftover } from '../lib/days';
import { loadLeftovers } from '../lib/leftover';
import { mangaPath } from '../lib/routes';
import { timeLeftText } from '../lib/timeLeft';

const TIMES: [number, string][] = [[0.5, '30 minutes'], [1, 'An hour'], [2, '2 hours'], [4, 'An evening'], [10, 'A day off'], [20, 'A weekend']];
const AGES: [number, string][] = [[30, 'A month'], [90, '3 months'], [180, 'Half a year'], [365, 'A year']];

export default function Leftovers() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const behind = params.get('list') === 'behind';
  const [all, setAll] = useState<Leftover[] | null>(null);
  const [hours, setHours] = useState(2);
  const [days, setDays] = useState(30);
  const [kind, setKind] = useState<'all' | 'manga' | 'anime'>('all');
  useEffect(() => void loadLeftovers().then(setAll, () => setAll([])), []);
  const both = !!all?.some((x) => x.kind === 'anime') && all.some((x) => x.kind === 'manga');
  const mine = (all ?? []).filter((x) => kind === 'all' || x.kind === kind);
  const shown = behind ? leftBehind(mine, days) : fitting(mine, hours * 3600e3);
  const text = (x: Leftover) => {
    const what = x.kind === 'manga' ? 'chapter' : 'episode';
    return [
      behind && `${x.kind === 'manga' ? 'Read' : 'Watched'} ${inText(x.last)}`,
      `${x.left.toLocaleString()} ${what}${x.left === 1 ? '' : 's'} left`,
      timeLeftText(x.ms),
      !behind && !x.started && 'not started',
    ]
      .filter(Boolean)
      .join(' · ');
  };
  return (
    <div className="no-nav-page">
      <TopBar back title={behind ? 'Left behind' : 'What can I finish?'} />
      <Tabs
        fill
        value={behind ? 'behind' : 'finish'}
        onChange={(t) => setParams(t === 'behind' ? { list: 'behind' } : {}, { replace: true })}
        tabs={[
          { value: 'finish', label: 'What can I finish?' },
          { value: 'behind', label: 'Left behind' },
        ]}
      />
      <div className="narrow">
        <p className="muted small-text" style={{ padding: '12px 16px 8px', margin: 0 }}>
          {behind ? "Series you began and haven't opened for at least:" : 'How much time do you have?'}
        </p>
        <div className="chip-row" style={{ flexWrap: 'wrap' }}>
          {(behind ? AGES : TIMES).map(([n, label]) => {
            const on = n === (behind ? days : hours);
            return (
              <button key={n} className={`chip${on ? ' selected' : ''}`} aria-pressed={on} onClick={() => (behind ? setDays(n) : setHours(n))}>
                {label}
              </button>
            );
          })}
          {both && (
            <>
              <span className="chip-gap" />
              {(['all', 'manga', 'anime'] as const).map((k) => (
                <button key={k} className={`chip${k === kind ? ' selected' : ''}`} aria-pressed={k === kind} onClick={() => setKind(k)}>
                  {k === 'all' ? 'All' : k === 'manga' ? 'Manga' : 'Anime'}
                </button>
              ))}
            </>
          )}
        </div>
        {!all ? (
          <Spinner />
        ) : !shown.length ? (
          <Empty message={behind ? 'Nothing left behind for that long' : 'Nothing fits in that time'}>
            {!behind && (
              <p className="small-text muted" style={{ maxWidth: 380, textAlign: 'center' }}>
                The time comes from how long your last chapters took, so read a few first. Anything finished isn't counted.
              </p>
            )}
          </Empty>
        ) : (
          <div className="list">
            {shown.slice(0, 100).map((x) => (
              <button type="button" key={`${x.kind}-${x.id}`} className="row share-row entry-row" onClick={() => nav(x.kind === 'anime' ? animePath(x.id) : mangaPath(x.id))}>
                <Cover src={x.cover} className="cover share-cover" />
                <span className="body">
                  <span className="primary-text">{x.title}</span>
                  <span className="secondary-text small-text wrap">{text(x)}</span>
                </span>
                <Icon name={x.kind === 'anime' ? 'movie' : 'menu_book'} className="muted" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
