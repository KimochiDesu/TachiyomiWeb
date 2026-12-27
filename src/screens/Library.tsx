import { isNovel, librarySide, switchLibrarySide } from '../lib/novels';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { CategoryPickerDialog, MangaCard, MangaGrid, type CardBadge } from '../components/manga';
import {
  CheckRow,
  Dialog,
  Empty,
  Icon,
  IconButton,
  OverflowMenu,
  RadioRow,
  SearchBar,
  Sheet,
  SortRow,
  Spinner,
  Switch,
  Tabs,
  TopBar,
  TriRow,
} from '../components/ui';
import { db, displayTitle, mangaId, MangaStatus, STATUS_LABEL, type TriState } from '../db';
import { deleteDownloads, enqueueDownloads } from '../lib/downloads';
import { coverRef } from '../lib/images';
import { cancelLibraryUpdate, libraryUpdate, markMangaRead, nextUnread, removeFromLibrary, repairCover, setMangaCategories, updateLibrary } from '../lib/library';
import { entryChapters, useLibrary, type LibraryEntry } from '../lib/libraryData';
import { mangaPath, readerPath, sourcePath } from '../lib/routes';
import { toast } from '../lib/store';
import { accountStore } from '../lib/account';
import { seriesOf } from '../lib/social';
import { LetterStrip } from '../components/LetterStrip';
import { firstOfLetters, fitsTags, tagsOf } from '../lib/shelf';
import { useToggle } from '../lib/range';
import { GoOnBar } from '../components/GoOnBar';
import { setPlace } from '../lib/upNext';
import { ShareDialog } from '../components/ShareDialog';
import { useProgressive } from '../lib/useProgressive';
import { setSettings, useSettings, type LibrarySort, type Settings } from '../settings';
import { knownSource, sourceName } from '../sources';
import { nsfwStore } from '../lib/nsfw';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function tri(v: TriState, cond: boolean) {
  return v === 0 || (v === 1 ? cond : !cond);
}

const SORTS: { value: LibrarySort; label: string }[] = [
  { value: 'alpha', label: 'Alphabetically' },
  { value: 'total', label: 'Total chapters' },
  { value: 'lastRead', label: 'Last read' },
  { value: 'lastUpdate', label: 'Last update check' },
  { value: 'unread', label: 'Unread count' },
  { value: 'latestChapter', label: 'Latest chapter' },
  { value: 'dateAdded', label: 'Date added' },
  { value: 'random', label: 'Random' },
];

interface Group {
  key: string;
  name: string;
  entries: LibraryEntry[];
  categoryId?: number;
}

