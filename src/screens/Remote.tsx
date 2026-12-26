// More → Remote: this device moves the player that's open on another one of yours.
import { useEffect, useState } from 'react';
import { Cover } from '../components/manga';
import { Empty, Icon, IconButton, TopBar } from '../components/ui';
import { formatSeconds } from '../lib/anime';
import { HELLO_MS, type PlayerState, type RemoteDo } from '../lib/remote';
import { onRemote, sendRemote } from '../lib/social';
import { errorMessage } from '../lib/store';

type Seen = PlayerState & { at: number };

export default function Remote() {
  const [players, setPlayers] = useState<Seen[]>([]);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const hello = () => sendRemote({ hello: true }).then(() => setError(''), (e) => setError(errorMessage(e)));
    const off = onRemote((msg) => {
      if ('state' in msg) setPlayers((l) => [...l.filter((p) => p.tab !== msg.state.tab), { ...msg.state, at: Date.now() }]);
      if ('bye' in msg) setPlayers((l) => l.filter((p) => p.tab !== msg.bye));
    });
    void hello();
    const h = setInterval(hello, HELLO_MS);
    const t = setInterval(() => {
      setNow(Date.now());
      // closed without a word
      setPlayers((l) => (l.some((p) => Date.now() - p.at > HELLO_MS * 2.5) ? l.filter((p) => Date.now() - p.at <= HELLO_MS * 2.5) : l));
    }, 1000);
    return () => (off(), clearInterval(h), clearInterval(t));
  }, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Remote" />
      <div className="narrow">
        {players.map((p) => (
          <Player key={p.tab} p={p} now={now} />
        ))}
        {!players.length && (
          <Empty message={error || 'No player is open'}>
            <p className="muted center" style={{ maxWidth: 380 }}>
              Open an episode on your computer or TV, signed in to the same account. It shows up here, and this device plays, pauses and moves it.
            </p>
          </Empty>
        )}
      </div>
    </div>
  );
}

function Player({ p, now }: { p: Seen; now: number }) {
  /** where the slider is held; what the player says comes after it's let go */
  const [held, setHeld] = useState<number | null>(null);
  const time = Math.min(p.duration || Infinity, p.time + (p.paused ? 0 : Math.max(0, now - p.at) / 1000));
  const send = (what: RemoteDo, value?: number) => {
    navigator.vibrate?.(10);
    void sendRemote({ to: p.tab, do: what, value });
  };
  return (
    <section className="remote" aria-label={p.title}>
      <Cover src={p.cover} className="cover remote-cover" />
      <div className="center">
        <b className="remote-title">{p.title}</b>
        <div className="muted">{p.sub}</div>
      </div>
      <div className="remote-time">
        <span>{formatSeconds(Math.floor(held ?? time))}</span>
        <input
          type="range"
          aria-label="Where it is"
          min={0}
          max={Math.max(1, Math.floor(p.duration))}
          value={Math.floor(held ?? time)}
          onChange={(e) => setHeld(Number(e.target.value))}
          onPointerUp={() => held !== null && (send('seek', held), setHeld(null))}
          onKeyUp={() => held !== null && (send('seek', held), setHeld(null))}
        />
        <span>{formatSeconds(Math.floor(p.duration))}</span>
      </div>
      <div className="remote-buttons">
        <IconButton icon="skip_previous" label="Previous episode" disabled={!p.prev} onClick={() => send('prev')} />
        <IconButton icon="replay_10" label="Back 10 seconds" onClick={() => send('skip', -10)} />
        <button type="button" className="remote-play" aria-label={p.paused ? 'Play' : 'Pause'} onClick={() => send(p.paused ? 'play' : 'pause')}>
          <Icon name={p.paused ? 'play_arrow' : 'pause'} filled />
        </button>
        <IconButton icon="forward_10" label="Forward 10 seconds" onClick={() => send('skip', 10)} />
        <IconButton icon="skip_next" label="Next episode" disabled={!p.next} onClick={() => send('next')} />
      </div>
      <label className="remote-time">
        <Icon name="volume_up" />
        <input type="range" aria-label="Volume" min={0} max={100} value={Math.round(p.volume * 100)} onChange={(e) => send('volume', Number(e.target.value) / 100)} />
        <button type="button" className="btn small tonal" onClick={() => send('skip', 85)}>
          Skip 1:25
        </button>
      </label>
    </section>
  );
}
