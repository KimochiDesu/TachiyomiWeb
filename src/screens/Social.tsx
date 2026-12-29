import { Fragment, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Dialog, Empty, Icon, IconButton, Menu, OverflowMenu, Spinner, Tabs, TopBar } from '../components/ui';
import { openShared } from '../lib/openShared';
import { partyEpisodeId, watchPath } from '../lib/anime';
import { createStore, errorMessage, toast } from '../lib/store';
import { fetchBooks } from '../lib/books';
import { formatBytes } from '../lib/format';
import { avatarUrl } from '../lib/account';
import { enablePush, getServerUpdates, pushEnabledHere, pushSupported, setServerUpdates } from '../lib/serverUpdates';
import {
  addSharedBook,
  closeThread,
  convTitle,
  dismissInvite,
  dismissShare,
  joinParty,
  EVERYONE,
  groupById,
  isShared,
  lastSeenText,
  markSharesSeen,
  openThread,
  personById,
  personName,
  reactToShare,
  remindParty,
  reportUser,
  sendMessage,
  sendTyping,
  setMuted,
  useLoadSocial,
  useSocial,
  type Party,
  type Person,
  type Share,
} from '../lib/social';
import { Avatar } from './AccountSettings';
import { EmojiGlyph, EmojiPicker } from '../components/EmojiPicker';
import { loadEmoji, onlyEmoji, rememberEmoji, replaceShortcodes, searchEmoji, useEmojiData } from '../lib/emoji';
import { deleteMessage, draftOf, draftStore, editMessage, imageUrl, pinMessage, reactToMessage, setDraft, startGame, uploadImage, type Message } from '../lib/social';
import { GroupDialog, NewGroupDialog } from '../components/Groups';
import { CoverOfTheDay } from '../components/Games';
import { GameView, MessagesDialog, PinnedBar, PlanDialog, PlanView, ScoresDialog } from '../components/ChatExtras';
import { plainText, signOf, type Mark } from '../lib/marks';
import { PollDialog, PollView } from '../components/Poll';
import { CommentFeed } from '../components/CommentFeed';
import { ForwardDialog } from '../components/ForwardDialog';
import { GroupIcon, PersonAvatar, Reactions, reportStore, RichText, showProfile } from '../components/SocialBits';

type Tab = 'foryou' | 'chat' | 'comments' | 'games' | 'sent';

function timeText(at: number) {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function Social() {
  useLoadSocial();
  const s = useSocial();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'foryou';
  const setTab = (t: Tab) => setParams(t === 'foryou' ? {} : { tab: t }, { replace: true });
  const unseen = s.shares.filter((x) => !x.seen).length;
  const unread = s.conversations.reduce((n, c) => n + c.unread, 0);
  // from a notification about a watch party that has ended since
  const party = params.get('party');
  useEffect(() => {
    if (!party || !s.loaded) return;
    if (!s.invites.some((p) => p.id === party)) toast('This watch party has ended');
    setParams({}, { replace: true });
  }, [party, s.loaded]);

  return (
    <div>
      <TopBar title="Social" actions={personById(s.me) && <span style={{ marginRight: 8 }}><PersonAvatar person={personById(s.me)} size={32} /></span>} />
      <Tabs
        fill
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'foryou', label: 'For you', count: unseen || undefined },
          { value: 'chat', label: 'Chat', count: unread || undefined },
          { value: 'comments', label: 'Comments' },
          { value: 'games', label: 'Games' },
          { value: 'sent', label: 'Sent' },
        ]}
      />
      {!s.loaded ? (
        <div className="center" style={{ padding: 48 }}>
          <Spinner />
        </div>
      ) : !s.available ? (
        <Empty message="Recommendations and chat need accounts on this server." />
      ) : tab === 'foryou' ? (
        <>
          <NotifyPrompt />
          {s.invites.length > 0 && <Invites invites={s.invites} />}
          {s.plans.length > 0 && (
            <div className="list container" style={{ maxWidth: 820 }}>
              <div className="list-header">Planned watch parties</div>
              {s.plans.map(({ with: w, message: m }) => (
                <div key={m.id} className="plan-row">
                  <div className="secondary-text small-text">
                    {m.from === s.me ? 'You' : personName(personById(m.from))} · {isShared(w) ? convTitle(w) : `chat with ${convTitle(w)}`}
                  </div>
                  <PlanView m={m} me={s.me} withId={w} />
                </div>
              ))}
            </div>
          )}
          <ShareList shares={s.shares} incoming />
        </>
      ) : tab === 'sent' ? (
        <ShareList shares={s.sent} />
      ) : tab === 'comments' ? (
        <CommentFeed />
      ) : tab === 'games' ? (
        <CoverOfTheDay />
      ) : (
        <Chat />
      )}
    </div>
  );
}

const PROMPT_KEY = 'tw-social-notify-prompt';