export default function Library() {
  const nav = useNavigate();
  const st = useSettings();
  const all = useLibrary();
  const novels = librarySide.use() === 'novel';
  // your own books with text are novels too
  const texts = useLiveQuery(async () => new Set((await db.localSeries.toArray()).filter((s) => s.chapters.some((c) => c.url.includes('/text~'))).map((s) => mangaId('0', s.url))), []);
  const library = useMemo(() => texts && all?.filter((e) => (isNovel(e.manga) || texts.has(e.manga.id)) === novels), [all, novels, texts]);
  const nsfw = nsfwStore.use().on;
  const categories = useLiveQuery(() => db.categories.orderBy('order').toArray(), []) ?? [];
  const update = libraryUpdate.use();
  const [tab, setTab] = useState<string>(() => sessionStorage.getItem('library-tab') ?? '');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<'categories' | 'delete' | 'share' | 'shareList' | null>(null);
  const accounts = accountStore.use();
  const [seed] = useState(() => Math.random());

  useEffect(() => sessionStorage.setItem('library-tab', tab), [tab]);
  // nothing stays selected on the side that's no longer shown
  useEffect(() => setSelected(new Set()), [novels]);

  const filtered = useMemo(() => {
    if (!library) return [];
    const q = query.trim().toLowerCase();
    return library.filter((e) => {
      const m = e.manga;
      if (st.downloadedOnly && e.downloaded === 0) return false;
      if (!tri(st.filterDownloaded, e.downloaded > 0 || m.sourceId === '0')) return false;
      if (!tri(st.filterUnread, e.unread > 0)) return false;
      if (!tri(st.filterStarted, e.started)) return false;
      if (!tri(st.filterBookmarked, e.bookmarks > 0)) return false;
      if (!tri(st.filterCompleted, (m.custom?.status ?? m.status) === MangaStatus.Completed)) return false;
      if (!fitsTags(m.custom?.genres ?? m.genres, st.filterTags)) return false;
      if (q) {
        const hay = [displayTitle(m), m.title, m.author, m.artist, ...(m.custom?.genres ?? m.genres), sourceName(m.sourceId)]
          .filter(Boolean)
          .join('\n')
          .toLowerCase();
        // comma separated terms, "-term" excludes (Tachiyomi tag search)
        const terms = q.split(',').map((t) => t.trim()).filter(Boolean);
        for (const t of terms) {
          if (t.startsWith('-')) {
            if (hay.includes(t.slice(1))) return false;
          } else if (!hay.includes(t)) return false;
        }
      }
      return true;
    });
  }, [library, query, st]);

  const sorted = useMemo(() => {
    const dir = st.librarySortDesc ? -1 : 1;
    const key = (e: LibraryEntry): number => {
      switch (st.librarySort) {
        case 'total':
          return e.total;
        case 'lastRead':
          return e.lastRead;
        case 'lastUpdate':
          return e.manga.lastUpdate;
        case 'unread':
          return e.unread;
        case 'latestChapter':
          return e.latestUpload;
        case 'dateAdded':
          return e.manga.dateAdded;
        case 'random': {
          let h = seed * 1e9;
          for (const c of e.manga.id) h = (h * 31 + c.charCodeAt(0)) % 1e9;
          return h;
        }
        default:
          return 0;
      }
    };
    return [...filtered].sort((a, b) => {
      if (st.librarySort === 'alpha') return dir * collator.compare(displayTitle(a.manga), displayTitle(b.manga));
      return dir * (key(a) - key(b)) || collator.compare(displayTitle(a.manga), displayTitle(b.manga));
    });
  }, [filtered, st.librarySort, st.librarySortDesc, seed]);

  const groups: Group[] = useMemo(() => {
    switch (st.libraryGroup) {
      case 'none':
        return [{ key: 'all', name: 'All', entries: sorted }];
      case 'source': {
        const map = new Map<string, LibraryEntry[]>();
        sorted.forEach((e) => map.set(e.manga.sourceId, [...(map.get(e.manga.sourceId) ?? []), e]));
        return [...map.entries()]
          .map(([id, entries]) => ({ key: `s:${id}`, name: sourceName(id), entries }))
          .sort((a, b) => collator.compare(a.name, b.name));
      }
      case 'status': {
        const map = new Map<number, LibraryEntry[]>();
        sorted.forEach((e) => {
          const s = e.manga.custom?.status ?? e.manga.status;
          map.set(s, [...(map.get(s) ?? []), e]);
        });
        return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([s, entries]) => ({ key: `st:${s}`, name: STATUS_LABEL[s], entries }));
      }
      default: {
        const out: Group[] = [];
        const uncategorized = sorted.filter((e) => !e.manga.categories.some((c) => categories.some((k) => k.id === c)));
        if (uncategorized.length || !categories.length) out.push({ key: 'c:0', name: 'Default', entries: uncategorized, categoryId: 0 });
        for (const c of categories) {
          const entries = sorted.filter((e) => e.manga.categories.includes(c.id!));
          // the NSFW view has the tagged categories, and others only with something in them; the normal one has the others
          if (c.hidden || (!!c.nsfw !== nsfw && !entries.length)) continue;
          out.push({ key: `c:${c.id}`, name: c.name, entries, categoryId: c.id });
        }
        return out;
      }
    }
  }, [sorted, categories, st.libraryGroup, nsfw]);

  const current = groups.find((g) => g.key === tab) ?? groups[0];
  const progressive = useProgressive(current?.entries.length ?? 0, `${current?.key}|${query}|${st.librarySort}|${st.displayMode}`);
  const gridBox = useRef<HTMLDivElement>(null);
  const letters = useMemo(
    () => (st.letters && st.librarySort === 'alpha' && (current?.entries.length ?? 0) >= 40 ? firstOfLetters(current!.entries.map((e) => displayTitle(e.manga))) : []),
    [st.letters, st.librarySort, current],
  );
  const goTo = (index: number) => {
    // a long library is drawn bit by bit: up to there first
    flushSync(() => progressive.atLeast(index + 60));
    const el = gridBox.current?.firstElementChild?.children[index];
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - (showTabs ? 120 : 72) });
  };
  const showTabs = st.showCategoryTabs && groups.length > 1;
  const selecting = selected.size > 0;
  const total = library?.length ?? 0;

  const toggle = useToggle((current?.entries ?? []).map((e) => e.manga.id), setSelected);

  const selectedEntries = () => (library ?? []).filter((e) => selected.has(e.manga.id));

  const openRandom = () => {
    const pool = current?.entries ?? [];
    if (!pool.length) return;
    nav(mangaPath(pool[Math.floor(Math.random() * pool.length)].manga.id));
  };

  const badges = (e: LibraryEntry): CardBadge[] => {
    const out: CardBadge[] = [];
    if (st.badgeDownloaded && e.downloaded > 0 && e.manga.sourceId !== '0') out.push({ kind: 'dl', text: String(e.downloaded) });
    if (st.badgeUnread && e.unread > 0) out.push({ kind: 'unread', text: String(e.unread) });
    if (st.badgeLocal && e.manga.sourceId === '0') out.push({ kind: 'local', text: 'Local' });
    if (st.badgeLanguage) {
      const lang = knownSource(e.manga.sourceId)?.lang;
      if (lang && lang !== 'other') out.push({ kind: 'lang', text: lang.toUpperCase() });
    }
    return out;
  };

  const anyFilter = st.filterDownloaded || st.filterUnread || st.filterStarted || st.filterBookmarked || st.filterCompleted || Object.keys(st.filterTags).length > 0;

  return (
    <div>
      {selecting ? (
        <TopBar
          className="selecting"
          title={`${selected.size}`}
          actions={
            <>
              <IconButton
                icon="select_all"
                label="Select all"
                onClick={() => setSelected(new Set([...selected, ...(current?.entries ?? []).map((e) => e.manga.id)]))}
              />
              <IconButton
                icon="flip_to_back"
                label="Invert selection"
                onClick={() => setSelected(new Set((current?.entries ?? []).map((e) => e.manga.id).filter((id) => !selected.has(id))))}
              />
            </>
          }
        >
          <IconButton icon="close" label="Clear selection" onClick={() => setSelected(new Set())} />
          <div className="title">{selected.size} selected</div>
        </TopBar>
      ) : searching ? (
        <TopBar>
          <SearchBar
            value={query}
            onChange={setQuery}
            placeholder="Search title, author, tags (comma separated, -exclude)"
            onClose={() => {
              setSearching(false);
              setQuery('');
            }}
          />
        </TopBar>
      ) : (
        <TopBar
          title={
            <>
              Library
              <button type="button" className="chip side-switch" title={`Show ${novels ? 'manga' : 'novels'}`} onClick={switchLibrarySide}>
                {novels ? 'Novels' : 'Manga'} <Icon name="swap_horiz" />
              </button>
              {st.showItemCount && <span className="count">{showTabs ? current?.entries.length : total}</span>}
            </>
          }
          actions={
            <>
              <IconButton icon="search" label="Search" onClick={() => setSearching(true)} />
              <IconButton icon="filter_list" label="Filter" active={!!anyFilter} onClick={() => setSheet(true)} />
              <OverflowMenu
                items={[
                  { label: 'Update library', icon: 'refresh', onClick: () => updateLibrary() },
                  {
                    label: 'Update category',
                    icon: 'sync',
                    hidden: st.libraryGroup !== 'category' || current?.categoryId === undefined,
                    onClick: () => updateLibrary(current?.categoryId),
                  },
                  { label: 'Open random entry', icon: 'shuffle', onClick: openRandom },
                  { label: 'Add a book (EPUB, PDF)', icon: 'upload_file', onClick: () => nav(`${sourcePath('0')}?import`) },
                  {
                    label: groups.length > 1 ? `Share "${current?.name ?? ''}"` : 'Share this list',
                    icon: 'share',
                    hidden: !accounts.me || !(current?.entries ?? []).some((e) => e.manga.sourceId !== '0'),
                    onClick: () => setDialog('shareList'),
                  },
                ]}
              />
            </>
          }
        />
      )}

      {!searching && !selecting && <GoOnBar />}

      {showTabs && (
        <Tabs
          tabs={groups.map((g) => ({ value: g.key, label: g.name, count: st.showItemCount ? g.entries.length : undefined }))}
          value={current?.key ?? ''}
          onChange={setTab}
        />
      )}

      {update.running && (
        <div className="update-banner">
          <div className="grow">
            <div>
              Updating library ({update.done}/{update.total}){update.current ? ` · ${update.current}` : ''}
            </div>
            <div className="progress-bar">
              <div style={{ width: `${update.total ? (update.done / update.total) * 100 : 0}%` }} />
            </div>
          </div>
          <button className="btn text small" onClick={cancelLibraryUpdate}>
            Cancel
          </button>
        </div>
      )}

      {!library ? (
        <Spinner />
      ) : total === 0 && novels ? (
        <Empty message="No novels in your library yet. Add some from a novel source, or a book of your own.">
          <button className="btn tonal" onClick={() => nav('/browse?kind=novel')}>
            Browse novel sources
          </button>{' '}
          <button className="btn tonal" onClick={() => nav(`${sourcePath('0')}?import`)}>
            Add a book (EPUB, PDF)
          </button>
        </Empty>
      ) : total === 0 ? (
        <Empty message="Your library is empty">
          <button className="btn tonal" onClick={() => nav('/browse')}>
            Getting started guide: Browse sources
          </button>
        </Empty>
      ) : !current || current.entries.length === 0 ? (
        <Empty message={query ? 'No matches found in your library.' : anyFilter ? 'No matches for the current filters.' : 'This category is empty.'} />
      ) : (
        <>
        <div ref={gridBox} className={letters.length ? 'has-letters' : undefined}>
        <MangaGrid mode={st.displayMode} columns={st.columns}>
          {current.entries.slice(0, progressive.shown).map((e) => {
            return (
              <MangaCard
                key={e.manga.id}
                title={displayTitle(e.manga)}
                cover={coverRef(e.manga)}
                mode={st.displayMode}
                badges={badges(e)}
                selected={selected.has(e.manga.id)}
                subtitle={`${e.total} chapters · ${sourceName(e.manga.sourceId)}`}
                onClick={(ev) => (selecting || ev.shiftKey ? toggle(e.manga.id, ev) : nav(mangaPath(e.manga.id)))}
                onLongPress={() => toggle(e.manga.id)}
                onCoverBroken={() => repairCover(e.manga)}
                onContinue={
                  st.continueReadingButton && e.unread > 0
                    ? async () => {
                        // the chapters are read when needed, not kept with the library
                        const next = nextUnread(e.manga, await entryChapters(e.manga));
                        if (next) nav(readerPath(next.id));
                      }
                    : undefined
                }
              />
            );
          })}
        </MangaGrid>
        </div>
        {letters.length > 0 && !selecting && <LetterStrip letters={letters} onGo={goTo} />}
        <div ref={progressive.sentinel} />
        </>
      )}

      {selecting && (
        <div className="selection-bar">
          <IconButton icon="label" label="Change category" onClick={() => setDialog('categories')} />
          <IconButton
            icon="done_all"
            label="Mark as read"
            onClick={async () => {
              await markMangaRead([...selected], true);
              setSelected(new Set());
            }}
          />
          <IconButton
            icon="remove_done"
            label="Mark as unread"
            onClick={async () => {
              await markMangaRead([...selected], false);
              setSelected(new Set());
            }}
          />
          <IconButton
            icon="download"
            label="Download unread chapters"
            onClick={async () => {
              const ch = (await Promise.all(selectedEntries().map((e) => entryChapters(e.manga)))).flat().filter((c) => !c.read);
              await enqueueDownloads(ch);
              toast(`Queued ${ch.length} chapters`);
              setSelected(new Set());
            }}
          />
          <IconButton
            icon="low_priority"
            label="Add to Up next"
            onClick={async () => {
              const at = Date.now();
              const add = selectedEntries().filter((e) => !e.manga.queued);
              await Promise.all(add.map((e, i) => setPlace('manga', e.manga.id, at + i)));
              toast(add.length ? 'Added to Up next: see More' : 'Already in Up next');
              setSelected(new Set());
            }}
          />
          {selected.size === 1 && (
            <IconButton icon="swap_horiz" label="Migrate" onClick={() => nav(`/migrate/${encodeURIComponent([...selected][0])}`)} />
          )}
          {accounts.me && <IconButton icon="share" label="Share with someone on this server" onClick={() => setDialog('share')} />}
          <IconButton icon="delete" label="Remove from library" onClick={() => setDialog('delete')} />
        </div>
      )}
      {dialog === 'share' && (
        <ShareDialog
          items={selectedEntries()
            .map((e) => e.manga)
            .filter((m) => m.sourceId !== '0')
            .map(seriesOf)}
          onClose={() => setDialog(null)}
          onSent={() => setSelected(new Set())}
        />
      )}

      {dialog === 'shareList' && (
        // a whole tab (a category, or the library) at once; a share holds at most 50 series
        <ShareDialog
          items={(current?.entries ?? [])
            .map((e) => e.manga)
            .filter((m) => m.sourceId !== '0')
            .slice(0, 50)
            .map(seriesOf)}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'categories' && (
        <CategoryPickerDialog
          initial={selected.size === 1 ? selectedEntries()[0]?.manga.categories ?? [] : []}
          onClose={() => setDialog(null)}
          onConfirm={async (ids) => {
            await setMangaCategories([...selected], ids);
            setSelected(new Set());
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteDialog
          count={selected.size}
          onClose={() => setDialog(null)}
          onConfirm={async (removeFav, removeDl) => {
            const entries = selectedEntries();
            if (removeDl) await deleteDownloads((await Promise.all(entries.map((e) => entryChapters(e.manga)))).flat().map((c) => c.id));
            if (removeFav) await removeFromLibrary(entries.map((e) => e.manga));
            setSelected(new Set());
          }}
        />
      )}
      {sheet && <LibrarySheet st={st} tags={tagsOf((library ?? []).map((e) => e.manga.custom?.genres ?? e.manga.genres))} onClose={() => setSheet(false)} />}
    </div>
  );
}

function DeleteDialog({ count, onClose, onConfirm }: { count: number; onClose: () => void; onConfirm: (fav: boolean, dl: boolean) => void }) {
  const [fav, setFav] = useState(true);
  const [dl, setDl] = useState(false);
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
            disabled={!fav && !dl}
            onClick={() => {
              onConfirm(fav, dl);
              onClose();
            }}
          >
            OK
          </button>
        </>
      }
    >
      <p style={{ padding: '0 24px', margin: '0 0 8px' }}>{count} selected</p>
      <CheckRow label="From library" checked={fav} onChange={setFav} />
      <CheckRow label="Downloaded chapters" checked={dl} onChange={setDl} />
    </Dialog>
  );
}

