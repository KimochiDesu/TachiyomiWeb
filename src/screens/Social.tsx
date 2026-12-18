import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Dialog, Empty, Icon, IconButton, OverflowMenu, Spinner, Tabs, TopBar } from '../components/ui';
import { upsertNetworkManga } from '../lib/library';
import { mangaPath } from '../lib/routes';
import { animePath, partyEpisodeId, upsertAnime, watchPath } from '../lib/anime';
import { createStore, errorMessage, toast } from '../lib/store';
import { avatarUrl } from '../lib/account';
import { enablePush, getServerUpdates, pushEnabledHere, pushSupported, setServerUpdates } from '../lib/serverUpdates';
import {
  closeThread,
  dismissInvite,
  dismissShare,
  joinParty,
  EVERYONE,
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

type Tab = 'foryou' | 'chat' | 'sent';

function timeText(at: number) {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** the profile open (a person's id), and the report being written */
const profileStore = createStore<string | null>(null);
const reportStore = createStore<{ user: string; message?: { id: string; text: string } } | null>(null);
export const showProfile = (id: string) => profileStore.set(id);

/** A person's picture; a tap opens their profile. */
function PersonAvatar({ person, size = 36, open = true }: { person?: Person; size?: number; open?: boolean }) {
  if (!person) return <Avatar user={{ id: '?', avatar: 0, name: '?', displayName: '' }} size={size} />;
  return (
    <span
      className={open ? 'person-avatar clickable' : 'person-avatar'}
      style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}
      role={open ? 'button' : undefined}
      aria-label={open ? `${personName(person)}'s profile` : undefined}
      onClick={
        open
          ? (e) => {
              e.stopPropagation();
              showProfile(person.id);
            }
          : undefined
      }
    >
      <Avatar user={person} size={size} />
      {person.online && <span className="online-dot" title="Online" />}
    </span>
  );
}

/** Someone's picture full size (to download), who they are, and Message / Report. */
function ProfileDialog() {
  const id = profileStore.use();
  const s = useSocial();
  const nav = useNavigate();
  const p = id ? s.people.find((x) => x.id === id) : undefined;
  if (!id || !p) return null;
  const close = () => profileStore.set(null);
  const url = avatarUrl(p);
  const download = async () => {
    try {
      const r = await fetch(url!, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      const ext = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[blob.type] ?? 'jpg';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${p.name}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const mine = p.id === s.me;
  return (
    <Dialog
      small
      onClose={close}
      actions={
        <>
          {!mine && (
            <button className="btn text" onClick={() => (close(), reportStore.set({ user: p.id }))}>
              Report
            </button>
          )}
          {url && (
            <button className="btn text" onClick={download}>
              <Icon name="download" /> Download
            </button>
          )}
          {!mine && (
            <button className="btn text" onClick={() => (close(), nav(`/social?tab=chat&with=${encodeURIComponent(p.id)}`))}>
              Message
            </button>
          )}
        </>
      }
    >
      <div className="profile-view">
        {url ? <img src={url} alt={`${personName(p)}'s picture`} className="profile-picture" /> : <Avatar user={p} size={160} />}
        <div className="profile-name">{personName(p)}</div>
        <div className="secondary-text">
          @{p.name} · {lastSeenText(p)}
        </div>
      </div>
    </Dialog>
  );
}

/** Tell the admins about an account, or one of its messages. */
function ReportDialog() {
  const r = reportStore.use();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!r) return null;
  const close = () => {
    reportStore.set(null);
    setReason('');
    setBusy(false);
  };
  const who = personName(personById(r.user));
  return (
    <Dialog
      small
      title={r.message ? `Report a message from ${who}` : `Report ${who}`}
      onClose={close}
      actions={
        <>
          <button className="btn text" onClick={close}>
            Cancel
          </button>
          <button
            className="btn text"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await reportUser(r.user, reason, r.message?.id);
                toast("Reported: this server's admins will look at it");
                close();
              } catch (e) {
                toast(errorMessage(e));
                setBusy(false);
              }
            }}
          >
            Report
          </button>
        </>
      }
    >
      {r.message && <div className="share-note">“{r.message.text.length > 300 ? `${r.message.text.slice(0, 300)}…` : r.message.text}”</div>}
      <p className="secondary-text">The admins of this server see who you reported{r.message ? ', the message' : ''} and why. {who} isn't told.</p>
      <textarea
        className="textfield"
        rows={3}
        maxLength={500}
        autoFocus
        placeholder="What's wrong? (optional)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
      />
    </Dialog>
  );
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
      <TopBar title="Social" />
      <Tabs
        fill
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'foryou', label: 'For you', count: unseen || undefined },
          { value: 'chat', label: 'Chat', count: unread || undefined },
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
          <ShareList shares={s.shares} incoming />
        </>
      ) : tab === 'sent' ? (
        <ShareList shares={s.sent} />
      ) : (
        <Chat />
      )}
      <ProfileDialog />
      <ReportDialog />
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
      if (sh.series.kind === 'anime') {
        const a = await upsertAnime(sh.series.sourceId, {
          url: sh.series.url,
          title: sh.series.title,
          thumbnailUrl: sh.series.thumbnailUrl,
          author: sh.series.author,
        } as any);
        nav(animePath(a.id));
        return;
      }
      const m = await upsertNetworkManga(sh.series.sourceId, {
        url: sh.series.url,
        title: sh.series.title,
        thumbnailUrl: sh.series.thumbnailUrl,
        author: sh.series.author,
      } as any);
      nav(mangaPath(m.id));
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const react = (sh: Share, r: 'like' | 'added') => reactToShare(sh.id, sh.reaction === r ? null : r).catch((e) => toast(errorMessage(e)));
  if (!shares.length) {
    return incoming ? (
      <Empty message="Nothing yet. When someone on this server shares a series or an anime with you, it shows up here." face="(・_・)" />
    ) : (
      <Empty message="You haven't shared anything yet. Open a series or an anime (or select some in your library) and press Share." />
    );
  }
  return (
    <div className="list container" style={{ maxWidth: 820 }}>
      {shares.map((sh) => {
        const who = personById(incoming ? sh.from : sh.to);
        return (
          <div key={sh.id} className={`row share-row${incoming && !sh.seen ? ' unseen' : ''}`} onClick={() => open(sh)}>
            <Cover src={sh.series.thumbnailUrl} className="cover share-cover" />
            <div className="body">
              <div className="primary-text" style={{ whiteSpace: 'normal' }}>
                {sh.series.title}
              </div>
              <div className="secondary-text" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                <PersonAvatar person={who} size={20} />
                <span>
                  {incoming ? 'From' : 'To'} {personName(who)} · {timeText(sh.at)}
                </span>
              </div>
              {sh.note && <div className="share-note">“{sh.note}”</div>}
              {incoming ? (
                <div className="share-reactions" onClick={(e) => e.stopPropagation()}>
                  <button className={`chip${sh.reaction === 'like' ? ' selected' : ''}`} aria-pressed={sh.reaction === 'like'} onClick={() => react(sh, 'like')}>
                    <Icon name="thumb_up" filled={sh.reaction === 'like'} /> Like
                  </button>
                  <button className={`chip${sh.reaction === 'added' ? ' selected' : ''}`} aria-pressed={sh.reaction === 'added'} onClick={() => react(sh, 'added')}>
                    <Icon name="library_add_check" filled={sh.reaction === 'added'} /> Added it
                  </button>
                </div>
              ) : (
                sh.reaction && (
                  <div className="secondary-text small-text share-reaction">
                    <Icon name={sh.reaction === 'added' ? 'library_add_check' : 'thumb_up'} filled /> {personName(who)} {sh.reaction === 'added' ? 'added it' : 'liked it'}
                  </div>
                )
              )}
              {(sh.series.sourceName || sh.series.kind === 'anime') && (
                <div className="secondary-text small-text">{[sh.series.kind === 'anime' ? 'Anime' : '', sh.series.sourceName].filter(Boolean).join(' · ')}</div>
              )}
            </div>
            <IconButton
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

function Chat() {
  const s = useSocial();
  const [params, setParams] = useSearchParams();
  const current = params.get('with');
  const select = (id: string | null) => setParams(id ? { tab: 'chat', with: id } : { tab: 'chat' }, { replace: true });
  useEffect(() => {
    if (current) openThread(current).catch((e) => toast(errorMessage(e)));
    return () => closeThread();
  }, [current]);

  const others = s.people
    .filter((p) => p.id !== s.me)
    .sort((a, b) => {
      const la = s.conversations.find((c) => c.with === a.id)?.last.at ?? 0;
      const lb = s.conversations.find((c) => c.with === b.id)?.last.at ?? 0;
      return Number(b.online) - Number(a.online) || lb - la || personName(a).localeCompare(personName(b));
    });
  const onlineCount = others.filter((p) => p.online).length;
  const conv = (id: string) => s.conversations.find((c) => c.with === id);

  const list = (
    <div className="list chat-people">
      <div className="list-header">{onlineCount ? `${onlineCount} other${onlineCount === 1 ? '' : 's'} online` : 'Nobody else is online'}</div>
      <PersonRow
        title="Everyone"
        sub={conv(EVERYONE) ? preview(conv(EVERYONE)!.last, s.me) : 'Everyone on this server'}
        lead={
          <span className="everyone-icon">
            <Icon name="groups" />
          </span>
        }
        unread={conv(EVERYONE)?.unread}
        active={current === EVERYONE}
        muted={s.mutes.includes(EVERYONE)}
        onMute={(m) => mute(EVERYONE, m)}
        onClick={() => select(EVERYONE)}
      />
      {others.map((p) => (
        <PersonRow
          key={p.id}
          title={personName(p)}
          sub={conv(p.id) ? preview(conv(p.id)!.last, s.me) : lastSeenText(p)}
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
      {current ? <Thread withId={current} onBack={() => select(null)} /> : <div className="chat-placeholder muted">Pick someone to chat with.</div>}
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
  return `${who}: ${m.text}`;
}

function PersonRow({
  title,
  sub,
  lead,
  unread,
  active,
  muted,
  onMute,
  onClick,
}: {
  title: string;
  sub: string;
  lead: React.ReactNode;
  unread?: number;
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
        </div>
        <div className="secondary-text">{sub}</div>
      </div>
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

function Thread({ withId, onBack }: { withId: string; onBack: () => void }) {
  const s = useSocial();
  const messages = s.threads[withId];
  const other = withId === EVERYONE ? undefined : personById(withId);
  const typing = s.typing[withId];
  const theirRead = s.conversations.find((c) => c.with === withId)?.theirRead ?? 0;
  // read receipts: under the newest of my messages they've read
  const seenId = withId === EVERYONE || !messages ? undefined : [...messages].reverse().find((m) => m.from === s.me && m.at <= theirRead)?.id;
  const lastMine = messages ? [...messages].reverse().find((m) => m.from === s.me)?.id : undefined;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages?.length]);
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
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    try {
      await sendMessage(withId, t);
      setText('');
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
        {withId === EVERYONE ? (
          <span className="everyone-icon">
            <Icon name="groups" />
          </span>
        ) : (
          <PersonAvatar person={other} size={32} />
        )}
        <div>
          <div className="primary-text">{withId === EVERYONE ? 'Everyone' : personName(other)}</div>
          <div className="secondary-text small-text">
            {typing && typing.until > Date.now() ? (
              <span className="typing-text">{withId === EVERYONE ? `${personName(personById(typing.from))} is typing…` : 'typing…'}</span>
            ) : withId === EVERYONE ? (
              othersOnline(s.people.filter((p) => p.online && p.id !== s.me).length)
            ) : other ? (
              lastSeenText(other)
            ) : (
              ''
            )}
          </div>
        </div>
        <span style={{ flex: 1 }} />
        <IconButton
          icon={s.mutes.includes(withId) ? 'notifications_off' : 'notifications'}
          label={s.mutes.includes(withId) ? 'Unmute' : 'Mute'}
          onClick={() => mute(withId, !s.mutes.includes(withId))}
        />
      </div>
      <div className="chat-messages">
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
            const showName = withId === EVERYONE && !mine && prev?.from !== m.from;
            return (
              <div key={m.id} className={`bubble-row${mine ? ' mine' : ''}`}>
                <div className={`bubble${mine ? ' mine' : ''}`} title={new Date(m.at).toLocaleString()}>
                  {showName && <div className="bubble-name">{personName(personById(m.from))}</div>}
                  <span className="bubble-text">{m.text}</span>
                  <span className="bubble-time">{timeText(m.at)}</span>
                </div>
                {!mine && (
                  <IconButton icon="flag" label="Report this message" className="bubble-report" onClick={() => reportStore.set({ user: m.from, message: { id: m.id, text: m.text } })} />
                )}
                {mine && m.id === seenId && <div className="bubble-seen">{m.id === lastMine ? 'Seen' : `Seen up to here`}</div>}
              </div>
            );
          })
        )}
        <div ref={end} />
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          className="textfield"
          rows={1}
          maxLength={2000}
          placeholder="Message"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim()) sendTyping(withId);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <IconButton icon="send" label="Send" onClick={send} disabled={busy || !text.trim()} />
      </form>
    </div>
  );
}
