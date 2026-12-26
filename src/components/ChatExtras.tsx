// More in chat: planned watch parties, guess the cover, and the list behind search and pinned messages.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { nextEpisode, refreshAnime, sortEpisodes, upsertAnime, watchPath } from '../lib/anime';
import { animeSeriesOf, answerPlan, getScores, imageUrl, messagePreview, personById, personName, pinMessage, planParty, startGame, useSocial, type Message, type Score, type SharedSeries } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import type { SAnime } from '../sources/anime';
import { Cover } from './manga';
import { PersonAvatar } from './SocialBits';
import { Dialog, Icon, IconButton } from './ui';
import { libraryAnime } from '../lib/nsfw';

const say = (e: unknown) => toast(errorMessage(e));
const whenText = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------- planned watch parties ----------
/** Where you are in a series: its next episode on your account. */
async function nextOf(series: SharedSeries) {
  const a = await upsertAnime(series.sourceId, { url: series.url, title: series.title, thumbnailUrl: series.thumbnailUrl, author: series.author } as SAnime);
  const list = async () => sortEpisodes(await db.episodes.where('animeId').equals(a.id).toArray(), 'asc');
  let episodes = await list();
  if (!episodes.length) {
    await refreshAnime(a, { details: !a.initialized, episodes: true });
    episodes = await list();
  }
  const ep = nextEpisode(episodes) ?? episodes[0];
  if (!ep) throw new Error('This source has no episodes of it');
  return ep.id;
}

