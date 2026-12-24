// Anime → Season: what airs this season (or another), from AniList; the ones in your library are marked.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover, MangaCard, MangaGrid } from '../components/manga';
import { NextEpisode, RemindButton, TrailerDialog } from '../components/SeriesExtras';
import { Dialog, Empty, Icon, IconButton, OverflowMenu, Spinner, TopBar } from '../components/ui';
import { db } from '../db';
import { foldTitle, FORMAT, getSeason, inText, moveSeason, seasonName, seasonOf, SEASONS, type Season, type Show } from '../lib/anilist';
import { animePath } from '../lib/anime';
import { loadReminders, reminderStore, setReminder } from '../lib/reminders';
import { errorMessage } from '../lib/store';
import { useSettings } from '../settings';

type Kind = 'all' | 'tv' | 'movies' | 'library' | 'reminders';
type Sort = 'popular' | 'score' | 'next';
const KINDS: Record<Kind, string> = { all: 'All', tv: 'Series', movies: 'Movies', library: 'In my library', reminders: 'Reminders' };
const SORTS: Record<Sort, string> = { popular: 'Most popular', score: 'Best rated', next: 'Next episode' };

export default function SeasonScreen() {
  const nav = useNavigate();
  const st = useSettings();
  const [params, setParams] = useSearchParams();
  const now = seasonOf(new Date());
  const [y, s] = (params.get('s') ?? '').split('-');
  const at = SEASONS.includes(s as Season) && Number(y) ? { year: Number(y), season: s as Season } : now;
  const key = `${at.year}-${at.season}`;
  const [loaded, setLoaded] = useState<{ key: string; items?: Show[]; error?: string }>();
  const [kind, setKind] = useState<Kind>(params.get('list') === 'reminders' ? 'reminders' : 'all');
  const reminders = reminderStore.use();
  useEffect(() => void loadReminders(), []);
  const [sort, setSort] = useState<Sort>('popular');
  const [open, setOpen] = useState<Show | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    getSeason(at.year, at.season).then(
      (items) => live && setLoaded({ key, items }),
      (e) => live && setLoaded({ key, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useLiveQuery(async () => new Map((await db.anime.where('favorite').equals(1).toArray()).map((a) => [foldTitle(a.title), a.id])), []);
  const inLibrary = (x: Show) => x.names.map((n) => mine?.get(n)).find(Boolean);
  const cur = loaded?.key === key ? loaded : undefined;
  const items = useMemo(() => {
    const list = (cur?.items ?? []).filter((x) => (kind === 'tv' ? x.format !== 'MOVIE' : kind === 'movies' ? x.format === 'MOVIE' : kind === 'library' ? inLibrary(x) : true));
    if (sort === 'score') return [...list].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    if (sort === 'next') return [...list].sort((a, b) => (a.next?.at ?? Infinity) - (b.next?.at ?? Infinity));
    return list;
  }, [cur, kind, sort, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (by: number) => {
    const n = moveSeason(at, by);
    setParams({ s: `${n.year}-${n.season}` }, { replace: true });
  };
  const has = open && inLibrary(open);
  const mode = st.displayMode;
  return (
    <div className="no-nav-page">
      <TopBar
        back
        backTo="/anime"
        title={seasonName(at)}
        subtitle={key === `${now.year}-${now.season}` ? 'This season' : undefined}
        actions={
          <>
            <IconButton icon="chevron_left" label="Season before" onClick={() => go(-1)} />
            <IconButton icon="chevron_right" label="Next season" onClick={() => go(1)} />
            <OverflowMenu icon="sort" label="Sort" items={(Object.keys(SORTS) as Sort[]).map((x) => ({ label: SORTS[x], icon: x === sort ? 'check' : 'blank', onClick: () => setSort(x) }))} />
          </>
        }
      />
      <div className="chip-row">
        {(Object.keys(KINDS) as Kind[]).filter((k) => k !== 'reminders' || reminders).map((k) => (
          <button key={k} className={`chip${k === kind ? ' selected' : ''}`} aria-pressed={k === kind} onClick={() => setKind(k)}>
            {KINDS[k]}
            {k === 'reminders' && !!reminders?.length && ` (${reminders.length})`}
          </button>
        ))}
      </div>
      {kind === 'reminders' ? (
        !reminders?.length ? (
          <Empty message="No reminders yet. Open an anime that's airing or about to, and press Tell me when it airs." />
        ) : (
          <div className="list container" style={{ maxWidth: 820 }}>
            {reminders.map((r) => {
              const path = r.names.map((n) => mine?.get(n)).find(Boolean);
              return (
                <div key={r.id} className="row share-row" role="button" tabIndex={0} onClick={() => nav(path ? animePath(path) : `/anime/search?${new URLSearchParams({ q: r.title })}`)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && e.currentTarget.click()}>
                  <Cover src={r.cover ?? undefined} className="cover share-cover" />
                  <div className="body">
                    <div className="primary-text" style={{ whiteSpace: 'normal' }}>
                      {r.title}
                    </div>
                    <div className="secondary-text small-text wrap">{r.next ? <NextEpisode next={r.next} /> : 'No date yet for the next episode'}</div>
                  </div>
                  <IconButton
                    icon="notifications_off"
                    label={`No more reminders for ${r.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void setReminder(r, false);
                    }}
                  />
                </div>
              );
            })}
          </div>
        )
      ) : !cur ? (
        <Spinner />
      ) : cur.error ? (
        <Empty message={cur.error}>
          <button className="btn tonal" onClick={() => (setLoaded(undefined), setRetry(retry + 1))}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      ) : !items.length ? (
        <Empty message={kind === 'library' ? 'Nothing in your library is from this season' : 'Nothing is known about this season yet'} />
      ) : (
        <MangaGrid mode={mode} columns={st.columns}>
          {items.map((x) => (
            <MangaCard
              key={x.id}
              title={x.title}
              cover={x.cover ?? undefined}
              mode={mode}
              subtitle={[FORMAT[x.format ?? ''], x.studio, x.next && `Episode ${x.next.episode} ${inText(x.next.at)}`].filter(Boolean).join(' · ')}
              badges={[
                ...(inLibrary(x) ? [{ text: 'In library', kind: 'lib' as const }] : []),
                ...(sort === 'score' && x.score ? [{ text: `${x.score}%`, kind: 'lang' as const }] : sort === 'next' && x.next ? [{ text: inText(x.next.at), kind: 'lang' as const }] : []),
              ]}
              onClick={() => setOpen(x)}
            />
          ))}
        </MangaGrid>
      )}
      {open && <ShowDialog show={open} library={has || undefined} onClose={() => setOpen(null)} onGo={(to) => nav(to)} />}
    </div>
  );
}

function ShowDialog({ show, library, onClose, onGo }: { show: Show; library?: string; onClose: () => void; onGo: (to: string) => void }) {
  const [trailer, setTrailer] = useState(false);
  if (trailer) return <TrailerDialog id={show.trailer!} title={show.title} onClose={() => setTrailer(false)} />;
  return (
    <Dialog
      title={show.title}
      onClose={onClose}
      actions={
        <>
          <a className="btn text" style={{ marginRight: 'auto' }} href={show.url} target="_blank" rel="noopener noreferrer">
            AniList
          </a>
          <button className="btn text" onClick={onClose}>
            Close
          </button>
          <button className="btn filled" onClick={() => onGo(library ? animePath(library) : `/anime/search?${new URLSearchParams({ q: show.english ?? show.title })}`)}>
            {library ? 'Open' : 'Find in my sources'}
          </button>
        </>
      }
    >
      <div className="show-head">
        {show.cover && <img src={show.cover} alt="" />}
        <div>
          {show.english && <div className="muted">{show.english}</div>}
          <div className="muted small-text">
            {[FORMAT[show.format ?? ''], show.episodes && `${show.episodes} episode${show.episodes === 1 ? '' : 's'}`, show.studio, show.score && `${show.score}% on AniList`].filter(Boolean).join(' · ')}
          </div>
          <NextEpisode next={show.next} />
          {show.trailer && (
            <button className="btn small tonal" onClick={() => setTrailer(true)}>
              <Icon name="smart_display" /> Trailer
            </button>
          )}
          <RemindButton show={show} />
        </div>
      </div>
      <div className="chips" style={{ margin: '12px 0' }}>
        {show.genres.map((g) => (
          <span key={g} className="chip">
            {g}
          </span>
        ))}
      </div>
      {show.description && <p style={{ whiteSpace: 'pre-line' }}>{show.description}</p>}
    </Dialog>
  );
}
