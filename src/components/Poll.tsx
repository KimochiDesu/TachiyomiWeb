// Polls in chat: a question with 2 to 10 options, one vote each. Once it has ended, an anime that won can be watched
// together right away.
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { animePath, nextEpisode, sortEpisodes, watchPath } from '../lib/anime';
import { norm } from '../lib/migrateBroken';
import { closePoll, personById, personName, sendMessage, useSocial, votePoll, type Message } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { Dialog, Icon } from './ui';
import { libraryAnime } from '../lib/nsfw';

const MAX_OPTIONS = 10;

export function PollView({ m, me, withId }: { m: Message; me: string; withId: string }) {
  const admin = useSocial().admin;
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const poll = m.poll!;
  const total = poll.options.reduce((n, o) => n + o.votes.length, 0);
  const most = Math.max(...poll.options.map((o) => o.votes.length));
  const winner = poll.closed && most ? poll.options.filter((o) => o.votes.length === most) : [];
  const run = (work: Promise<void>) => {
    setBusy(true);
    work.catch((e) => toast(errorMessage(e))).finally(() => setBusy(false));
  };
  const watch = async (title: string) => {
    const anime = await db.anime.where('favorite').equals(1).filter((a) => norm(a.title) === norm(title)).first();
    if (!anime) return nav(`/anime/search?${new URLSearchParams({ q: title })}`);
    const episodes = sortEpisodes(await db.episodes.where('animeId').equals(anime.id).toArray(), 'asc');
    const ep = nextEpisode(episodes) ?? episodes[0];
    if (ep) nav(watchPath(ep.id), { state: { invite: true } });
    else nav(animePath(anime.id));
  };
  return (
    <div className="poll">
      {poll.options.map((o, i) => {
        const mine = o.votes.includes(me);
        return (
          <button
            key={o.text}
            type="button"
            className={`poll-option${mine ? ' mine' : ''}`}
            aria-pressed={mine}
            disabled={busy || !!poll.closed}
            title={o.votes.map((id) => (id === me ? 'You' : personName(personById(id)))).join(', ') || 'No votes yet'}
            onClick={() => run(votePoll(withId, m.id, mine ? null : i))}
          >
            <span className="poll-bar" style={{ width: `${total ? (o.votes.length / total) * 100 : 0}%` }} />
            {(mine || winner.includes(o)) && <Icon name={winner.includes(o) ? 'trophy' : 'check'} />}
            <span className="poll-text">{o.text}</span>
            <span>{o.votes.length}</span>
          </button>
        );
      })}
      <div className="poll-foot small-text">
        <span>
          {total} {total === 1 ? 'vote' : 'votes'}
          {poll.closed ? ' · ended' : ''}
        </span>
        {!poll.closed && (m.from === me || admin) && (
          <button type="button" className="btn small text" disabled={busy} onClick={() => run(closePoll(withId, m.id))}>
            End the poll
          </button>
        )}
        {winner.length === 1 && (
          <button type="button" className="btn small text" title="Opens it if it's in your anime library, or searches your anime sources" onClick={() => void watch(winner[0].text)}>
            Watch together
          </button>
        )}
      </div>
    </div>
  );
}

export function PollDialog({ withId, onClose }: { withId: string; onClose: () => void }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [busy, setBusy] = useState(false);
  const titles = useLiveQuery(async () => (await libraryAnime()).map((a) => a.title).sort(), []);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const set = (i: number, v: string) => {
    const next = options.map((o, j) => (j === i ? v : o));
    // always an empty one at the end
    if (next.at(-1)!.trim() && next.length < MAX_OPTIONS) next.push('');
    setOptions(next);
  };
  return (
    <Dialog
      title="New poll"
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={busy || !question.trim() || new Set(filled).size < 2}
            onClick={() => {
              setBusy(true);
              sendMessage(withId, question.trim(), undefined, undefined, filled).then(onClose, (e) => {
                toast(errorMessage(e));
                setBusy(false);
              });
            }}
          >
            Send
          </button>
        </>
      }
    >
      <input className="textfield" style={{ width: '100%' }} autoFocus maxLength={300} placeholder="What do we watch tonight?" aria-label="Question" value={question} onChange={(e) => setQuestion(e.target.value)} />
      {options.map((o, i) => (
        <input
          key={i}
          className="textfield"
          style={{ width: '100%', marginTop: 8 }}
          maxLength={100}
          list="poll-titles"
          placeholder={`Option ${i + 1}`}
          aria-label={`Option ${i + 1}`}
          value={o}
          onChange={(e) => set(i, e.target.value)}
        />
      ))}
      <datalist id="poll-titles">{[...new Set(titles)].map((t) => <option key={t} value={t} />)}</datalist>
      <p className="muted small-text">Everyone here sees who voted for what. Titles from your anime library are suggested as you type.</p>
    </Dialog>
  );
}
