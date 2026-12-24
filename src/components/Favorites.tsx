// Up to six favorites on a profile: covers that open the series; on your own, a way to choose them.
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { openShared } from '../lib/openShared';
import { animeSeriesOf, seriesOf, setFavorites, type SharedSeries } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { Cover } from './manga';
import { Dialog, Icon } from './ui';

const MAX = 6;
const keyOf = (s: SharedSeries) => `${s.kind === 'anime' ? 'anime' : 'manga'}:${s.sourceId}:${s.url}`;

export function Favorites({ list, mine, onChange, onOpen }: { list: SharedSeries[]; mine: boolean; onChange: (l: SharedSeries[]) => void; onOpen: () => void }) {
  const nav = useNavigate();
  const [choosing, setChoosing] = useState(false);
  if (!list.length && !mine) return null;
  return (
    <section className="favorites">
      <div className="favorites-head">
        <b>Favorites</b>
        {mine && (
          <button className="btn small text" onClick={() => setChoosing(true)}>
            {list.length ? 'Change' : 'Choose'}
          </button>
        )}
      </div>
      {list.length ? (
        <div className="favorites-row">
          {list.map((s) => (
            <button
              key={keyOf(s)}
              title={s.title}
              aria-label={s.title}
              onClick={() =>
                openShared(s).then(
                  (to) => (onOpen(), nav(to)),
                  (e) => toast(errorMessage(e)),
                )
              }
            >
              <Cover src={s.thumbnailUrl} />
            </button>
          ))}
        </div>
      ) : (
        <p className="muted small-text">Show up to {MAX} series on your profile.</p>
      )}
      {choosing && <ChooseDialog list={list} onClose={() => setChoosing(false)} onChange={onChange} />}
    </section>
  );
}

function ChooseDialog({ list, onClose, onChange }: { list: SharedSeries[]; onClose: () => void; onChange: (l: SharedSeries[]) => void }) {
  const [chosen, setChosen] = useState(list);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const library = useLiveQuery(async () => {
    const manga = await db.manga.where('favorite').equals(1).toArray();
    const anime = await db.anime.where('favorite').equals(1).toArray();
    // files on this device can't be opened by others
    return [...manga.filter((m) => m.sourceId !== '0').map((m) => ({ ...seriesOf(m), kind: 'manga' as const })), ...anime.map(animeSeriesOf)].sort((a, b) => a.title.localeCompare(b.title));
  }, []);
  const has = (s: SharedSeries) => chosen.findIndex((x) => keyOf(x) === keyOf(s));
  const toggle = (s: SharedSeries) => {
    if (has(s) >= 0) setChosen(chosen.filter((x) => keyOf(x) !== keyOf(s)));
    else if (chosen.length >= MAX) toast(`At most ${MAX}: take one away first`);
    else setChosen([...chosen, s]);
  };
  const found = (library ?? []).filter((s) => s.title.toLowerCase().includes(q.trim().toLowerCase()));
  const shown = q.trim() ? found : [...chosen, ...found.filter((s) => has(s) < 0)];
  return (
    <Dialog
      title={`Favorites (${chosen.length} of ${MAX})`}
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                onChange(await setFavorites(chosen));
                onClose();
              } catch (e) {
                toast(errorMessage(e));
                setBusy(false);
              }
            }}
          >
            Save
          </button>
        </>
      }
    >
      <p className="muted small-text" style={{ marginTop: 0 }}>
        Everyone on this server sees them, in the order you tap them.
      </p>
      <input className="textfield" style={{ width: '100%' }} type="search" placeholder="Search your library" aria-label="Search your library" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="favorites-grid">
        {/* shortcut: the first 60; search finds the rest */}
        {shown.slice(0, 60).map((s) => {
          const at = has(s);
          return (
            <button key={keyOf(s)} type="button" className={at >= 0 ? 'chosen' : undefined} aria-pressed={at >= 0} onClick={() => toggle(s)}>
              <Cover src={s.thumbnailUrl} />
              {at >= 0 && <span className="favorite-number">{at + 1}</span>}
              <span className="favorite-title">{s.title}</span>
            </button>
          );
        })}
      </div>
      {library && !shown.length && (
        <p className="muted center">
          <Icon name="search_off" /> Nothing found
        </p>
      )}
    </Dialog>
  );
}
