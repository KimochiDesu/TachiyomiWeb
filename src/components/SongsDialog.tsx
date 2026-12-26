// A show's opening and ending songs, with thirty seconds of each to listen to.
import { useEffect, useRef, useState } from 'react';
import { getSongs, type Song } from '../lib/anilist';
import { errorMessage, toast } from '../lib/store';
import { Dialog, Icon, IconButton, Spinner } from './ui';

export function SongsDialog({ id, title, onClose }: { id: number; title: string; onClose: () => void }) {
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => void getSongs(id).then(setSongs, (e) => setError(errorMessage(e))), [id]);
  const toggle = (s: Song) => {
    const a = audio.current!;
    if (playing === s.sample) return a.pause();
    a.src = s.sample!;
    a.volume = 0.6;
    a.play().then(() => setPlaying(s.sample!), () => toast("It didn't play"));
  };
  return (
    <Dialog
      title="Songs"
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <audio ref={audio} onPause={() => setPlaying('')} onEnded={() => setPlaying('')} />
      {!songs ? (
        error ? <p className="muted center">{error}</p> : <Spinner />
      ) : !songs.length ? (
        <p className="muted center">No songs are known for it.</p>
      ) : (
        (['opening', 'ending'] as const).map((kind) => {
          const list = songs.filter((s) => s.kind === kind);
          return (
            !!list.length && (
              <div key={kind}>
                <div className="list-header">{kind === 'opening' ? 'Openings' : 'Endings'}</div>
                {list.map((s, i) => (
                  <div key={i} className="row" style={{ cursor: 'default' }}>
                    {s.sample ? (
                      <IconButton icon={playing === s.sample ? 'pause_circle' : 'play_circle'} filled label={playing === s.sample ? `Stop ${s.name}` : `Listen to ${s.name}`} active={playing === s.sample} onClick={() => toggle(s)} />
                    ) : (
                      <span className="icon-btn" style={{ visibility: 'hidden' }} />
                    )}
                    <div className="body">
                      <div className="primary-text" style={{ whiteSpace: 'normal' }}>{s.name}</div>
                      <div className="secondary-text small-text">{[s.artist, s.episodes].filter(Boolean).join(' · ')}</div>
                    </div>
                    <a className="icon-btn" href={`https://www.youtube.com/results?${new URLSearchParams({ search_query: `${s.name} ${s.artist ?? title}` })}`} target="_blank" rel="noopener noreferrer" title="Find the whole song on YouTube" aria-label={`Find ${s.name} on YouTube`}>
                      <Icon name="open_in_new" />
                    </a>
                  </div>
                ))}
              </div>
            )
          );
        })
      )}
      {songs?.some((s) => s.sample) && (
        <p className="muted small-text" style={{ padding: '0 24px' }}>
          Thirty seconds of each, from iTunes.
        </p>
      )}
    </Dialog>
  );
}
