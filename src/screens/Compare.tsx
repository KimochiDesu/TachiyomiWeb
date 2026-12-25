// More → Compare two series: side by side, to choose what to begin.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Dialog, Icon, Spinner, TopBar } from '../components/ui';
import { db, displayInfo, STATUS_LABEL } from '../db';
import { getShow, inText, matches, type SeriesShow } from '../lib/anilist';
import { animePath } from '../lib/anime';
import type { Leftover } from '../lib/days';
import { loadLeftovers } from '../lib/leftover';
import { mangaPath } from '../lib/routes';
import { timeLeftText } from '../lib/timeLeft';
import { sourceName } from '../sources';

interface Side extends Leftover {
  status: string;
  genres: string[];
  by?: string;
  source: string;
  description?: string;
}

async function load(): Promise<Side[]> {
  const manga = new Map((await db.manga.where('favorite').equals(1).toArray()).map((m) => [m.id, m]));
  const anime = new Map((await db.anime.where('favorite').equals(1).toArray()).map((a) => [a.id, a]));
  return (await loadLeftovers()).flatMap((x): Side[] => {
    const m = x.kind === 'manga' ? manga.get(x.id) : undefined;
    const i = m ? displayInfo(m) : anime.get(x.id);
    return i ? [{ ...x, status: STATUS_LABEL[i.status], genres: i.genres, by: i.author, source: m ? sourceName(m.sourceId) : '', description: i.description }] : [];
  });
}

function Choose({ list, onPick, onClose }: { list: Side[]; onPick: (x: Side) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const shown = q.trim() ? matches(list, (x) => x.title, q, 40) : [...list].sort((a, b) => b.last - a.last).slice(0, 40);
  return (
    <Dialog
      title="Choose a series"
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Cancel
        </button>
      }
    >
      <div style={{ padding: '0 24px 8px' }}>
        <input className="textfield" type="search" autoFocus placeholder="Search your library" aria-label="Search your library" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.map((x) => (
        <button key={x.id} type="button" className="row share-row entry-row" onClick={() => onPick(x)}>
          <Cover src={x.cover} className="cover share-cover" />
          <span className="body">
            <span className="primary-text">{x.title}</span>
            <span className="secondary-text small-text">{x.kind === 'anime' ? 'Anime' : 'Manga'}</span>
          </span>
        </button>
      ))}
      {!shown.length && <p className="muted center">Nothing like that in your library</p>}
    </Dialog>
  );
}

export default function Compare() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [all, setAll] = useState<Side[] | null>(null);
  const [choosing, setChoosing] = useState<'a' | 'b' | null>(null);
  const [known, setKnown] = useState<Record<string, SeriesShow | null>>({});
  useEffect(() => void load().then(setAll, () => setAll([])), []);
  const find = (k: 'a' | 'b') => all?.find((x) => x.id === params.get(k));
  const [a, b] = [find('a'), find('b')];
  useEffect(() => {
    for (const x of [a, b]) if (x && !(x.id in known)) getShow(x.kind, x.title).then((s) => setKnown((k) => ({ ...k, [x.id]: s })), () => {});
  }, [a?.id, b?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (label: string, of: (x: Side) => string | number | null | undefined) => {
    const [va, vb] = [a && of(a), b && of(b)];
    return va || vb ? (
      <tr>
        <td>{va || '–'}</td>
        <th scope="row">{label}</th>
        <td>{vb || '–'}</td>
      </tr>
    ) : null;
  };
  const same = a && b ? a.genres.filter((g) => b.genres.some((x) => x.toLowerCase() === g.toLowerCase())) : [];
  const side = (k: 'a' | 'b', x: Side | undefined) => (
    <div className="versus-side">
      <button type="button" onClick={() => setChoosing(k)} aria-label={x ? `${x.title}: choose another` : 'Choose a series'}>
        {x ? <Cover src={x.cover} className="cover" /> : <span className="cover versus-empty"><Icon name="add" /></span>}
      </button>
      <b>{x?.title ?? 'Choose a series'}</b>
      {x && (
        <button className="btn tonal small" onClick={() => nav(x.kind === 'anime' ? animePath(x.id) : mangaPath(x.id))}>
          Open
        </button>
      )}
    </div>
  );
  return (
    <div className="no-nav-page">
      <TopBar back title="Compare two series" />
      {!all ? (
        <Spinner />
      ) : (
        <div className="narrow">
          <div className="versus">
            {side('a', a)}
            <Icon name="compare_arrows" />
            {side('b', b)}
          </div>
          {(a || b) && (
            <table className="versus-table">
              <tbody>
                {row('Left', (x) => (x.left ? `${x.left} ${x.kind === 'manga' ? 'chapter' : 'episode'}${x.left === 1 ? '' : 's'}` : 'Nothing'))}
                {row('Time', (x) => timeLeftText(x.ms).replace(' to finish', ''))}
                {row('Status', (x) => x.status)}
                {row('Rated', (x) => known[x.id]?.score && `${known[x.id]!.score}%`)}
                {row('Last opened', (x) => (x.last ? inText(x.last) : 'Never'))}
                {row('Made by', (x) => x.by)}
                {row('Source', (x) => x.source)}
                {row('Only here', (x) => (a && b ? x.genres.filter((g) => !same.includes(g) && !same.some((s) => s.toLowerCase() === g.toLowerCase())).slice(0, 6).join(', ') : x.genres.slice(0, 6).join(', ')))}
              </tbody>
            </table>
          )}
          {same.length > 0 && (
            <p className="versus-same">
              <span className="muted small-text">Both are</span> {same.join(', ')}
            </p>
          )}
          {a && b && (
            <div className="versus-story">
              {[a, b].map((x) => (
                <p key={x.id} className="muted small-text">
                  {x.description?.slice(0, 260)}
                  {(x.description?.length ?? 0) > 260 && '…'}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
      {choosing && all && (
        <Choose
          list={all.filter((x) => x.id !== (choosing === 'a' ? b : a)?.id)}
          onClose={() => setChoosing(null)}
          onPick={(x) => {
            const next = new URLSearchParams(params);
            next.set(choosing, x.id);
            setParams(next, { replace: true });
            setChoosing(null);
          }}
        />
      )}
    </div>
  );
}
