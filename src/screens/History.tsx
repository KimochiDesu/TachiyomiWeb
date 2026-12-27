import { isTextChapter } from '../lib/novels';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { CheckRow, ConfirmDialog, Dialog, Empty, IconButton, SearchBar, Spinner, Tabs, TopBar } from '../components/ui';
import { db, displayTitle, type Anime as AnimeEntry, type Chapter, type Episode, type History, type Manga } from '../db';
import { animePath, episodeLabel, formatSeconds, watchPath } from '../lib/anime';
import { withoutDuplicates } from '../lib/chapterVersions';
import { chapterNumberText, dayKey, formatDate, formatTime } from '../lib/format';
import { coverRef } from '../lib/images';
import { getMangaChapters, readingOrder } from '../lib/library';
import { mangaPath, readerPath } from '../lib/routes';
import { toast } from '../lib/store';
import { getSettings } from '../settings';
import { readHistory, watchHistory } from '../lib/nsfw';

interface Item {
  history: History;
  chapter: Chapter;
  manga: Manga;
}

export default function HistoryScreen() {
  const [params, setParams] = useSearchParams();
  // an Anime side once there's anything anime to show, as on Updates
  const hasAnime =
    (useLiveQuery(async () => (await db.animeHistory.count()) + (await db.anime.where('favorite').equals(1).count()), []) ?? 0) > 0;
  const hasNovels = (useLiveQuery(() => db.history.where('mangaId').startsWithAnyOf('-', '0::').filter((h) => isTextChapter(h.chapterId)).count(), []) ?? 0) > 0;
  const asked = params.get('tab');
  const tab = hasAnime && asked === 'anime' ? 'anime' : hasNovels && asked === 'novel' ? 'novel' : 'manga';
  const tabs = hasAnime || hasNovels ? (
    <Tabs
      fill
      value={tab}
      onChange={(t) => setParams(t === 'manga' ? {} : { tab: t }, { replace: true })}
      tabs={[
        { value: 'manga', label: 'Manga' },
        ...(hasAnime ? [{ value: 'anime', label: 'Anime' }] : []),
        ...(hasNovels ? [{ value: 'novel', label: 'Novels' }] : []),
      ]}
    />
  ) : null;
  return tab === 'anime' ? <AnimeHistoryScreen tabs={tabs} /> : <MangaHistory key={tab} tabs={tabs} novels={tab === 'novel'} />;
}

function MangaHistory({ tabs, novels }: { tabs: React.ReactNode; novels: boolean }) {
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [remove, setRemove] = useState<Item | null>(null);

  const items = useLiveQuery(async () => {
    const all = await readHistory();
    const seen = new Set<string>();
    const out: Item[] = [];
    for (const h of all) {
      if (seen.has(h.mangaId)) continue;
      seen.add(h.mangaId);
      const [chapter, manga] = await Promise.all([db.chapters.get(h.chapterId), db.manga.get(h.mangaId)]);
      if (chapter && manga && isTextChapter(h.chapterId) === novels) out.push({ history: h, chapter, manga });
    }
    return out;
  }, [novels]);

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
    const all = readingOrder(it.manga, await getMangaChapters(it.manga));
    const order = getSettings().skipDuplicates ? withoutDuplicates(all, it.chapter) : all;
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
      {tabs}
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
            // only what this list shows: the other of the normal and the NSFW history stays
            await db.history.bulkDelete((await readHistory()).filter((h) => isTextChapter(h.chapterId) === novels).map((h) => h.chapterId));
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

/** What you watched: one row per show, its latest episode, newest first. */
function AnimeHistoryScreen({ tabs }: { tabs: React.ReactNode }) {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  return (
    <div>
      {searching ? (
        <TopBar>
          <SearchBar
            value={query}
            onChange={setQuery}
            placeholder="Search anime…"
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
              <IconButton icon="delete_sweep" label="Clear anime history" onClick={() => setConfirmAll(true)} />
            </>
          }
        />
      )}
      {tabs}
      <AnimeHistory q={query} />
      {confirmAll && (
        <ConfirmDialog
          title="Remove everything"
          message="Are you sure? All anime history will be lost."
          onClose={() => setConfirmAll(false)}
          onConfirm={async () => {
            await db.animeHistory.bulkDelete((await watchHistory()).map((h) => h.episodeId));
            toast('History deleted');
          }}
        />
      )}
    </div>
  );
}

function AnimeHistory({ q }: { q: string }) {
  const nav = useNavigate();
  const rows = useLiveQuery(async () => {
    const hist = (await watchHistory()).slice(0, 300);
    const eps = await db.episodes.bulkGet(hist.map((h) => h.episodeId));
    const anime = await db.anime.bulkGet(hist.map((h) => h.animeId));
    // one row per anime: its latest episode
    const seen = new Set<string>();
    const out: { a: AnimeEntry; e: Episode; at: number }[] = [];
    hist.forEach((h, i) => {
      const a = anime[i];
      const e = eps[i];
      if (!a || !e || seen.has(a.id)) return;
      seen.add(a.id);
      out.push({ a, e, at: h.lastWatched });
    });
    return out;
  }, []);
  if (!rows) return null;
  const ql = q.trim().toLowerCase();
  const list = rows.filter((r) => !ql || r.a.title.toLowerCase().includes(ql));
  if (!list.length) return <Empty message="Nothing watched yet." />;
  return (
    <div className="list narrow">
      {list.map(({ a, e, at }) => (
        <div key={a.id} className="row" onClick={() => nav(animePath(a.id))}>
          <Cover src={a.thumbnailUrl} className="thumb" />
          <div className="body">
            <div className="primary-text">{a.title}</div>
            <div className="secondary-text">
              {episodeLabel(e)}
              {e.lastSecondSeen > 0 &&
                ` · ${formatSeconds(e.lastSecondSeen)}`}{" "}
              · {new Date(at).toLocaleDateString()}
            </div>
          </div>
          <IconButton
            icon="play_arrow"
            label="Resume"
            onClick={(ev) => {
              ev.stopPropagation();
              nav(watchPath(e.id));
            }}
          />
        </div>
      ))}
    </div>
  );
}
