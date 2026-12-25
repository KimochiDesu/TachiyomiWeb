// Comments on a series, shared by everyone on the server: one thread per series title (any source), with replies one
// level deep, reactions, @mentions, spoilers, editing and reporting. The series page shows a Comments button with the
// count; the panel opens from it, or by itself when the page's address ends in #comments (a notification's link).
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Dialog, Icon, IconButton, Spinner } from './ui';
import { EmojiPicker } from './EmojiPicker';
import { PersonAvatar, Reactions, reportStore, RichText } from './SocialBits';
import { db } from '../db';
import { chapterNumberText } from '../lib/format';
import { errorMessage, toast } from '../lib/store';
import {
  commentsStore,
  deleteComment,
  editComment,
  loadComments,
  personById,
  personName,
  postComment,
  reactToComment,
  threadKeyOf,
  useSocial,
  type Comment,
  type SharedSeries,
} from '../lib/social';

type Kind = 'manga' | 'anime';

function ago(at: number) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric', year: new Date(at).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

const score = (c: Comment) => Object.values(c.reactions ?? {}).reduce((n, who) => n + who.length, 0);

/** The series' comments: loads them (for the count) and gives the button and the panel. */
export function useComments(kind: Kind, title: string | undefined) {
  const s = useSocial();
  const all = commentsStore.use();
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    setKey(null);
    if (!s.available || !title) return;
    loadComments(kind, title).then(setKey, () => {});
  }, [s.available, kind, title]);
  const list = key ? all[key] : undefined;
  return { available: s.available && !!title, key, list, count: list?.filter((c) => !c.deleted).length ?? 0 };
}

/** How far you've read this series, in any of the sources it's in your library from: the highest chapter number read. */
function useReadTo(title: string) {
  return (
    useLiveQuery(async () => {
      const key = threadKeyOf('manga', title);
      const ids = (await db.manga.filter((m) => threadKeyOf('manga', m.title) === key).toArray()).flatMap((m) => [m.id, ...(m.merged ?? [])]);
      let max = -1;
      await db.chapters.where('mangaId').anyOf(ids).each((c) => void (c.read && (max = Math.max(max, c.chapterNumber))));
      return max;
    }, [title]) ?? -1
  );
}

