// Social → Games: the cover of the day, the same one for everyone here (server/games.mjs).
import { useEffect, useState } from 'react';
import { inText } from '../lib/anilist';
import { getDaily, guessDaily, imageUrl, personById, personName, type Daily } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { PersonAvatar } from './SocialBits';
import { Icon, Spinner } from './ui';

const BLUR = [26, 20, 15, 11, 7, 4];

export function CoverOfTheDay() {
  const [d, setD] = useState<Daily | null>(null);
  const [error, setError] = useState('');
  const [guess, setGuess] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = () => getDaily().then((x) => (setD(x), setError('')), (e) => setError(errorMessage(e)));
    void load();
    // left open past midnight: the new one
    const back = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  const send = async () => {
    setBusy(true);
    try {
      setD(await guessDaily(guess));
      setGuess('');
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="container games">
    <section className="game-card" aria-labelledby="daily-title">
      <div className="game-card-head">
        <h2 id="daily-title">Cover of the day</h2>
        {!!d?.streak && (
          <span className="streak" title={`Best: ${d.best}`}>
            <Icon name="local_fire_department" filled /> {d.streak} day{d.streak === 1 ? '' : 's'}
          </span>
        )}
      </div>
      {error ? (
        <p className="muted">{error}</p>
      ) : !d ? (
        <Spinner />
      ) : (
        <div className="daily">
          {/* shortcut: blurred here, as in chat's guessing game; blur it on the server if people cheat */}
          <div className="game-cover">
            <img src={imageUrl(d.image)} alt={d.done ? (d.title ?? '') : 'A blurred cover'} draggable={false} style={{ filter: d.done ? 'none' : `blur(${BLUR[d.tries.length] ?? 4}px)` }} />
          </div>
          <div className="daily-side">
            {d.done ? (
              <>
                <b className="daily-answer">{d.title}</b>
                <p className="muted" style={{ margin: 0 }}>
                  {d.won ? `You got it in ${d.tries.length} ${d.tries.length === 1 ? 'try' : 'tries'}.` : 'Not this time.'} The next one comes {inText(d.next)}.
                </p>
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Which series is this? It gets clearer with every try, and everyone here has the same one today.
              </p>
            )}
            <ol className="tries" aria-label="Your tries">
              {Array.from({ length: d.max }, (_, i) => (
                <li key={i} className={i < d.tries.length ? (d.won && i === d.tries.length - 1 ? 'right' : 'wrong') : ''}>
                  {d.tries[i] ?? ''}
                </li>
              ))}
            </ol>
            {d.hint && <code className="game-hint">{d.hint}</code>}
            {!d.done && (
              <form
                className="daily-guess"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <input className="textfield" aria-label="Your guess" placeholder="Its title" value={guess} maxLength={200} onChange={(e) => setGuess(e.target.value)} />
                <button className="btn filled" disabled={busy || !guess.trim()}>
                  Guess
                </button>
              </form>
            )}
            {d.done && (
              <div className="daily-people">
                {[...d.players]
                  .sort((a, b) => Number(b.won) - Number(a.won) || a.tries - b.tries)
                  .map((p) => (
                    <span key={p.id} title={personName(personById(p.id))}>
                      <PersonAvatar person={personById(p.id)} size={24} /> {p.won ? `${p.tries} of ${d.max}` : 'missed it'}
                    </span>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
    </div>
  );
}
