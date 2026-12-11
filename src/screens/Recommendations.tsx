import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { MangaCard } from '../components/manga';
import { Spinner, TopBar } from '../components/ui';
import { db } from '../db';
import { globalSearchPath } from '../lib/routes';

interface RecRow {
  id: string;
  name: string;
  category: string;
}
interface RecItem {
  title: string;
  cover: string;
  url: string;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`The server answered ${r.status}`);
  return r.json();
}

/** "See recommendations", as in TachiyomiSY: what AniList, MangaUpdates and MyAnimeList suggest for this entry. */
export default function Recommendations() {
  const { mangaId = '' } = useParams();
  const manga = useLiveQuery(() => db.manga.get(mangaId), [mangaId]);
  // the source's own title, as the app uses (not one you renamed it to)
  const title = manga?.title ?? '';
  const [rows, setRows] = useState<RecRow[] | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!title) return;
    setRows(null);
    setError(undefined);
    getJson<{ rows: RecRow[] }>(`/recs?title=${encodeURIComponent(title)}`)
      .then((r) => setRows(r.rows))
      .catch((e) => setError(String(e?.message ?? e)));
  }, [title]);

  return (
    <div className="no-nav-page">
      <TopBar back title="Recommendations" subtitle={title || undefined} />
      {manga === null && <div className="center muted" style={{ padding: 32 }}>This entry isn't on this device</div>}
      {error && <div className="center error-text" style={{ padding: 32 }}>{error}</div>}
      {!rows && !error && manga !== null && (
        <div className="center" style={{ padding: 32 }}>
          <Spinner />
        </div>
      )}
      {rows?.map((row) => <RecCarousel key={row.id} row={row} title={title} />)}
      {rows && (
        <p className="muted small-text" style={{ padding: '8px 16px 32px' }}>
          Click a title to search your sources for it. Right-click it to open its page on that site.
        </p>
      )}
    </div>
  );
}

function RecCarousel({ row, title }: { row: RecRow; title: string }) {
  const nav = useNavigate();
  const [state, setState] = useState<{ loading: boolean; error?: string; items: RecItem[] }>({ loading: true, items: [] });
  useEffect(() => {
    let alive = true;
    setState({ loading: true, items: [] });
    getJson<{ items: RecItem[]; error?: string }>(`/recs?title=${encodeURIComponent(title)}&source=${encodeURIComponent(row.id)}`)
      .then((r) => alive && setState({ loading: false, items: r.items, error: r.error }))
      .catch((e) => alive && setState({ loading: false, items: [], error: String(e?.message ?? e) }));
    return () => {
      alive = false;
    };
  }, [row.id, title]);

  return (
    <section style={{ marginBottom: 8 }}>
      <div className="row" style={{ cursor: 'default' }}>
        <div className="body">
          <div className="primary-text" style={{ fontWeight: 500 }}>
            {row.name}
          </div>
          <div className="secondary-text">{row.category}</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, overflowX: 'auto', padding: '0 12px 8px', minHeight: 60 }}>
        {state.loading && <Spinner small />}
        {state.error && <div className="muted small-text error-text" style={{ padding: '8px 4px' }}>{state.error}</div>}
        {!state.loading && !state.error && !state.items.length && <div className="muted small-text" style={{ padding: '8px 4px' }}>No results found</div>}
        {state.items.map((m) => (
          <div
            key={m.url || m.title}
            style={{ width: 120, flexShrink: 0 }}
            title={`${m.title}\nClick: search your sources · Right click: open on ${row.name}`}
            onContextMenu={(e) => {
              if (!m.url) return;
              e.preventDefault();
              window.open(m.url, '_blank', 'noopener');
            }}
          >
            <MangaCard title={m.title} cover={m.cover || undefined} mode="comfortable" onClick={() => nav(globalSearchPath(m.title))} />
          </div>
        ))}
      </div>
    </section>
  );
}