function LibrarySheet({ st, tags, onClose }: { st: Settings; tags: { tag: string; n: number }[]; onClose: () => void }) {
  const [tab, setTab] = useState<'filter' | 'sort' | 'display'>('filter');
  const set = (p: Partial<Settings>) => setSettings(p);
  const [allTags, setAllTags] = useState(false);
  // on: only these, once more: none of these, and off again
  const nextTag = (tag: string) => {
    const k = tag.toLowerCase();
    const { [k]: now, ...rest } = st.filterTags;
    set({ filterTags: now === 2 ? rest : { ...rest, [k]: now ? 2 : 1 } });
  };
  const chosen = (t: { tag: string }) => st.filterTags[t.tag.toLowerCase()];
  return (
    <Sheet
      onClose={onClose}
      tabs={
        <Tabs
          fill
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'filter', label: 'Filter' },
            { value: 'sort', label: 'Sort' },
            { value: 'display', label: 'Display' },
          ]}
        />
      }
    >
      {tab === 'filter' && (
        <>
          <TriRow label="Downloaded" value={st.downloadedOnly ? 1 : st.filterDownloaded} disabled={st.downloadedOnly} onChange={(v) => set({ filterDownloaded: v })} />
          <TriRow label="Unread" value={st.filterUnread} onChange={(v) => set({ filterUnread: v })} />
          <TriRow label="Started" value={st.filterStarted} onChange={(v) => set({ filterStarted: v })} />
          <TriRow label="Bookmarked" value={st.filterBookmarked} onChange={(v) => set({ filterBookmarked: v })} />
          <TriRow label="Completed" value={st.filterCompleted} onChange={(v) => set({ filterCompleted: v })} />
          {tags.length > 0 && (
            <>
              <div className="list-header" style={{ display: 'flex', alignItems: 'center' }}>
                <span style={{ flex: 1 }}>Tags</span>
                {Object.keys(st.filterTags).length > 0 && (
                  <button className="btn text small" onClick={() => set({ filterTags: {} })}>
                    Clear
                  </button>
                )}
              </div>
              <div className="chip-row" style={{ flexWrap: 'wrap' }}>
                {tags
                  .filter((t, i) => allTags || i < 18 || chosen(t))
                  .map((t) => (
                    <button key={t.tag} className={`chip${chosen(t) === 1 ? ' selected' : chosen(t) === 2 ? ' excluded' : ''}`} aria-label={`${t.tag}: ${chosen(t) === 1 ? 'only these' : chosen(t) === 2 ? 'left out' : 'any'}`} onClick={() => nextTag(t.tag)}>
                      {chosen(t) === 1 && <Icon name="check" />}
                      {chosen(t) === 2 && <Icon name="block" />}
                      {t.tag} <span className="muted small-text">{t.n}</span>
                    </button>
                  ))}
                {tags.length > 18 && (
                  <button className="chip" onClick={() => setAllTags(!allTags)}>
                    <Icon name={allTags ? 'expand_less' : 'expand_more'} /> {allTags ? 'Fewer' : `All ${tags.length}`}
                  </button>
                )}
              </div>
              <p className="muted small-text" style={{ padding: '0 16px 8px', margin: 0 }}>
                Tap once for only these, twice to leave them out.
              </p>
            </>
          )}
        </>
      )}
      {tab === 'sort' && (
        <>
          {SORTS.map((s) => (
            <SortRow
              key={s.value}
              label={s.label}
              active={st.librarySort === s.value}
              desc={st.librarySortDesc}
              onClick={() =>
                st.librarySort === s.value
                  ? set({ librarySortDesc: !st.librarySortDesc })
                  : set({ librarySort: s.value, librarySortDesc: s.value !== 'alpha' })
              }
            />
          ))}
          <div className="list-header">Group by</div>
          {(
            [
              ['category', 'Category'],
              ['source', 'Source'],
              ['status', 'Status'],
              ['none', 'Ungrouped'],
            ] as const
          ).map(([v, l]) => (
            <RadioRow key={v} label={l} checked={st.libraryGroup === v} onClick={() => set({ libraryGroup: v })} />
          ))}
        </>
      )}
      {tab === 'display' && (
        <>
          <div className="list-header">Display mode</div>
          <div className="chip-row" style={{ flexWrap: 'wrap' }}>
            {(
              [
                ['compact', 'Compact grid'],
                ['comfortable', 'Comfortable grid'],
                ['cover', 'Cover-only grid'],
                ['list', 'List'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} className={`chip${st.displayMode === v ? ' selected' : ''}`} onClick={() => set({ displayMode: v })}>
                {l}
              </button>
            ))}
          </div>
          {st.displayMode !== 'list' && (
            <div className="section">
              <div className="field-label">Grid size: {st.columns ? `${st.columns} per row` : 'Auto'}</div>
              <input type="range" min={0} max={12} value={st.columns} onChange={(e) => set({ columns: Number(e.target.value) })} />
            </div>
          )}
          <div className="list-header">Badges</div>
          <SwitchRow label="Downloaded chapters" value={st.badgeDownloaded} onChange={(v) => set({ badgeDownloaded: v })} />
          <SwitchRow label="Unread chapters" value={st.badgeUnread} onChange={(v) => set({ badgeUnread: v })} />
          <SwitchRow label="Local source" value={st.badgeLocal} onChange={(v) => set({ badgeLocal: v })} />
          <SwitchRow label="Language" value={st.badgeLanguage} onChange={(v) => set({ badgeLanguage: v })} />
          <div className="list-header">Other</div>
          <SwitchRow label="Show continue reading button" value={st.continueReadingButton} onChange={(v) => set({ continueReadingButton: v })} />
          <SwitchRow label="Show category tabs" value={st.showCategoryTabs} onChange={(v) => set({ showCategoryTabs: v })} />
          <SwitchRow label="Show number of items" value={st.showItemCount} onChange={(v) => set({ showItemCount: v })} />
          <SwitchRow label="Letters at the side" sub="To jump to a name, when sorted by name" value={st.letters} onChange={(v) => set({ letters: v })} />
        </>
      )}
    </Sheet>
  );
}

export function SwitchRow({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="row" onClick={() => onChange(!value)}>
      <div className="body">
        <div className="primary-text" style={{ whiteSpace: 'normal' }}>
          {label}
        </div>
        {sub && <div className="secondary-text wrap">{sub}</div>}
      </div>
      <Switch checked={value} onChange={onChange} label={label} />
    </div>
  );
}