export function PlanView({ m, me, withId }: { m: Message; me: string; withId: string }) {
  useSocial(); // names and who's online
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  const { series, when, going } = m.plan!;
  const mine = going[me];
  const coming = Object.keys(going).filter((id) => going[id]);
  const not = Object.keys(going).filter((id) => !going[id]);
  const over = now > when + 3 * 3600e3;
  const run = (work: Promise<unknown>) => {
    setBusy(true);
    work.catch(say).finally(() => setBusy(false));
  };
  const answer = (yes: boolean) => run(answerPlan(withId, m.id, mine === yes ? null : yes));
  return (
    <div className="poll plan">
      <div className="plan-head">
        <Cover src={series.thumbnailUrl} className="cover plan-cover" />
        <div>
          <b>{series.title}</b>
          <div>{whenText(when)}</div>
          {over && <div className="small-text">This one is over</div>}
        </div>
      </div>
      {coming.length > 0 && (
        <div className="plan-people" title={coming.map((id) => personName(personById(id))).join(', ')}>
          {coming.slice(0, 8).map((id) => (
            <PersonAvatar key={id} person={personById(id)} size={24} />
          ))}
          <span className="small-text">
            {coming.length} going{not.length ? ` · ${not.length} can't` : ''}
          </span>
        </div>
      )}
      {!over && (
        <div className="poll-foot">
          <button type="button" className={`btn small ${mine === true ? 'filled' : 'text'}`} aria-pressed={mine === true} disabled={busy} onClick={() => answer(true)}>
            Going
          </button>
          <button type="button" className={`btn small ${mine === false ? 'filled' : 'text'}`} aria-pressed={mine === false} disabled={busy} onClick={() => answer(false)}>
            Can't
          </button>
          {now > when - 10 * 60e3 && (
            <button
              type="button"
              className="btn small text"
              disabled={busy}
              title="Opens your next episode and asks who to invite"
              onClick={() => run(nextOf(series).then((id) => nav(watchPath(id), { state: { invite: coming.filter((x) => x !== me) } })))}
            >
              Start watching
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Now plus an hour, on the hour, as a date-and-time box wants it (in local time). */
function soon() {
  const d = new Date(Date.now() + 3600e3);
  d.setMinutes(0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
}

export function PlanDialog({ withId, onClose }: { withId: string; onClose: () => void }) {
  const anime = useLiveQuery(async () => (await libraryAnime()).sort((a, b) => a.title.localeCompare(b.title)), []);
  const [id, setId] = useState('');
  const [when, setWhen] = useState(soon);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = anime?.find((a) => a.id === id);
  const at = new Date(when).getTime();
  return (
    <Dialog
      title="Plan a watch party"
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={busy || !chosen || !(at > Date.now())}
            onClick={() => {
              setBusy(true);
              planParty(withId, animeSeriesOf(chosen!), at, note).then(onClose, (e) => {
                say(e);
                setBusy(false);
              });
            }}
          >
            Plan
          </button>
        </>
      }
    >
      {anime && !anime.length ? (
        <p>Add an anime to your library first: that's what you can plan to watch.</p>
      ) : (
        <div className="plan-form">
          <label>
            Anime
            <select className="textfield" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Choose from your library</option>
              {anime?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            When
            <input className="textfield" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
          <label>
            Note
            <input className="textfield" maxLength={200} placeholder="Optional" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="muted small-text">Everyone in this chat can answer. Those going are reminded ten minutes before and when it starts, each in their own time zone.</p>
        </div>
      )}
    </Dialog>
  );
}

// ---------- guess the cover ----------
/** how blurred the cover is at each step (px) */
const BLUR = [26, 17, 10, 5];

export function GameView({ m, me, withId }: { m: Message; me: string; withId: string }) {
  const s = useSocial();
  const [busy, setBusy] = useState(false);
  const [scores, setScores] = useState(false);
  const g = m.game!;
  const character = g.kind === 'character';
  // only under the newest game
  const last = s.threads[withId]?.filter((x) => x.game).at(-1)?.id === m.id;
  return (
    <div className="poll game">
      {/* shortcut: blurred here, so someone who digs can see it; blur it on the server if people cheat */}
      <div className="game-cover">
        <img src={imageUrl(g.image)} alt={g.done ? (g.title ?? '') : `A blurred ${character ? 'character' : 'cover'}`} draggable={false} style={{ filter: g.done ? 'none' : `blur(${BLUR[g.step] ?? 5}px)` }} />
      </div>
      {g.done ? (
        <>
          <b>{g.title}</b>
          {g.from && <span className="small-text">from {g.from}</span>}
          <div className="poll-foot small-text">
            {g.winner && <Icon name="trophy" />}
            <span>{g.winner ? `${g.winner === me ? 'You' : personName(personById(g.winner))} got it` : 'Nobody got it'}</span>
            {last && (
              <button
                type="button"
                className="btn small text"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  startGame(withId, g.kind).catch(say).finally(() => setBusy(false));
                }}
              >
                Another one
              </button>
            )}
            {last && (
              <button type="button" className="btn small text" onClick={() => setScores(true)}>
                Scoreboard
              </button>
            )}
          </div>
        </>
      ) : (
        <span className="small-text">
          {g.hint ? <code className="game-hint">{g.hint}</code> : 'It gets clearer with time'}
          {g.from && <span style={{ display: 'block' }}>from {g.from}</span>}
        </span>
      )}
      {scores && <ScoresDialog kind={g.kind} onClose={() => setScores(false)} />}
    </div>
  );
}

/** Who guessed the most covers or characters, on the whole server. The same number shares a place. */
export function ScoresDialog({ kind, onClose }: { kind?: 'character'; onClose: () => void }) {
  const s = useSocial();
  const [game, setGame] = useState(kind);
  const [all, setAll] = useState<{ scores: Score[]; characters?: Score[] } | null>(null);
  const list = all && (game ? (all.characters ?? []) : all.scores);
  useEffect(() => void getScores().then(setAll, (e) => (say(e), onClose())), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog
      title="Scoreboard"
      small
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="chips" style={{ padding: '0 24px 12px' }}>
        {([undefined, 'character'] as const).map((k) => (
          <button key={k ?? 'cover'} type="button" className={`chip${game === k ? ' selected' : ''}`} aria-pressed={game === k} onClick={() => setGame(k)}>
            {k ? 'Characters' : 'Covers'}
          </button>
        ))}
      </div>
      {!list ? null : !list.length ? (
        <p className="muted center">Nobody has guessed a {game ?? 'cover'} yet.</p>
      ) : (
        list.map((x) => {
          const place = list.findIndex((y) => y.wins === x.wins) + 1;
          return (
            <div key={x.id} className={`row score-row${x.id === s.me ? ' selected' : ''}`} style={{ cursor: 'default' }}>
              <span className={`score-place place-${place}`}>{place}</span>
              <PersonAvatar person={personById(x.id)} size={32} />
              <div className="body">{x.id === s.me ? 'You' : personName(personById(x.id))}</div>
              <b>{x.wins.toLocaleString()}</b>
            </div>
          );
        })
      )}
    </Dialog>
  );
}

// ---------- search and pinned messages ----------
type Only = 'all' | 'links' | 'pictures';
const LINK = /https?:\/\/\S+/i;

export function MessagesDialog({ pinned, withId, onJump, onClose }: { pinned?: boolean; withId: string; onJump: (id: string) => void; onClose: () => void }) {
  const s = useSocial();
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<Only>('all');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const who = (id: string) => (id === s.me ? 'You' : personName(personById(id)));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (s.threads[withId] ?? [])
    .filter((m) => {
      if (pinned) return !!m.pinned;
      if (only === 'links' && !LINK.test(m.text)) return false;
      if (only === 'pictures' && !m.image) return false;
      const text = [m.text, who(m.from), m.plan?.series.title, ...(m.poll?.options.map((o) => o.text) ?? [])].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .reverse();
  const blank = !pinned && !words.length && only === 'all';
  return (
    <Dialog
      title={pinned ? 'Pinned messages' : 'Search this chat'}
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      {!pinned && (
        <div className="message-search">
          <input ref={input} className="textfield" type="search" placeholder="Words or a name" aria-label="Search this chat" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips">
            {(['all', 'links', 'pictures'] as Only[]).map((o) => (
              <button key={o} type="button" className={`chip${only === o ? ' selected' : ''}`} aria-pressed={only === o} onClick={() => setOnly(o)}>
                {{ all: 'Everything', links: 'Links', pictures: 'Pictures' }[o]}
              </button>
            ))}
          </div>
        </div>
      )}
      {blank ? (
        <p className="muted center small-text">The last 500 messages of a chat are kept.</p>
      ) : !found.length ? (
        <p className="muted center">{pinned ? 'Nothing is pinned.' : 'Nothing found.'}</p>
      ) : (
        found.slice(0, 100).map((m) => (
          <div key={m.id} className="row message-result" role="button" tabIndex={0} onClick={() => onJump(m.id)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onJump(m.id)}>
            {m.image && <img src={imageUrl(m.image)} alt="" loading="lazy" />}
            <div className="body">
              <div className="secondary-text small-text">
                {who(m.from)} · {whenText(m.at)}
                {pinned && ` · pinned by ${who(m.pinned!.by)}`}
              </div>
              <div className="message-result-text">{messagePreview(m)}</div>
            </div>
            {pinned && (
              <IconButton
                icon="keep_off"
                label="Unpin"
                onClick={(e) => {
                  e.stopPropagation();
                  pinMessage(withId, m.id, false).catch(say);
                }}
              />
            )}
          </div>
        ))
      )}
    </Dialog>
  );
}

/** The newest pinned message, on top of the conversation; opens them all. */
export function PinnedBar({ messages, onOpen }: { messages: Message[]; onOpen: () => void }) {
  const pins = messages.filter((m) => m.pinned).sort((a, b) => b.pinned!.at - a.pinned!.at);
  if (!pins.length) return null;
  return (
    <button type="button" className="pinned-bar" onClick={onOpen}>
      <Icon name="keep" />
      <span className="message-result-text">{messagePreview(pins[0])}</span>
      {pins.length > 1 && <span className="small-text">{pins.length} pinned</span>}
    </button>
  );
}
