// The bar of the anime player: play, time, sound, full screen and the line to seek on. Ours rather than the browser's,
// as the browser's full screen takes only the video and leaves what's drawn over it (Skip opening, Next episode) behind.
import { useEffect, useReducer, useRef, useState } from 'react';
import { formatSeconds } from '../lib/anime';
import { Icon } from './ui';

/** An iPhone can't put a part of a page in full screen: the browser's own bar stays there. */
export const OWN_BAR = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;

const EVENTS = ['timeupdate', 'durationchange', 'play', 'pause', 'volumechange', 'progress', 'seeking', 'seeked', 'waiting', 'playing', 'emptied'];

export function PlayerBar({ video, shown, full, onFullscreen }: { video: React.RefObject<HTMLVideoElement>; shown: boolean; full: boolean; onFullscreen: () => void }) {
  const [, update] = useReducer((n: number) => n + 1, 0);
  const [waiting, setWaiting] = useState(false);
  // while the line is dragged the video stays where it is, and goes there once on letting go (a watch party would follow each step)
  const dragging = useRef(false);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const on = (e: Event) => {
      if (e.type === 'waiting') setWaiting(true);
      else if (e.type === 'playing' || e.type === 'emptied' || e.type === 'pause') setWaiting(false);
      update();
    };
    EVENTS.forEach((n) => el.addEventListener(n, on));
    update();
    return () => EVENTS.forEach((n) => el.removeEventListener(n, on));
  }, [video]);

  const el = video.current;
  if (!el) return null;
  const length = Number.isFinite(el.duration) ? el.duration : 0;
  const at = drag ?? el.currentTime;
  let loaded = 0;
  for (let i = 0; i < el.buffered.length; i++) if (el.buffered.start(i) <= el.currentTime + 0.5) loaded = Math.max(loaded, el.buffered.end(i));
  const percent = (s: number) => `${length ? Math.min(100, (s / length) * 100) : 0}%`;
  const drop = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    el.currentTime = Number(e.currentTarget.value);
    setDrag(null);
    e.currentTarget.blur(); // the player's keys work again
  };
  const silent = el.muted || el.volume === 0;
  return (
    <>
      {waiting && !el.paused && <div className="spinner player-wait" role="status" aria-label="Loading" />}
      <div className={`player-bar${shown || drag !== null ? ' shown' : ''}`}>
        <div className="player-buttons">
          <button aria-label={el.paused ? 'Play' : 'Pause'} title={el.paused ? 'Play (K)' : 'Pause (K)'} onClick={() => (el.paused ? el.play().catch(() => {}) : el.pause())}>
            <Icon name={el.paused ? 'play_arrow' : 'pause'} filled />
          </button>
          <span className="player-time">
            {formatSeconds(at)} / {formatSeconds(length)}
          </span>
          <span style={{ flex: 1 }} />
          <input
            className="player-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            aria-label="Volume"
            value={silent ? 0 : el.volume}
            style={{ '--at': `${silent ? 0 : el.volume * 100}%` } as React.CSSProperties}
            onChange={(e) => {
              el.volume = Number(e.target.value);
              el.muted = el.volume === 0;
            }}
            onPointerUp={(e) => e.currentTarget.blur()}
          />
          <button
            aria-label={silent ? 'Sound on' : 'Mute'}
            title={silent ? 'Sound on (M)' : 'Mute (M)'}
            onClick={() => {
              if (el.volume === 0) el.volume = 1;
              el.muted = !silent;
            }}
          >
            <Icon name={silent ? 'volume_off' : 'volume_up'} filled />
          </button>
          <button aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen (F)' : 'Full screen (F)'} onClick={onFullscreen}>
            <Icon name={full ? 'fullscreen_exit' : 'fullscreen'} />
          </button>
        </div>
        <input
          className="player-seek"
          type="range"
          min={0}
          max={length || 1}
          step={length > 600 ? 1 : 0.1}
          disabled={!length}
          aria-label="Time"
          aria-valuetext={`${formatSeconds(at)} of ${formatSeconds(length)}`}
          value={at}
          style={{ '--at': percent(at), '--loaded': percent(loaded) } as React.CSSProperties}
          onPointerDown={() => (dragging.current = true)}
          onChange={(e) => (dragging.current ? setDrag(Number(e.target.value)) : (el.currentTime = Number(e.target.value)))}
          onPointerUp={drop}
          onPointerCancel={drop}
        />
      </div>
    </>
  );
}
