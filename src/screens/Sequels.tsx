// More → Sequels: what follows the things you finished, and the anime made of the manga you read, when they aren't in
// your library yet (server/sequels.mjs).
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, IconButton, Spinner, Switch, TopBar } from '../components/ui';
import { errorMessage, toast } from '../lib/store';

interface Sequels {
  alerts: boolean;
  /** the server doesn't look them up */
  off: boolean;
  finished: number;
  checked: number;
  items: { of: string; kind: 'manga' | 'anime'; relation: string; id: number; title: string; status: string; year: number | null; url: string; cover: string | null; news: number }[];
}
const STATUS: Record<string, string> = { NOT_YET_RELEASED: 'Not out yet', RELEASING: 'Ongoing', FINISHED: 'Finished', HIATUS: 'On hiatus' };

async function call(body?: unknown): Promise<Sequels> {
  const r = await fetch('/__sequels', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await r.json().catch(() => ({ error: "This server doesn't look for sequels" }));
  if (!r.ok || data.error) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}

export default function Sequels() {
  const nav = useNavigate();
  const [s, setS] = useState<Sequels | null>(null);
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const adapted = params.get('list') === 'anime';
  const items = s?.items.filter((i) => (i.relation === 'Anime') === adapted) ?? [];
  useEffect(() => void call().then(setS, (e) => setError(errorMessage(e))), []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Sequels and anime" />
      <div className="chip-row">
        {[false, true].map((x) => (
          <button key={String(x)} className={`chip${x === adapted ? ' selected' : ''}`} aria-pressed={x === adapted} onClick={() => setParams(x ? { list: 'anime' } : {}, { replace: true })}>
            {x ? 'Anime of your manga' : 'Sequels'}
          </button>
        ))}
      </div>
      {error ? (
        <Empty message={error} />
      ) : !s ? (
        <Spinner />
      ) : (
        <div className="list container" style={{ maxWidth: 820 }}>
          <div className="row" onClick={() => call({ alerts: !s.alerts }).then(setS, (e) => toast(errorMessage(e)))}>
            <div className="body">
              <div className="primary-text">Tell me about new ones</div>
              <div className="secondary-text wrap">When something you finished gets a new season, sequel, side story or spin-off, when a manga you read gets an anime, or when one that was announced starts</div>
            </div>
            <Switch label="Tell me about new ones" checked={s.alerts} onChange={(alerts) => void call({ alerts }).then(setS, (e) => toast(errorMessage(e)))} />
          </div>
          <p className="muted small-text" style={{ padding: '0 16px' }}>
            {s.off
              ? "The people who run this server turned these lookups off."
              : s.checked < s.finished
                ? `Looking up what you read and finished on AniList: ${s.checked} of ${s.finished} so far.`
                : `From AniList, for the ${s.finished} series in your library you're reading or have finished. Looked up again every week.`}
          </p>
          {items.map((i) => (
            <div key={i.id} className="row share-row" onClick={() => nav(i.kind === 'anime' ? `/anime/search?${new URLSearchParams({ q: i.title })}` : `/browse/global?${new URLSearchParams({ q: i.title })}`)}>
              <Cover src={i.cover ?? undefined} className="cover share-cover" />
              <div className="body">
                <div className="primary-text" style={{ whiteSpace: 'normal' }}>
                  {i.title}
                  {i.news > 0 && <span className="new-tag">New</span>}
                </div>
                <div className="secondary-text small-text wrap">
                  {adapted ? 'Made from' : `${i.relation} of`} {i.of}
                </div>
                <div className="secondary-text small-text">{[i.kind === 'anime' ? 'Anime' : 'Manga', i.year, STATUS[i.status]].filter(Boolean).join(' · ')}</div>
              </div>
              <IconButton
                icon="open_in_new"
                label="Open on AniList"
                onClick={(e) => {
                  e.stopPropagation();
                  window.open(i.url, '_blank', 'noopener');
                }}
              />
            </div>
          ))}
          {!s.off && !items.length && s.checked === s.finished && <Empty message={adapted ? 'No manga you read has an anime you miss' : s.finished ? 'Nothing you finished has a sequel you miss' : 'Finish something first: what follows it shows up here'} />}
        </div>
      )}
    </div>
  );
}
