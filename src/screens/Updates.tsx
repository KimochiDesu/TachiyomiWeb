import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DownloadButton } from '../components/DownloadButton';
import { Cover } from '../components/manga';
import { Empty, Icon, IconButton, Spinner, TopBar, useLongPress } from '../components/ui';
import { db, displayTitle, type Chapter, type Manga } from '../db';
import { deleteDownloads, enqueueDownloads } from '../lib/downloads';
import { dayKey, formatDate } from '../lib/format';
import { coverRef } from '../lib/images';
import { cancelLibraryUpdate, libraryUpdate, markChapters, updateLibrary } from '../lib/library';
import { mangaPath, readerPath } from '../lib/routes';
import { useSettings } from '../settings';

interface UpdateItem {
  chapter: Chapter;
  manga: Manga;
  downloaded: boolean;
}

export default function Updates() {
  const nav = useNavigate();
  const update = libraryUpdate.use();
  const { lastLibraryUpdate, downloadedOnly } = useSettings();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const items = useLiveQuery(async () => {
    const favs = new Map((await db.manga.where('favorite').equals(1).toArray()).map((m) => [m.id, m]));
    // include chapters of merged entries
    const owner = new Map<string, Manga>();
    for (const m of favs.values()) for (const id of m.merged ?? []) owner.set(id, m);
    const recent = await db.chapters.orderBy('dateFetch').reverse().limit(3000).toArray();
    const done = new Set((await db.downloads.where('status').equals('done').toArray()).map((d) => d.chapterId));
    const out: UpdateItem[] = [];
    for (const c of recent) {
      const m = favs.get(c.mangaId) ?? owner.get(c.mangaId);
      if (!m || c.dateFetch <= m.dateAdded) continue;
      const downloaded = done.has(c.id) || m.sourceId === '0';
      if (downloadedOnly && !downloaded) continue;
      out.push({ chapter: c, manga: m, downloaded });
      if (out.length >= 500) break;
    }
    return out;
  }, [downloadedOnly]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const sel = () => (items ?? []).filter((i) => selected.has(i.chapter.id));

  const groups: { day: number; items: UpdateItem[] }[] = [];
  for (const it of items ?? []) {
    const day = dayKey(it.chapter.dateFetch);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(it);
  }

  return (
    <div>
      {selected.size ? (
        <TopBar
          className="selecting"
          actions={
            <>
              <IconButton icon="select_all" label="Select all" onClick={() => setSelected(new Set((items ?? []).map((i) => i.chapter.id)))} />
              <IconButton
                icon="flip_to_back"
                label="Invert selection"
                onClick={() => setSelected(new Set((items ?? []).map((i) => i.chapter.id).filter((id) => !selected.has(id))))}
              />
            </>
          }
        >
          <IconButton icon="close" label="Clear selection" onClick={() => setSelected(new Set())} />
          <div className="title">{selected.size} selected</div>
        </TopBar>
      ) : (
        <TopBar
          title="Updates"
          subtitle={lastLibraryUpdate ? `Library last updated: ${formatDate(lastLibraryUpdate)} ${new Date(lastLibraryUpdate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : undefined}
          actions={
            update.running ? (
              <IconButton icon="close" label="Cancel update" onClick={cancelLibraryUpdate} />
            ) : (
              <IconButton icon="refresh" label="Update library" onClick={() => updateLibrary()} />
            )
          }
        />
      )}
      {update.running && (
        <div className="update-banner">
          <div className="grow">
            <div>
              Checking for new chapters ({update.done}/{update.total}){update.current ? ` · ${update.current}` : ''}
            </div>
            <div className="progress-bar">
              <div style={{ width: `${update.total ? (update.done / update.total) * 100 : 0}%` }} />
            </div>
          </div>
        </div>
      )}
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty message="No recent updates">
          <button className="btn tonal" onClick={() => updateLibrary()} disabled={update.running}>
            <Icon name="refresh" /> Check for updates
          </button>
        </Empty>
      ) : (
        <div className="list narrow">
          {groups.map((g) => (
            <div key={g.day}>
              <div className="list-header muted">{formatDate(g.items[0].chapter.dateFetch)}</div>
              {g.items.map((it) => (
                <UpdateRow
                  key={it.chapter.id}
                  item={it}
                  selected={selected.has(it.chapter.id)}
                  onClick={() => (selected.size ? toggle(it.chapter.id) : nav(readerPath(it.chapter.id)))}
                  onLong={() => toggle(it.chapter.id)}
                  onCover={() => nav(mangaPath(it.manga.id))}
                />
              ))}
            </div>
          ))}
        </div>
      )}
      {selected.size > 0 && (
        <div className="selection-bar">
          <IconButton icon="download" label="Download" onClick={() => (enqueueDownloads(sel().map((i) => i.chapter)), setSelected(new Set()))} />
          <IconButton icon="done_all" label="Mark as read" onClick={() => (markChapters([...selected], { read: true }), setSelected(new Set()))} />
          <IconButton icon="remove_done" label="Mark as unread" onClick={() => (markChapters([...selected], { read: false }), setSelected(new Set()))} />
          <IconButton icon="bookmark_add" label="Bookmark" onClick={() => (markChapters([...selected], { bookmark: true }), setSelected(new Set()))} />
          <IconButton icon="bookmark_remove" label="Remove bookmark" onClick={() => (markChapters([...selected], { bookmark: false }), setSelected(new Set()))} />
          <IconButton icon="delete" label="Delete downloads" onClick={() => (deleteDownloads([...selected]), setSelected(new Set()))} />
        </div>
      )}
    </div>
  );
}

function UpdateRow({ item, selected, onClick, onLong, onCover }: { item: UpdateItem; selected: boolean; onClick: () => void; onLong: () => void; onCover: () => void }) {
  const press = useLongPress(onLong, onClick);
  const c = item.chapter;
  return (
    <div className={`row${selected ? ' selected' : ''}${c.read ? ' dim' : ''}`} {...press}>
      <div
        onClick={(e) => {
          e.stopPropagation();
          onCover();
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Cover src={coverRef(item.manga)} className="thumb cover" />
      </div>
      <div className="body">
        <div className="primary-text">{displayTitle(item.manga)}</div>
        <div className="secondary-text">
          {c.bookmark && <Icon name="bookmark" filled style={{ fontSize: 14, color: 'var(--primary)', verticalAlign: -2, marginRight: 2 }} />}
          {c.name}
          {!c.read && c.lastPageRead > 0 && ` · Page ${c.lastPageRead + 1}`}
        </div>
      </div>
      <DownloadButton chapter={c} />
    </div>
  );
}
