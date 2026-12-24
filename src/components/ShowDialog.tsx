import { useState } from 'react';
import { FORMAT, type Show } from '../lib/anilist';
import { NextEpisode, RemindButton, TrailerDialog } from './SeriesExtras';
import { Dialog, Icon } from './ui';

/** What AniList says about a series; path: its page, when it's in your library. */
export function ShowDialog({ show, kind, path, onClose, onGo }: { show: Show; kind: 'anime' | 'manga'; path?: string; onClose: () => void; onGo: (to: string) => void }) {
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
