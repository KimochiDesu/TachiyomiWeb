import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cover } from '../components/manga';
import { CheckRow, ConfirmDialog, Dialog, Empty, IconButton, SearchBar, Spinner, TopBar } from '../components/ui';
import { db, displayTitle, type Chapter, type History, type Manga } from '../db';
import { chapterNumberText, dayKey, formatDate, formatTime } from '../lib/format';
import { coverRef } from '../lib/images';
import { getMangaChapters, readingOrder } from '../lib/library';
import { mangaPath, readerPath } from '../lib/routes';
import { toast } from '../lib/store';

interface Item {
  history: History;
  chapter: Chapter;
  manga: Manga;
}

export default function HistoryScreen() {
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [remove, setRemove] = useState<Item | null>(null);

  const items = useLiveQuery(async () => {
    const all = await db.history.orderBy('lastRead').reverse().toArray();
    const seen = new Set<string>();
    const out: Item[] = [];
    for (const h of all) {
      if (seen.has(h.mangaId)) continue;
      seen.add(h.mangaId);
      const [chapter, manga] = await Promise.all([db.chapters.get(h.chapterId), db.manga.get(h.mangaId)]);
      if (chapter && manga) out.push({ history: h, chapter, manga });
    }
    return out;
  }, []);

  const q = query.trim().toLowerCase();
  const shown = (items ?? []).filter((i) => !q || displayTitle(i.manga).toLowerCase().includes(q));
  const groups: { day: number; items: Item[] }[] = [];
  for (const it of shown) {
    const day = dayKey(it.history.lastRead);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(it);
  }

  const resume = async (it: Item) => {
    if (!it.chapter.read) return nav(readerPath(it.chapter.id));
    const order = readingOrder(it.manga, await getMangaChapters(it.manga));
    const idx = order.findIndex((c) => c.id === it.chapter.id);
    const next = order.slice(idx + 1).find((c) => !c.read) ?? order[idx + 1];
    if (next) nav(readerPath(next.id));
    else {
      toast('No next chapter');
      nav(readerPath(it.chapter.id));
    }
  };

  return (
    <div>
      {searching ? (
        <TopBar>
          <SearchBar
            value={query}
            onChange={setQuery}
            onClose={() => {
              setSearching(false);
              setQuery('');
            }}
          />
        </TopBar>
      ) : (
        <TopBar
          title="History"
          actions={
            <>
              <IconButton icon="search" label="Search" onClick={() => setSearching(true)} />
              <IconButton icon="delete_sweep" label="Clear history" onClick={() => setConfirmAll(true)} disabled={!items?.length} />
            </>
          }
        />
      )}
      {!items ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <Empty message={q ? 'No results found' : 'Nothing read recently'} />
      ) : (
        <div className="list narrow">
          {groups.map((g) => (
            <div key={g.day}>
              <div className="list-header muted">{formatDate(g.items[0].history.lastRead)}</div>
              {g.items.map((it) => (
                <div className="row" key={it.history.chapterId} onClick={() => resume(it)}>
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      nav(mangaPath(it.manga.id));
                    }}
                  >
                    <Cover src={coverRef(it.manga)} className="thumb large cover" />
                  </div>
                  <div className="body">
                    <div className="primary-text">{displayTitle(it.manga)}</div>
                    <div className="secondary-text">
                      {it.chapter.chapterNumber >= 0 ? `Ch. ${chapterNumberText(it.chapter.chapterNumber)}` : it.chapter.name} - {formatTime(it.history.lastRead)}
                    </div>
                  </div>
                  <IconButton
                    icon="delete"
                    label="Remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRemove(it);
                    }}
                  />
                  <IconButton
                    icon="play_arrow"
                    label="Resume"
                    onClick={(e) => {
                      e.stopPropagation();
                      resume(it);
                    }}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {confirmAll && (
        <ConfirmDialog
          title="Remove everything"
          message="Are you sure? All history will be lost."
          onClose={() => setConfirmAll(false)}
          onConfirm={async () => {
            await db.history.clear();
            toast('History deleted');
          }}
        />
      )}
      {remove && <RemoveDialog item={remove} onClose={() => setRemove(null)} />}
    </div>
  );
}

function RemoveDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const [all, setAll] = useState(false);
  return (
    <Dialog
      title="Remove"
      small
      flush
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn text"
            onClick={async () => {
              if (all) await db.history.where('mangaId').equals(item.manga.id).delete();
              else await db.history.delete(item.history.chapterId);
              onClose();
            }}
          >
            Remove
          </button>
        </>
      }
    >
      <p style={{ padding: '0 24px' }}>This will remove the read date of this chapter. Are you sure?</p>
      <CheckRow label="Reset all chapters for this entry" checked={all} onChange={setAll} />
    </Dialog>
  );
}
