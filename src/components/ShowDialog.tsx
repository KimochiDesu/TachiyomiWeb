import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FORMAT, type Show } from '../lib/anilist';
import { useSettings } from '../settings';
import { MangaCard, MangaGrid } from './manga';
import { NextEpisode, RemindButton, TrailerDialog, useInLibrary } from './SeriesExtras';
import { Dialog, Icon } from './ui';

/** What AniList says about a series; path: its page, when it's in your library. */
export function ShowDialog({ show, kind, path, note, onClose, onGo }: { show: Show; kind: 'anime' | 'manga'; path?: string; note?: string; onClose: () => void; onGo: (to: string) => void }) {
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
          <button className="btn filled" onClick={() => onGo(path ?? `${kind === 'anime' ? '/anime/search' : '/browse/global'}?${new URLSearchParams({ q: show.english ?? show.title })}`)}>
            {path ? 'Open' : 'Find in my sources'}
          </button>
        </>
      }
    >
      <div className="show-head">
        {show.cover && <img src={show.cover} alt="" />}
        <div>
          {show.english && <div className="muted">{show.english}</div>}
          {note && <div className="small-text show-note">{note}</div>}
          <div className="muted small-text">
            {[FORMAT[show.format ?? ''], show.episodes && `${show.episodes} episode${show.episodes === 1 ? '' : 's'}`, show.studio, show.score && `${show.score}% on AniList`].filter(Boolean).join(' · ')}
          </div>
          <NextEpisode next={show.next} />
          {show.trailer && (
            <button className="btn small tonal" onClick={() => setTrailer(true)}>
              <Icon name="smart_display" /> Trailer
            </button>
          )}
          {kind === 'anime' && <RemindButton show={show} />}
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

/** Series from AniList as covers; one opens what AniList says about it. */
export function ShowGrid({ items, kind, ranked, note }: { items: Show[]; kind: 'anime' | 'manga'; ranked?: boolean; note?: (x: Show) => string | undefined }) {
  const nav = useNavigate();
  const st = useSettings();
  const inLibrary = useInLibrary();
  const [open, setOpen] = useState<Show | null>(null);
  const pathOf = (x: Show) => inLibrary({ kind, names: x.names });
  return (
    <>
      <MangaGrid mode={st.displayMode} columns={st.columns}>
        {items.map((x, i) => (
          <MangaCard
            key={x.id}
            title={x.title}
            cover={x.cover ?? undefined}
            mode={st.displayMode}
            subtitle={note?.(x) ?? [ranked && `${i + 1}`, FORMAT[x.format ?? ''], x.score && `${x.score}%`].filter(Boolean).join(' · ')}
            badges={pathOf(x) ? [{ text: 'In library', kind: 'lib' }] : []}
            onClick={() => setOpen(x)}
          />
        ))}
      </MangaGrid>
      {open && <ShowDialog show={open} kind={kind} path={pathOf(open)} note={note?.(open)} onClose={() => setOpen(null)} onGo={(to) => nav(to)} />}
    </>
  );
}
