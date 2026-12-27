// Social pieces used across the site: a person's picture and profile (with your note), reporting someone (or one of
// their messages or comments) to the admins, text with @mentions and the server's emojis, and reactions.
// ProfileDialog and ReportDialog are mounted once, in App.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, Icon } from './ui';
import { createStore, errorMessage, toast } from '../lib/store';
import { avatarUrl } from '../lib/account';
import { imageUrl, lastSeenText, onlineText, personById, personName, reportUser, setStatus, useSocial, type Group, type Message, type Person } from '../lib/social';
import { Avatar } from '../screens/AccountSettings';
import { EmojiGlyph } from './EmojiPicker';
import { rememberEmoji } from '../lib/emoji';
import { parseMarks, type Marked } from '../lib/marks';
import { Badges } from './Badges';
import { PersonNote } from './PersonNote';

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** the profile open (a person's id), and the report being written */
export const profileStore = createStore<string | null>(null);
/** a message (in chat) or a comment (on a series: its thread key too) */
export const reportStore = createStore<{ user: string; message?: { id: string; text: string }; comment?: { id: string; key: string; text: string } } | null>(null);
export const showProfile = (id: string) => profileStore.set(id);

/** A person's picture; a tap opens their profile. */
export function PersonAvatar({ person, size = 36, open = true }: { person?: Person; size?: number; open?: boolean }) {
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
      {person.online && <span className="online-dot" title={onlineText(person)} />}
    </span>
  );
}

/** Everyone's icon, or a group's picture. */
export function GroupIcon({ group }: { group?: Group }) {
  if (group?.image) return <img className="everyone-icon" src={imageUrl(group.image)} alt="" />;
  return (
    <span className={`everyone-icon${group ? ' group' : ''}`}>
      <Icon name={group ? 'group' : 'groups'} />
    </span>
  );
}

const MAX_STATUS = 80;
/** Your line about yourself, for everyone to see. */
function StatusBox({ saved }: { saved: string }) {
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="status-box"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setStatus(text)
          .then(() => toast(text.trim() ? 'Everyone here sees it now' : 'Removed'), (err) => toast(errorMessage(err)))
          .finally(() => setBusy(false));
      }}
    >
      <input className="textfield" maxLength={MAX_STATUS} placeholder="What are you up to?" aria-label="A line about yourself, for everyone here" value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn text" disabled={busy || text.trim() === saved}>
        Save
      </button>
    </form>
  );
}

/** Someone's picture full size (to download), who they are, and Message / Report. */

export function ProfileDialog() {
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
        {mine ? <StatusBox key={p.status} saved={p.status ?? ''} /> : p.status && <div className="profile-status">{p.status}</div>}
      </div>
      <Badges personId={p.id} mine={mine} favorites={close} />
      {!mine && <PersonNote personId={p.id} />}
    </Dialog>
  );
}

/** Tell the admins about an account, or one of its messages. */
export function ReportDialog() {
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
      title={r.message ? `Report a message from ${who}` : r.comment ? `Report a comment from ${who}` : `Report ${who}`}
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
                await reportUser(r.user, reason, r.message?.id, r.comment);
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
      {(r.message ?? r.comment) && <div className="share-note">“{clip((r.message ?? r.comment)!.text, 300)}”</div>}
      <p className="secondary-text">The admins of this server see who you reported{r.message ? ', the message' : r.comment ? ', the comment' : ''} and why. {who} isn't told.</p>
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

/**
 * A message's text: the server's own :emojis: as pictures and, in Everyone, the @names of people on the server as
 * mentions (yours stand out more).
 */
export function RichText(props: { text: string; me: string; mentions: boolean; jumbo?: boolean }) {
  const show = (list: Marked[]): React.ReactNode =>
    list.map((x, i) => {
      if (typeof x === 'string') return <Words key={i} {...props} text={x} />;
      const inside = show(x.of);
      if (x.mark === 'spoiler') return <Spoiler key={i}>{inside}</Spoiler>;
      const Tag = x.mark === 'bold' ? 'b' : x.mark === 'italic' ? 'em' : 's';
      return <Tag key={i}>{inside}</Tag>;
    });
  return <>{show(parseMarks(props.text))}</>;
}

/** Covered until it's tapped. */
function Spoiler({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) return <span className="spoiler open">{children}</span>;
  return (
    <button
      type="button"
      className="spoiler"
      aria-label="Spoiler: show it"
      onClick={(e) => {
        e.stopPropagation();
        setOpen(true);
      }}
    >
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

function Words({ text, me, mentions, jumbo }: { text: string; me: string; mentions: boolean; jumbo?: boolean }) {
  const s = useSocial();
  const parts: React.ReactNode[] = [];
  const re = /(^|[^\w@])@([a-z0-9][a-z0-9_-]{0,31})(?![\w-])|:([a-z0-9_]{2,32}):/gi;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[3]) {
      const name = m[3].toLowerCase();
      if (!s.emojis.some((e) => e.name === name)) continue;
      parts.push(text.slice(last, m.index));
      parts.push(<EmojiGlyph key={m.index} emoji={`:${name}:`} size={jumbo ? 48 : 22} />);
      last = m.index + m[0].length;
      continue;
    }
    const p = mentions ? s.people.find((x) => x.name === m![2].toLowerCase()) : undefined;
    if (!p) continue;
    const start = m.index + m[1].length;
    parts.push(text.slice(last, start));
    parts.push(
      <span
        key={start}
        className={`mention${p.id === me ? ' me' : ''}`}
        title={personName(p)}
        onClick={(e) => {
          e.stopPropagation();
          showProfile(p.id);
        }}
      >
        @{p.name}
      </span>,
    );
    last = start + m[2].length + 1;
  }
  if (!parts.length) return <>{text}</>;
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** The reactions under a message: who reacted (hover), and yours to take back or add to. */
export function Reactions({ m, me, onToggle }: { m: Pick<Message, 'reactions'>; me: string; onToggle: (emoji: string) => void }) {
  const list = Object.entries(m.reactions ?? {});
  if (!list.length) return null;
  return (
    <div className="reactions">
      {list.map(([emoji, who]) => (
        <button
          type="button"
          key={emoji}
          className={`reaction${who.includes(me) ? ' mine' : ''}`}
          title={`${who.map((id) => (id === me ? 'You' : personName(personById(id)))).join(', ')} reacted with ${emoji}`}
          onClick={() => {
            rememberEmoji(emoji);
            onToggle(emoji);
          }}
        >
          <EmojiGlyph emoji={emoji} size={18} />
          <span>{who.length}</span>
        </button>
      ))}
    </div>
  );
}
