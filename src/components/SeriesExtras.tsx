// On a series' page: when its next episode airs, its trailer, and its characters with who voices them (AniList).
import { useEffect, useState } from 'react';
import { getShow, inText, type Character, type Show } from '../lib/anilist';
import { Dialog, Icon } from './ui';

/** Plays a trailer from YouTube; nothing is asked of YouTube before this opens. */
export function TrailerDialog({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return (
    <Dialog
      title={title}
      className="trailer-dialog"
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <iframe className="trailer" src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1`} title={`Trailer of ${title}`} allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
    </Dialog>
  );
}

export function NextEpisode({ next }: { next: Show['next'] }) {
  if (!next || next.at < Date.now()) return null;
  return (
    <span className="next-episode" title="When it airs in Japan. Sources usually have it a little later.">
      <Icon name="schedule" />
      Episode {next.episode} airs {inText(next.at)} ({new Date(next.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })})
    </span>
  );
}

export function SeriesExtras({ kind, title }: { kind: 'anime' | 'manga'; title: string }) {
  const [show, setShow] = useState<(Show & { characters: Character[] }) | null>(null);
  const [trailer, setTrailer] = useState(false);
  useEffect(() => {
    let live = true;
    setShow(null);
    // AniList doesn't know it, or can't be asked now: the page is complete without this
    getShow(kind, title).then((s) => live && setShow(s), () => {});
    return () => {
      live = false;
    };
  }, [kind, title]);
  if (!show || (!show.characters.length && !show.trailer && !show.next)) return null;
  return (
    <section className="series-extras">
      {(show.next || show.trailer) && (
        <div className="series-extras-line">
          <NextEpisode next={show.next} />
          {show.trailer && (
            <button className="btn small tonal" onClick={() => setTrailer(true)}>
              <Icon name="smart_display" /> Trailer
            </button>
          )}
        </div>
      )}
      {show.characters.length > 0 && (
        <>
          <div className="list-header">Characters</div>
          <ul className="cast" aria-label="Characters">
            {show.characters.map((c, i) => (
              <li key={i}>
                <div className="cast-pictures">
                  {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="cast-none" />}
                  {c.voice?.image && <img className="cast-voice" src={c.voice.image} alt="" loading="lazy" />}
                </div>
                <b>{c.name}</b>
                {c.voice ? (
                  <a className="small-text muted" href={c.voice.url} target="_blank" rel="noopener noreferrer" title={`${c.voice.name}, Japanese voice (opens AniList)`}>
                    {c.voice.name}
                  </a>
                ) : (
                  <span className="small-text muted">{c.main ? 'Main' : 'Supporting'}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {trailer && <TrailerDialog id={show.trailer!} title={show.title} onClose={() => setTrailer(false)} />}
    </section>
  );
}
