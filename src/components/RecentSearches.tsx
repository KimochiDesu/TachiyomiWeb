import { recentStore } from '../lib/recentSearches';
import { Icon, IconButton } from './ui';

/** What you searched for before, while nothing is typed yet. */
export function RecentSearches({ onPick }: { onPick: (q: string) => void }) {
  const list = recentStore.use();
  if (!list.length) return null;
  return (
    <div className="narrow">
      <div className="list-header" style={{ display: 'flex', alignItems: 'center' }}>
        <span style={{ flex: 1 }}>Searched before</span>
        <button className="btn text small" onClick={() => recentStore.set([])}>
          Clear
        </button>
      </div>
      {list.map((q) => (
        <div key={q} className="recent-search">
          <button type="button" className="row entry-row" onClick={() => onPick(q)}>
            <Icon name="history" className="muted" />
            <span className="body">{q}</span>
          </button>
          <IconButton icon="close" label={`Forget ${q}`} onClick={() => recentStore.set((l) => l.filter((x) => x !== q))} />
        </div>
      ))}
    </div>
  );
}