/** Offers notifications on this device (the same sign-up as new chapters' in Settings), until they're on or declined. */
function NotifyPrompt() {
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!pushSupported() || Notification.permission === 'denied' || localStorage.getItem(PROMPT_KEY) || (await pushEnabledHere())) return;
      const u = await getServerUpdates();
      if (alive && u?.pushKey) setKey(u.pushKey);
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!key) return null;
  const later = () => {
    localStorage.setItem(PROMPT_KEY, 'no');
    setKey(null);
  };
  const on = async () => {
    setBusy(true);
    try {
      await enablePush(key);
      const u = await getServerUpdates();
      if (u && !u.social) await setServerUpdates({ social: true });
      toast('Notifications are on for this device');
      setKey(null);
    } catch (e) {
      toast(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div className="list container" style={{ maxWidth: 820 }}>
      <div className="row notify-prompt">
        <Icon name="notifications" />
        <div className="body">
          <div className="primary-text" style={{ whiteSpace: 'normal' }}>
            Get notified on this device
          </div>
          <div className="secondary-text small-text" style={{ whiteSpace: 'normal' }}>
            When someone recommends something, sends you a message or invites you to a watch party, and about new chapters. Change it in
            Settings → Library.
          </div>
        </div>
        <button className="btn" onClick={later}>
          Not now
        </button>
        <button className="btn filled" disabled={busy} onClick={on}>
          Turn on
        </button>
      </div>
    </div>
  );
}

/** Watch parties you're invited to: join one to watch the episode together. */
function Invites({ invites }: { invites: Party[] }) {
  const nav = useNavigate();
  const [busy, setBusy] = useState('');
  const join = async (p: Party) => {
    setBusy(p.id);
    try {
      const id = await partyEpisodeId(p.series, p.episode);
      await joinParty(p.id);
      nav(`${watchPath(id)}?party=${encodeURIComponent(p.id)}`);
    } catch (e) {
      toast(errorMessage(e));
      setBusy('');
    }
  };
  return (
    <div className="list container" style={{ maxWidth: 820 }}>
      <div className="list-header">Watch parties</div>
      {invites.map((p) => (
        <div key={p.id} className="row share-row unseen">
          <Cover src={p.series.thumbnailUrl} className="cover share-cover" />
          <div className="body">
            <div className="primary-text" style={{ whiteSpace: 'normal' }}>
              {p.series.title}
            </div>
            <div className="secondary-text small-text">
              {personName(personById(p.host))} invited you · {p.episode.name || (p.episode.number >= 0 ? `Episode ${p.episode.number}` : 'Episode')} ·{' '}
              {p.members.length} watching
            </div>
            {p.note && <div className="share-note">“{p.note}”</div>}
          </div>
          <button className="btn filled" disabled={busy === p.id} onClick={() => join(p)}>
            {busy === p.id ? 'Joining…' : 'Join'}
          </button>
          <IconButton
            icon="alarm"
            label="Remind me in 10 minutes"
            onClick={() => remindParty(p.id, 10).then(() => toast("We'll remind you in 10 minutes, if it's still on"), (e) => toast(errorMessage(e)))}
          />
          <IconButton icon="close" label="Not now" onClick={() => dismissInvite(p.id)} />
        </div>
      ))}
    </div>
  );
}

function ShareList({ shares, incoming }: { shares: Share[]; incoming?: boolean }) {
  const nav = useNavigate();
  // what's on screen counts as seen
  useEffect(() => {
    if (!incoming || !shares.some((x) => !x.seen)) return;
    const t = setTimeout(() => markSharesSeen(), 800);
    return () => clearTimeout(t);
  }, [incoming, shares]);
  const open = async (sh: Share) => {
    try {
      nav(await openShared(sh.series));
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const [adding, setAdding] = useState('');
  const addBook = async (sh: Share) => {
    setAdding(sh.id);
    try {
      await addSharedBook(sh.id);
      toast('Added: it’s on its way to your devices');
      fetchBooks().catch((e) => toast(errorMessage(e)));
    } catch (e) {
      toast(errorMessage(e), undefined, 7000);
    }
    setAdding('');
  };
  const react = (sh: Share, r: 'like' | 'added') => reactToShare(sh.id, sh.reaction === r ? null : r).catch((e) => toast(errorMessage(e)));
  if (!shares.length) {
    return incoming ? (
      <Empty message="Nothing yet. When someone on this server shares a series, an anime or a book with you, it shows up here." face="(・_・)" />
    ) : (
      <Empty message="You haven't shared anything yet. Open a series or an anime (or select some in your library) and press Share." />
    );
  }
  return (
    <div className="share-grid container">
      {shares.map((sh) => {
        const who = personById(incoming ? sh.from : sh.to);
        const book = sh.series.kind === 'book';
        const added = sh.reaction === 'added';
        const tag = [book ? 'Book' : sh.series.kind === 'anime' ? 'Anime' : 'Manga', sh.series.sourceName, book && formatBytes(sh.series.size ?? 0)].filter(Boolean).join(' · ');
        return (
          <div
            key={sh.id}
            className={`share-card${incoming && !sh.seen ? ' unseen' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => open(sh)}
            onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open(sh)}
          >
            {book ? (
              <div className="cover share-cover" style={{ display: 'grid', placeItems: 'center' }}>
                <Icon name="menu_book" />
              </div>
            ) : (
              <Cover src={sh.series.thumbnailUrl} className="cover share-cover" />
            )}
            <div className="share-body">
              <div className="share-title">{sh.series.title}</div>
              <div className="share-tag">{tag}</div>
              <div className="share-who">
                <PersonAvatar person={who} size={20} />
                <span>
                  {incoming ? 'From' : 'To'} {personName(who)} · {timeText(sh.at)}
                </span>
              </div>
              {sh.note && <div className="share-quote">{sh.note}</div>}
              <span style={{ flex: 1 }} />
              {incoming ? (
                <div className="share-reactions" onClick={(e) => e.stopPropagation()}>
                  {book ? (
                    <button className={`chip${added ? ' selected' : ''}`} disabled={added || adding === sh.id} onClick={() => addBook(sh)}>
                      <Icon name={added ? 'library_add_check' : 'library_add'} filled={added} /> {added ? 'In your library' : adding === sh.id ? 'Adding…' : 'Add to my library'}
                    </button>
                  ) : (<>
                  <button className={`chip${sh.reaction === 'like' ? ' selected' : ''}`} aria-pressed={sh.reaction === 'like'} onClick={() => react(sh, 'like')}>
                    <Icon name="thumb_up" filled={sh.reaction === 'like'} /> Like
                  </button>
                  <button className={`chip${sh.reaction === 'added' ? ' selected' : ''}`} aria-pressed={sh.reaction === 'added'} onClick={() => react(sh, 'added')}>
                    <Icon name="library_add_check" filled={sh.reaction === 'added'} /> Added it
                  </button>
                  </>)}
                </div>
              ) : sh.reaction ? (
                <div className="secondary-text small-text share-reaction">
                  <Icon name={sh.reaction === 'added' ? 'library_add_check' : 'thumb_up'} filled /> {personName(who)} {sh.reaction === 'added' ? 'added it' : 'liked it'}
                </div>
              ) : (
                <div className="secondary-text small-text">{sh.seen ? `${personName(who)} saw it` : 'Not seen yet'}</div>
              )}
            </div>
            <IconButton
              className="share-close"
              icon="close"
              label={incoming ? 'Remove' : 'Take back'}
              onClick={(e) => {
                e.stopPropagation();
                dismissShare(sh.id);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** where the list and a conversation don't fit side by side (as in styles.css) */
const PHONE = '(max-width: 760px)';

/**
 * A conversation on a phone fills what's visible, above the keyboard too: browsers lay the keyboard over the page
 * instead of making the page shorter, so the height comes from the visual viewport.
 */
function useFullScreenChat(open: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) return;
    const root = document.documentElement;
    const fit = () => {
      // pinch-zoomed: leave it, or the conversation would shrink along
      if (vv.scale > 1.01) return;
      root.style.setProperty('--chat-h', `${vv.height}px`);
      root.style.setProperty('--chat-top', `${vv.offsetTop}px`);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      root.style.removeProperty('--chat-h');
      root.style.removeProperty('--chat-top');
    };
  }, [open]);
}

function Chat() {
  const s = useSocial();
  const [params, setParams] = useSearchParams();
  const current = params.get('with');
  const nav = useNavigate();
  const location = useLocation();
  // on a phone a conversation fills the screen, so Back (the phone's too) returns to the list
  const select = (id: string | null) => {
    if (id && !current && matchMedia(PHONE).matches) return setParams({ tab: 'chat', with: id }, { state: { fromChats: true } });
    if (!id && (location.state as { fromChats?: boolean } | null)?.fromChats) return nav(-1);
    setParams(id ? { tab: 'chat', with: id } : { tab: 'chat' }, { replace: true });
  };
  useFullScreenChat(!!current);
  const conv = (id: string) => s.conversations.find((c) => c.with === id);
  const drafts = draftStore.use();
  /** under a name in the list: what you were writing there, else the last message */
  const last = (id: string, none: string) => {
    const draft = id !== current && drafts[`${s.me}|${id}`];
    if (draft)
      return (
        <>
          <span className="draft-mark">Draft:</span> {draft}
        </>
      );
    const c = conv(id);
    return c ? preview(c.last, s.me) : none;
  };
  useEffect(() => {
    if (current) openThread(current).catch((e) => toast(errorMessage(e)));
    return () => closeThread();
  }, [current]);
  // a wide screen has room for both: Everyone opens instead of an empty side (a phone shows the list first)
  useEffect(() => {
    if (!current && !matchMedia(PHONE).matches) select(EVERYONE);
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // a group you left (or that's gone)
  useEffect(() => {
    if (current?.startsWith('g-') && s.loaded && !s.groups.some((g) => g.id === current)) select(null);
  }, [current, s.loaded, s.groups]); // eslint-disable-line react-hooks/exhaustive-deps
  const [newGroup, setNewGroup] = useState(false);
  const groups = [...s.groups].sort((a, b) => (conv(b.id)?.last.at ?? 0) - (conv(a.id)?.last.at ?? 0) || a.name.localeCompare(b.name));

  const others = s.people
    .filter((p) => p.id !== s.me)
    .sort((a, b) => {
      const la = s.conversations.find((c) => c.with === a.id)?.last.at ?? 0;
      const lb = s.conversations.find((c) => c.with === b.id)?.last.at ?? 0;
      return Number(b.online) - Number(a.online) || lb - la || personName(a).localeCompare(personName(b));
    });
  const onlineCount = others.filter((p) => p.online).length;
  const list = (
    <div className="list chat-people">
      <div className="list-header chat-people-head">
        <span>{onlineCount ? `${onlineCount} other${onlineCount === 1 ? '' : 's'} online` : 'Nobody else is online'}</span>
        {others.length > 0 && <IconButton icon="group_add" label="New group" onClick={() => setNewGroup(true)} />}
      </div>
      {newGroup && <NewGroupDialog onClose={() => setNewGroup(false)} onMade={select} />}
      <PersonRow
        title="Everyone"
        sub={last(EVERYONE, 'Everyone on this server')}
        lead={<GroupIcon />}
        unread={conv(EVERYONE)?.unread}
        mentions={conv(EVERYONE)?.mentions}
        active={current === EVERYONE}
        muted={s.mutes.includes(EVERYONE)}
        onMute={(m) => mute(EVERYONE, m)}
        onClick={() => select(EVERYONE)}
      />
      {groups.map((g) => (
        <PersonRow
          key={g.id}
          title={g.name}
          sub={last(g.id, `${g.members.length} ${g.members.length === 1 ? 'person' : 'people'}`)}
          lead={<GroupIcon group={g} />}
          unread={conv(g.id)?.unread}
          mentions={conv(g.id)?.mentions}
          active={current === g.id}
          muted={s.mutes.includes(g.id)}
          onMute={(m) => mute(g.id, m)}
          onClick={() => select(g.id)}
        />
      ))}
      {others.map((p) => (
        <PersonRow
          key={p.id}
          title={personName(p)}
          note={p.status}
          sub={last(p.id, lastSeenText(p))}
          lead={<PersonAvatar person={p} />}
          unread={conv(p.id)?.unread}
          active={current === p.id}
          muted={s.mutes.includes(p.id)}
          onMute={(m) => mute(p.id, m)}
          onClick={() => select(p.id)}
        />
      ))}
      {!others.length && <p className="muted" style={{ padding: '8px 16px' }}>You're the only account here. An admin can add more under Settings → Account.</p>}
    </div>
  );

  return (
    <div className={`chat-layout${current ? ' has-thread' : ''}`}>
      {list}
      {current ? <Thread key={current} withId={current} onBack={() => select(null)} /> : <div className="chat-placeholder muted">Pick someone to chat with.</div>}
    </div>
  );
}

function mute(withId: string, muted: boolean) {
  setMuted(withId, muted).then(
    () => toast(muted ? 'Muted: no notifications from this conversation' : 'Unmuted'),
    (e) => toast(errorMessage(e)),
  );
}

function othersOnline(n: number) {
  return n ? `${n} other${n === 1 ? '' : 's'} online` : 'Nobody else is online';
}

function preview(m: { from: string; text: string }, me: string) {
  const who = m.from === me ? 'You' : personName(personById(m.from));
  return `${who}: ${plainText(m.text) || 'Picture'}`;
}

function PersonRow({
  title,
  note,
  sub,
  lead,
  unread,
  mentions,
  active,
  muted,
  onMute,
  onClick,
}: {
  title: string;
  /** their line about themselves */
  note?: string;
  sub: React.ReactNode;
  lead: React.ReactNode;
  unread?: number;
  mentions?: number;
  active?: boolean;
  muted?: boolean;
  onMute: (muted: boolean) => void;
  onClick: () => void;
}) {
  return (
    <div className={`row chat-row${active ? ' selected' : ''}${muted ? ' muted-conv' : ''}`} onClick={onClick}>
      {lead}
      <div className="body">
        <div className="primary-text">
          {title}
          {muted && (
            <span title="Muted" aria-label="Muted">
              <Icon name="notifications_off" className="muted-icon" />
            </span>
          )}
          {note && <span className="person-line">{note}</span>}
        </div>
        <div className="secondary-text">{sub}</div>
      </div>
      {!!mentions && (
        <span className="unread-count mention-count" title={`${mentions} mention${mentions === 1 ? '' : 's'} of you`}>
          @
        </span>
      )}
      {!!unread && <span className="unread-count">{unread}</span>}
      <span className="chat-row-menu" onClick={(e) => e.stopPropagation()}>
        <OverflowMenu
          label={`More options for ${title}`}
          items={[{ label: muted ? 'Unmute' : 'Mute', icon: muted ? 'notifications' : 'notifications_off', onClick: () => onMute(!muted) }]}
        />
      </span>
    </div>
  );
}

/** "Today", "Yesterday", "Monday" (this week), else the date: the line between days in a conversation */
function dayLabel(at: number) {
  const d = new Date(at);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400e3);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { month: 'long', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** Scrolls a conversation to a message and lights it up for a moment. */
function jumpTo(id: string) {
  const el = document.getElementById(`msg-${id}`);
  if (!el) return toast('That message is no longer here');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

function Thread({ withId, onBack }: { withId: string; onBack: () => void }) {
  const s = useSocial();
  const messages = s.threads[withId];
  const group = groupById(withId);
  const shared = isShared(withId);
  const other = shared ? undefined : personById(withId);
  const [groupOpen, setGroupOpen] = useState(false);
  const typing = s.typing[withId];
  const theirRead = s.conversations.find((c) => c.with === withId)?.theirRead ?? 0;
  // read receipts: under the newest of my messages they've read
  const seenId = shared || !messages ? undefined : [...messages].reverse().find((m) => m.from === s.me && m.at <= theirRead)?.id;
  const lastMine = messages ? [...messages].reverse().find((m) => m.from === s.me)?.id : undefined;
  const [text, setText] = useState(() => draftOf(withId));
  // where you left off: how many were unread when it opened (the server is told they're read at once)
  const [unreadThen] = useState(() => s.conversations.find((c) => c.with === withId)?.unread ?? 0);
  const [firstNew, setFirstNew] = useState<string>();
  const [forward, setForward] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  useEffect(() => {
    if (!editing) setDraft(withId, text);
  }, [text, editing, withId]);
  const edit = (m: Message) => {
    setReplyTo(null);
    setPicture(null);
    setEditing(m);
    setText(m.text);
    requestAnimationFrame(() => box.current?.focus());
  };
  const stopEditing = () => {
    setEditing(null);
    setText(draftOf(withId));
  };
  const canEdit = (m: Message) => m.from === s.me && !m.poll && !m.plan && !m.game;
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // @mentions in Everyone: who matches what's typed after the @ before the cursor
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [noSuggest, setNoSuggest] = useState(false);
  const emojiData = useEmojiData();
  const [picture, setPicture] = useState<{ file: Blob; url: string } | null>(null);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [reactPicker, setReactPicker] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [newPoll, setNewPoll] = useState(false);
  const [newPlan, setNewPlan] = useState(false);
  const [scores, setScores] = useState(false);
  // words selected in the message box can be made bold, italic or a spoiler
  const [marking, setMarking] = useState(false);
  useEffect(() => {
    // React's onSelect misses a selection made by a long press
    const look = () => {
      const el = box.current;
      if (el && document.activeElement === el) setMarking(!!el.value.slice(el.selectionStart, el.selectionEnd).trim());
    };
    document.addEventListener('selectionchange', look, true);
    return () => document.removeEventListener('selectionchange', look, true);
  }, []);
  const mark = (m: Mark) => {
    const el = box.current;
    if (!el) return;
    const [from, to] = [el.selectionStart, el.selectionEnd];
    const said = text.slice(from, to);
    const lead = said.length - said.trimStart().length;
    const sign = signOf(m);
    const core = said.trim();
    if (!core) return;
    setText(text.slice(0, from + lead) + sign + core + sign + text.slice(from + lead + core.length));
    setMarking(false);
    requestAnimationFrame(() => {
      const end = from + lead + core.length + sign.length * 2;
      el.focus();
      el.setSelectionRange(end, end);
    });
  };
  const [more, setMore] = useState<DOMRect | null>(null);
  const [list, setList] = useState<'search' | 'pinned' | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture.url)), [picture]);
  const addPicture = (f: Blob | null | undefined) => {
    if (!f) return;
    if (editing) return toast('Finish editing first: a picture goes in a new message');
    if (!f.type.startsWith('image/')) return toast('Only pictures can be sent');
    setPicture({ file: f, url: URL.createObjectURL(f) });
    box.current?.focus();
  };
  const typed = shared ? /(?:^|[^\w@])@([a-z0-9_-]{0,32})$/i.exec(text.slice(0, caret)) : null;
  // :sm… → emojis, as on Discord (two letters at least)
  const typedEmoji = !typed ? /(?:^|[^\w:]):([a-z0-9_+-]{2,32})$/i.exec(text.slice(0, caret)) : null;
  const emojiSuggestions = typedEmoji && emojiData && !noSuggest ? searchEmoji(emojiData, typedEmoji[1], s.emojis, 8) : [];
  const insertAtCaret = (insert: string, replaceBack = 0) => {
    const el = box.current;
    const start = (el?.selectionStart ?? text.length) - replaceBack;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + insert + text.slice(end);
    const at = start + insert.length;
    setText(next);
    setCaret(at);
    setPick(0);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at, at);
    });
  };
  const pickEmoji = (e: string) => {
    rememberEmoji(e);
    insertAtCaret(`${e} `, (typedEmoji?.[1].length ?? -1) + 1);
  };
  const suggestions =
    typed && !noSuggest
      ? s.people
          .filter((p) => p.id !== s.me && (!group || group.members.includes(p.id)))
          .filter((p) => {
            const q = typed[1].toLowerCase();
            return p.name.startsWith(q) || personName(p).toLowerCase().split(/\s+/).some((w) => w.startsWith(q));
          })
          .sort((a, b) => Number(b.online) - Number(a.online) || personName(a).localeCompare(personName(b)))
          .slice(0, 6)
      : [];
  const mention = (p: { name: string }) => {
    if (!typed) return;
    const start = caret - typed[1].length - 1;
    const next = `${text.slice(0, start)}@${p.name} ${text.slice(caret)}`;
    const at = start + p.name.length + 2;
    setText(next);
    setCaret(at);
    setPick(0);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(at, at);
    });
  };
  const loaded = !!messages;
  useEffect(() => {
    if (unreadThen) setFirstNew(messages?.filter((m) => m.from !== s.me).at(-unreadThen)?.id ?? messages?.[0]?.id);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages?.length]);
  // more than fits: start where you left off instead of at the end
  useEffect(() => {
    const el = scroller.current;
    const line = el?.querySelector('.new-line');
    if (el && line && line.getBoundingClientRect().top < el.getBoundingClientRect().top) line.scrollIntoView({ block: 'start' });
  }, [firstNew]);
  // the keyboard opening makes the list shorter, and pictures make it longer once they load: the newest messages
  // stay in view if they were
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let bottom = true;
    let last = el.scrollTop;
    // only scrolling up leaves the newest: a picture loading moves the list down by itself, short of the new end
    const onScroll = () => {
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) bottom = true;
      else if (el.scrollTop < last) bottom = false;
      last = el.scrollTop;
    };
    const stay = () => {
      if (bottom) el.scrollTop = el.scrollHeight;
    };
    const ro = new ResizeObserver(stay);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('load', stay, true);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('load', stay, true);
      ro.disconnect();
    };
  }, []);
  // Escape closes the conversation (the first one, while typing, only leaves the message box)
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || e.defaultPrevented || t?.closest?.('input, textarea, select') || document.querySelector('.scrim, .menu-backdrop')) return;
      back.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const send = async () => {
    const t = replaceShortcodes(text.trim(), emojiData ?? (text.includes(':') ? await loadEmoji() : null));
    if (!t && !picture && !editing?.image) return;
    setBusy(true);
    try {
      if (editing) {
        if (t !== editing.text) await editMessage(withId, editing.id, t);
        return stopEditing();
      }
      const image = picture ? await uploadImage(picture.file) : undefined;
      await sendMessage(withId, t, image, replyTo?.id);
      setText('');
      setPicture(null);
      setReplyTo(null);
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="chat-thread">
      <div className="chat-thread-head">
        <IconButton icon="arrow_back" label="Back" onClick={onBack} />
        {shared ? (
          <GroupIcon group={group} />
        ) : (
          <PersonAvatar person={other} size={32} />
        )}
        {/* on a phone there's no room for the info button: the name opens it */}
        <div style={{ flex: 1, minWidth: 0, cursor: group && 'pointer' }} role={group && 'button'} tabIndex={group && 0} aria-label={group && `About ${group.name}`} onClick={group && (() => setGroupOpen(true))} onKeyDown={group && ((e) => e.key === 'Enter' && setGroupOpen(true))}>
          <div className="primary-text one-line">{convTitle(withId)}</div>
          <div className="secondary-text small-text one-line">
            {typing && typing.until > Date.now() ? (
              <span className="typing-text">{shared ? `${personName(personById(typing.from))} is typing…` : 'typing…'}</span>
            ) : withId === EVERYONE ? (
              othersOnline(s.people.filter((p) => p.online && p.id !== s.me).length)
            ) : group ? (
              `${group.members.length} ${group.members.length === 1 ? 'person' : 'people'}, ${s.people.filter((p) => p.online && group.members.includes(p.id)).length} online`
            ) : other ? (
              [lastSeenText(other), other.status].filter(Boolean).join(' · ')
            ) : (
              ''
            )}
          </div>
        </div>
        {group && !matchMedia(PHONE).matches && <IconButton icon="info" label="About this group" onClick={() => setGroupOpen(true)} />}
        <IconButton icon="search" label="Search this chat" onClick={() => setList('search')} />
        <IconButton
          icon={s.mutes.includes(withId) ? 'notifications_off' : 'notifications'}
          label={s.mutes.includes(withId) ? 'Unmute' : 'Mute'}
          onClick={() => mute(withId, !s.mutes.includes(withId))}
        />
      </div>
      {groupOpen && group && <GroupDialog group={group} onClose={() => setGroupOpen(false)} />}
      <PinnedBar messages={messages ?? []} onOpen={() => setList('pinned')} />
      <div className="chat-messages" ref={scroller}>
        {!messages ? (
          <div className="center" style={{ padding: 24 }}>
            <Spinner />
          </div>
        ) : !messages.length ? (
          <p className="muted center" style={{ padding: 24 }}>
            No messages yet. Say hi!
          </p>
        ) : (
          messages.map((m, i) => {
            const mine = m.from === s.me;
            const prev = messages[i - 1];
            const next = messages[i + 1];
            const newDay = !prev || !sameDay(prev.at, m.at);
            const showName = shared && !mine && (prev?.from !== m.from || newDay);
            // the time shows under the last of a run (same person, a few minutes apart); the others on hover
            const lastOfRun = !next || next.from !== m.from || next.at - m.at > 5 * 60e3 || !sameDay(m.at, next.at);
            const jumbo = !!m.text && onlyEmoji(m.text);
            return (
              <Fragment key={m.id}>
              {newDay && (
                <div className="day-sep" role="separator">
                  <span>{dayLabel(m.at)}</span>
                </div>
              )}
              {m.id === firstNew && (
                <div className="day-sep new-line" role="separator">
                  <span>New messages</span>
                </div>
              )}
              <div id={`msg-${m.id}`} className={`bubble-row${mine ? ' mine' : ''}`}>
                <div className="bubble-stack">
                  <div
                    className={`bubble${mine ? ' mine' : ''}${m.mentions?.includes(s.me) ? ' mentions-me' : ''}${m.image ? ' has-image' : ''}${jumbo ? ' jumbo' : ''}`}
                    title={new Date(m.at).toLocaleString()}
                  >
                    {!mine && lastOfRun && (
                      <span className="bubble-avatar">
                        <PersonAvatar person={personById(m.from)} size={28} />
                      </span>
                    )}
                    {showName && <div className="bubble-name">{personName(personById(m.from))}</div>}
                    {m.forwarded && (
                      <div className="bubble-forwarded">
                        <Icon name="forward" /> Forwarded
                      </div>
                    )}
                    {m.reply && (
                      <button
                        type="button"
                        className="bubble-reply"
                        onClick={() => jumpTo(m.reply!.id)}
                      >
                        <b>{m.reply.from === s.me ? 'You' : personName(personById(m.reply.from))}</b>
                        <span>{plainText(m.reply.text)}</span>
                      </button>
                    )}
                    {m.image && (
                      <button type="button" className="bubble-image" onClick={() => setViewer(m.image!)} aria-label="Open the picture">
                        <img src={imageUrl(m.image)} alt="Picture" loading="lazy" />
                      </button>
                    )}
                    {m.text && (
                      <span className="bubble-text">
                        <RichText text={m.text} me={s.me} mentions={shared} jumbo={jumbo} />
                      </span>
                    )}
                    {m.poll && <PollView m={m} me={s.me} withId={withId} />}
                    {m.plan && <PlanView m={m} me={s.me} withId={withId} />}
                    {m.game && <GameView m={m} me={s.me} withId={withId} />}
                    <span className={`bubble-time${lastOfRun || m.edited ? '' : ' quiet'}`} title={m.edited ? `Edited ${new Date(m.edited).toLocaleString()}` : undefined}>
                      {m.edited ? 'edited · ' : ''}
                      {clock(m.at)}
                    </span>
                  </div>
                  <Reactions m={m} me={s.me} onToggle={(e) => reactToMessage(withId, m.id, e).catch((err) => toast(errorMessage(err)))} />
                </div>
                <div className="bubble-actions">
                  <IconButton
                    icon="reply"
                    label="Reply"
                    onClick={() => {
                      if (editing) stopEditing();
                      setReplyTo(m);
                      box.current?.focus();
                    }}
                  />
                  <IconButton
                    icon="add_reaction"
                    label="Add a reaction"
                    onClick={(e) => setReactPicker({ id: m.id, anchor: (e.currentTarget as HTMLElement).getBoundingClientRect() })}
                  />
                  <IconButton icon={m.pinned ? 'keep_off' : 'keep'} label={m.pinned ? 'Unpin' : 'Pin'} onClick={() => pinMessage(withId, m.id, !m.pinned).catch((err) => toast(errorMessage(err)))} />
                  {!m.poll && !m.plan && !m.game && <IconButton icon="forward" label="Forward" onClick={() => setForward(m)} />}
                  {canEdit(m) && <IconButton icon="edit" label="Edit this message" onClick={() => edit(m)} />}
                  {mine ? (
                    <IconButton
                      icon="delete"
                      label="Delete this message"
                      onClick={() => {
                        if (confirm('Delete this message for everyone?')) deleteMessage(withId, m.id).catch((err) => toast(errorMessage(err)));
                      }}
                    />
                  ) : (
                    <IconButton icon="flag" label="Report this message" onClick={() => reportStore.set({ user: m.from, message: { id: m.id, text: m.text || 'Picture' } })} />
                  )}
                </div>
                {mine && m.id === seenId && <div className="bubble-seen">{m.id === lastMine ? 'Seen' : `Seen up to here`}</div>}
              </div>
              </Fragment>
            );
          })
        )}
        <div ref={end} />
      </div>
      {reactPicker && (
        <EmojiPicker
          anchor={reactPicker.anchor}
          onClose={() => setReactPicker(null)}
          onPick={(e) => reactToMessage(withId, reactPicker.id, e).catch((err) => toast(errorMessage(err)))}
        />
      )}
      {newPoll && <PollDialog withId={withId} onClose={() => setNewPoll(false)} />}
      {newPlan && <PlanDialog withId={withId} onClose={() => setNewPlan(false)} />}
      {more && (
        <Menu
          anchor={more}
          onClose={() => setMore(null)}
          items={[
            { label: 'Poll', icon: 'ballot', onClick: () => setNewPoll(true) },
            { label: 'Plan a watch party', icon: 'event', onClick: () => setNewPlan(true) },
            { label: 'Guess the cover', icon: 'stadia_controller', onClick: () => startGame(withId).catch((err) => toast(errorMessage(err))) },
            { label: 'Guess the character', icon: 'person_search', onClick: () => startGame(withId, 'character').catch((err) => toast(errorMessage(err))) },
            { label: 'Scoreboard', icon: 'leaderboard', onClick: () => setScores(true) },
          ]}
        />
      )}
      {scores && <ScoresDialog onClose={() => setScores(false)} />}
      {forward && <ForwardDialog m={forward} withId={withId} onClose={() => setForward(null)} />}
      {list && (
        <MessagesDialog
          pinned={list === 'pinned'}
          withId={withId}
          onClose={() => setList(null)}
          onJump={(id) => {
            setList(null);
            requestAnimationFrame(() => jumpTo(id));
          }}
        />
      )}
      {picker && <EmojiPicker anchor={picker} keepOpen onClose={() => setPicker(null)} onPick={(e) => insertAtCaret(e)} />}
      {viewer && (
        <Dialog onClose={() => setViewer(null)} flush actions={
          <>
            <a className="btn text" href={imageUrl(viewer)} download={`picture-${viewer.slice(0, 8)}`}>
              Download
            </a>
            <button className="btn text" onClick={() => setViewer(null)}>
              Close
            </button>
          </>
        }>
          <img className="picture-view" src={imageUrl(viewer)} alt="Picture" />
        </Dialog>
      )}
      {emojiSuggestions.length > 0 && (
        <div className="mention-list" role="listbox" aria-label="Emoji">
          {emojiSuggestions.map((r, i) => (
            <div
              key={r.emoji}
              role="option"
              aria-selected={i === pick % emojiSuggestions.length}
              className={`row mention-option${i === pick % emojiSuggestions.length ? ' selected' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pickEmoji(r.emoji);
              }}
            >
              <EmojiGlyph emoji={r.emoji} size={24} />
              <div className="body">
                <div className="primary-text">{r.label}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {picture && (
        <div className="chat-picture">
          <img src={picture.url} alt="The picture to send" />
          <IconButton type="button" icon="close" label="Don't send the picture" onClick={() => setPicture(null)} />
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="mention-list" role="listbox" aria-label="Mention someone">
          {suggestions.map((p, i) => (
            <div
              key={p.id}
              role="option"
              aria-selected={i === pick % suggestions.length}
              className={`row mention-option${i === pick % suggestions.length ? ' selected' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                mention(p);
              }}
            >
              <PersonAvatar person={p} size={28} />
              <div className="body">
                <div className="primary-text">{personName(p)}</div>
                <div className="secondary-text small-text">@{p.name}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {marking && (
        <div className="mark-bar" role="toolbar" aria-label="The selected words" onMouseDown={(e) => e.preventDefault()}>
          <IconButton type="button" icon="format_bold" label="Bold" onClick={() => mark('bold')} />
          <IconButton type="button" icon="format_italic" label="Italic" onClick={() => mark('italic')} />
          <IconButton type="button" icon="format_strikethrough" label="Struck out" onClick={() => mark('strike')} />
          <button type="button" className="btn text small" onClick={() => mark('spoiler')}>
            <Icon name="visibility_off" /> Spoiler
          </button>
        </div>
      )}
      {editing && (
        <div className="reply-bar">
          <Icon name="edit" />
          <div className="body">
            <div className="small-text">Editing your message</div>
            <div className="secondary-text reply-bar-text">{editing.text || 'Picture'}</div>
          </div>
          <IconButton icon="close" label="Cancel editing" onClick={stopEditing} />
        </div>
      )}
      {replyTo && (
        <div className="reply-bar">
          <Icon name="reply" />
          <div className="body">
            <div className="small-text">Replying to {replyTo.from === s.me ? 'yourself' : personName(personById(replyTo.from))}</div>
            <div className="secondary-text reply-bar-text">{plainText(replyTo.text) || 'Picture'}</div>
          </div>
          <IconButton icon="close" label="Cancel the reply" onClick={() => setReplyTo(null)} />
        </div>
      )}
      <form
        className={`chat-input${dragging ? ' dragging' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/'));
          if (!f) return;
          e.preventDefault();
          addPicture(f);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <IconButton type="button" icon="add_circle" label="Poll, watch party or game" onClick={(e) => setMore(e.currentTarget.getBoundingClientRect())} />
        <label className="icon-btn" title="Send a picture" aria-label="Send a picture">
          <Icon name="add_photo_alternate" />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={(e) => {
              addPicture(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <textarea
          ref={box}
          onPaste={(e) => {
            const f = [...e.clipboardData.items].find((x) => x.kind === 'file' && x.type.startsWith('image/'))?.getAsFile();
            if (f) {
              e.preventDefault();
              addPicture(f);
            }
          }}
          className="textfield"
          rows={1}
          maxLength={2000}
          placeholder={shared ? 'Message (@ to mention someone)' : 'Message'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setNoSuggest(false);
            setPick(0);
            if (e.target.value.trim()) sendTyping(withId);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onBlur={() => setMarking(false)}
          onKeyDown={(e) => {
            if (emojiSuggestions.length) {
              const n = emojiSuggestions.length;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setPick((p) => (((p + (e.key === 'ArrowDown' ? 1 : -1)) % n) + n) % n);
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                pickEmoji(emojiSuggestions[pick % n].emoji);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setNoSuggest(true);
                return;
              }
            }
            if (suggestions.length) {
              const n = suggestions.length;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setPick((p) => (((p + (e.key === 'ArrowDown' ? 1 : -1)) % n) + n) % n);
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                mention(suggestions[pick % n]);
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setNoSuggest(true);
                return;
              }
            }
            if (e.key === 'Escape' && editing) {
              e.preventDefault();
              stopEditing();
              return;
            }
            // as in other chats: up, in an empty box, edits what you last said
            if (e.key === 'ArrowUp' && !text && !editing) {
              const last = messages?.filter(canEdit).at(-1);
              if (last) {
                e.preventDefault();
                edit(last);
              }
              return;
            }
            if (e.key === 'Escape' && replyTo) {
              e.preventDefault();
              setReplyTo(null);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <IconButton type="button" icon="mood" label="Emoji" onClick={(e) => setPicker((e.currentTarget as HTMLElement).getBoundingClientRect())} />
        <IconButton icon={editing ? 'check' : 'send'} label={editing ? 'Save' : 'Send'} onClick={send} disabled={busy || (!text.trim() && !picture && !editing?.image)} />
      </form>
    </div>
  );
}
