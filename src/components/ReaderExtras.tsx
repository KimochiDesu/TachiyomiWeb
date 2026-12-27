// The reader's list of chapters, and what it says when there's nothing more to read.
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { db, displayTitle, MangaStatus, type Chapter, type Manga } from '../db';
import { nextRelease, releasePattern } from '../lib/calendar';
import { chapterNumberText } from '../lib/format';
import { getMangaChapters } from '../lib/library';
import { placeText } from '../lib/novels';
import { loadUpNext } from '../lib/upNext';
import { Cover } from './manga';
import { Dialog, Icon } from './ui';

export function ChapterListDialog({ chapters, current, onPick, onClose }: { chapters: Chapter[]; current: string; onPick: (c: Chapter) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const here = useRef<HTMLButtonElement>(null);
  useEffect(() => void here.current?.scrollIntoView({ block: 'center' }), []);
  const typed = q.trim().toLowerCase();
  const shown = typed ? chapters.filter((c) => c.name.toLowerCase().includes(typed) || chapterNumberText(c.chapterNumber) === typed) : chapters;
  return (
    <Dialog
      title="Chapters"
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <div style={{ padding: '0 24px 8px' }}>
        <input className="textfield" type="search" placeholder="A number or a name" aria-label="Find a chapter" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {shown.map((c) => (
        <button
          key={c.id}
          ref={c.id === current ? here : undefined}
          type="button"
          className={`row entry-row reader-chapter${c.id === current ? ' selected' : c.read ? ' dim' : ''}`}
          aria-current={c.id === current || undefined}
          onClick={() => onPick(c)}
        >
          <span className="body">
            <span className="primary-text">{c.name}</span>
            <span className="secondary-text small-text">{[c.id === current ? "You're here" : c.read ? 'Read' : c.lastPageRead > 0 ? placeText(c) : 'Not read', c.scanlator].filter(Boolean).join(' · ')}</span>
          </span>
          {c.read && <Icon name="check" className="muted" />}
        </button>
      ))}
      {!shown.length && <p className="muted center">No chapter like that</p>}
    </Dialog>
  );
}

const ENDED = new Set([MangaStatus.Completed, MangaStatus.PublishingFinished, MangaStatus.Cancelled]);
/** After the last chapter: when the next one is likely to come, and what you wanted to read next. */
export function CaughtUp({ manga }: { manga: Manga }) {
  const found = useLiveQuery(async () => {
    const pattern = releasePattern((await getMangaChapters(manga)).map((c) => c.dateUpload));
    return { next: pattern && nextRelease(pattern), queue: (await loadUpNext()).filter((x) => x.id !== manga.id).slice(0, 3) };
  }, [manga.id]);
  if (!found) return null;
  const ended = ENDED.has(manga.custom?.status ?? manga.status);
  return (
    <div className="caught-up" onClick={(e) => e.stopPropagation()}>
      <b>{ended ? `That was all of ${displayTitle(manga)}` : "You've caught up"}</b>
      {!ended && found.next && <span>The next chapter probably comes {new Date(found.next).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</span>}
      {found.queue.length > 0 && (
        <>
          <span className="small-text">Up next, as you planned:</span>
          <div className="caught-up-next">
            {found.queue.map((x) => (
              <Link key={x.id} to={x.to} replace>
                <Cover src={x.cover} />
                <span className="small-text">{x.title}</span>
              </Link>
            ))}
          </div>
        </>
      )}
      <Link className="btn tonal small" replace to={found.queue.length ? '/more/next' : '/more/finish?list=pick'}>
        {found.queue.length ? 'The whole list' : 'Pick something for me'}
      </Link>
    </div>
  );
}