/** `chapter`: only what's said about that one, and what you write is about it. */
export function CommentsPanel({ kind, title, series, chapter, onClose }: { kind: Kind; title: string; series: SharedSeries; chapter?: number; onClose: () => void }) {
  const s = useSocial();
  const { key, list: all } = useComments(kind, title);
  const list = useMemo(() => (chapter === undefined ? all : all?.filter((c) => c.chapter === chapter)), [all, chapter]);
  const readTo = useReadTo(title);
  const [sort, setSort] = useState<'new' | 'top'>('new');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [editing, setEditing] = useState<Comment | null>(null);
  const [text, setText] = useState('');
  const [spoiler, setSpoiler] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set()); // spoilers opened
  const box = useRef<HTMLTextAreaElement>(null);

  const top = useMemo(() => {
    const roots = (list ?? []).filter((c) => !c.parent);
    return sort === 'top' ? [...roots].sort((a, b) => score(b) - score(a) || b.at - a.at) : [...roots].sort((a, b) => b.at - a.at);
  }, [list, sort]);
  const repliesOf = (id: string) => (list ?? []).filter((c) => c.parent === id).sort((a, b) => a.at - b.at);

  const startReply = (c: Comment) => {
    setEditing(null);
    setReplyTo(c.parent ? (list ?? []).find((x) => x.id === c.parent) ?? c : c);
    // replying to a reply mentions its writer
    if (c.parent && !text.includes(`@${personById(c.from)?.name}`)) setText((t) => `@${personById(c.from)?.name ?? ''} ${t}`);
    setTimeout(() => box.current?.focus(), 0);
  };
  const startEdit = (c: Comment) => {
    setReplyTo(null);
    setEditing(c);
    setText(c.text);
    setSpoiler(!!c.spoiler);
    setTimeout(() => box.current?.focus(), 0);
  };
  const reset = () => {
    setText('');
    setSpoiler(false);
    setReplyTo(null);
    setEditing(null);
  };
  const submit = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      if (editing && key) await editComment(key, editing.id, t, spoiler);
      else await postComment(kind, title, series, t, { parent: replyTo?.id, spoiler, chapter });
      reset();
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = (c: Comment) => {
    if (!key) return;
    const theirs = c.from !== s.me;
    if (!confirm(theirs ? `Delete ${personName(personById(c.from))}'s comment for everyone?` : 'Delete your comment?')) return;
    deleteComment(key, c.id).catch((e) => toast(errorMessage(e)));
  };

  const one = (c: Comment, reply = false) => {
    const p = personById(c.from);
    const mine = c.from === s.me;
    const ahead = c.chapter !== undefined && c.chapter > readTo && c.chapter !== chapter;
    const hidden = (c.chapter !== undefined ? ahead : c.spoiler) && !mine && !shown.has(c.id);
    return (
      <div key={c.id} className={`comment${reply ? ' reply' : ''}${c.mentions?.includes(s.me) ? ' mentions-me' : ''}`}>
        <PersonAvatar person={p} size={reply ? 28 : 36} />
        <div className="comment-body">
          <div className="comment-head">
            <b>{c.deleted ? 'Deleted' : personName(p)}</b>
            <span className="secondary-text" title={new Date(c.at).toLocaleString()}>
              {ago(c.at)}
              {c.edited ? ' · edited' : ''}
            </span>
          </div>
          {c.deleted ? (
            <div className="comment-text muted">This comment was deleted.</div>
          ) : hidden ? (
            <button type="button" className="comment-spoiler" onClick={() => setShown((x) => new Set(x).add(c.id))}>
              <Icon name="visibility_off" /> {ahead ? `About chapter ${chapterNumberText(c.chapter!)}, which you haven't read: tap to show` : 'Spoiler: tap to show'}
            </button>
          ) : (
            <div className="comment-text">
              {c.chapter !== undefined ? chapter === undefined && <span className="spoiler-tag">Chapter {chapterNumberText(c.chapter)}</span> : c.spoiler && <span className="spoiler-tag">Spoiler</span>}
              <RichText text={c.text} me={s.me} mentions />
            </div>
          )}
          {!c.deleted && <Reactions m={c} me={s.me} onToggle={(e) => key && reactToComment(key, c.id, e).catch((err) => toast(errorMessage(err)))} />}
          {!c.deleted && (
            <div className="comment-actions">
              <button type="button" className="btn small text" onClick={() => startReply(c)}>
                Reply
              </button>
              <IconButton icon="add_reaction" label="Add a reaction" onClick={(e) => setPicker({ id: c.id, anchor: (e.currentTarget as HTMLElement).getBoundingClientRect() })} />
              {mine && <IconButton icon="edit" label="Edit your comment" onClick={() => startEdit(c)} />}
              {(mine || s.admin) && <IconButton icon="delete" label="Delete this comment" onClick={() => remove(c)} />}
              {!mine && key && <IconButton icon="flag" label="Report this comment" onClick={() => reportStore.set({ user: c.from, comment: { id: c.id, key, text: c.text } })} />}
            </div>
          )}
        </div>
      </div>
    );
  };

  const count = list?.filter((c) => !c.deleted).length ?? 0;
  return (
    <Dialog
      className="comments-dialog"
      flush
      title={
        <span className="comments-title">
          <span>
            {chapter === undefined ? 'Comments' : `About chapter ${chapterNumberText(chapter)}`}
            {count ? ` · ${count}` : ''}
            <span className="secondary-text comments-series">{title}</span>
          </span>
          <span className="comments-sort">
            <button type="button" className={`chip${sort === 'new' ? ' selected' : ''}`} onClick={() => setSort('new')}>
              Newest
            </button>
            <button type="button" className={`chip${sort === 'top' ? ' selected' : ''}`} onClick={() => setSort('top')}>
              Top
            </button>
            <IconButton icon="close" label="Close" onClick={onClose} />
          </span>
        </span>
      }
      onClose={onClose}
    >
      <div className="comments-list">
        {!list ? (
          <div className="center" style={{ padding: 32 }}>
            <Spinner />
          </div>
        ) : !top.length ? (
          <p className="muted center" style={{ padding: '32px 16px' }}>
            {chapter === undefined
              ? `No comments yet. What did you think of it? Everyone on this server who reads ${title} sees what you write here.`
              : 'Nobody has said anything yet. What you write here stays covered for whoever hasn’t read this far.'}
          </p>
        ) : (
          top.map((c) => (
            <div key={c.id} className="comment-thread">
              {one(c)}
              {repliesOf(c.id).map((r) => one(r, true))}
            </div>
          ))
        )}
      </div>
      <form
        className="comment-compose"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {(replyTo || editing) && (
          <div className="comment-compose-context">
            <Icon name={editing ? 'edit' : 'reply'} />
            <span>{editing ? 'Editing your comment' : `Replying to ${personName(personById(replyTo!.from))}`}</span>
            <IconButton icon="close" label="Cancel" onClick={reset} />
          </div>
        )}
        <textarea
          ref={box}
          value={text}
          rows={2}
          maxLength={2000}
          placeholder={replyTo ? 'Write a reply' : 'Add a comment (@name mentions someone)'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
            if (e.key === 'Escape' && (replyTo || editing)) {
              e.stopPropagation();
              reset();
            }
          }}
        />
        <div className="comment-compose-row">
          {chapter === undefined && (
            <label className="spoiler-toggle">
              <input type="checkbox" checked={spoiler} onChange={(e) => setSpoiler(e.target.checked)} /> Spoiler
            </label>
          )}
          <span className="secondary-text">{text.length > 1800 ? `${2000 - text.length} left` : 'Ctrl+Enter to post'}</span>
          <button className="btn filled small" disabled={!text.trim() || busy}>
            {editing ? 'Save' : replyTo ? 'Reply' : 'Post'}
          </button>
        </div>
      </form>
      {picker && key && (
        <EmojiPicker anchor={picker.anchor} onClose={() => setPicker(null)} onPick={(e) => reactToComment(key, picker.id, e).catch((err) => toast(errorMessage(err)))} />
      )}
    </Dialog>
  );
}

/** The panel's open state, following the page's #comments (so a notification's link opens it, and Back closes it). */
export function useCommentsOpen(): [boolean, (open: boolean) => void] {
  const { hash, pathname, search, state } = useLocation();
  const nav = useNavigate();
  const open = hash === '#comments';
  return [
    open,
    (o) => {
      if (o) nav(`${pathname}${search}#comments`, { state: { comments: true } });
      // opened here: Back closes it; opened from a link: stay on the page
      else if (open) (state as { comments?: boolean } | null)?.comments ? nav(-1) : nav(`${pathname}${search}`, { replace: true });
    },
  ];
}
