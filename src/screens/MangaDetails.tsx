import { isNovel, placeText } from '../lib/novels';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DownloadButton } from '../components/DownloadButton';
import { CategoryPickerDialog, Cover, useFavoriteToggle } from '../components/manga';
import { ConfirmDialog, Dialog, Empty, Icon, IconButton, OverflowMenu, RadioRow, Sheet, SortRow, Spinner, Tabs, TopBar, TriRow, useLongPress } from '../components/ui';
import {
  db,
  DEFAULT_CHAPTER_SETTINGS,
  displayInfo,
  MangaStatus,
  STATUS_LABEL,
  type Chapter,
  type ChapterSettings,
  type CustomInfo,
  type Manga,
} from '../db';
import { deleteDownloads, enqueueDownloads } from '../lib/downloads';
import { toggleUpNext } from '../lib/upNext';
import { useToggle } from '../lib/range';
import { chapterNumberText, formatDate } from '../lib/format';
import { useCoverColor } from '../lib/coverColor';
import { coverRef, useImageSrc } from '../lib/images';
import {
  markChapters,
  nextUnread,
  readingOrder,
  refreshManga,
  setMangaCategories,
  sortChapters,
  updateChapterSettings,
  upsertNetworkManga,
} from '../lib/library';
import { globalSearchPath, mangaPath, readerPath, recommendationsPath, sourcePath } from '../lib/routes';
import { errorMessage, toast } from '../lib/store';
import { accountStore } from '../lib/account';
import { seriesOf } from '../lib/social';
import { CommentsPanel, useComments, useCommentsOpen } from '../components/Comments';
import { AuthorDialog, SeriesExtras } from '../components/SeriesExtras';
import { ReadingTimeLeft } from '../components/TimeLeft';
import { TrackingDialog } from '../components/Tracking';
import { ShareDialog } from '../components/ShareDialog';
import { useSettings } from '../settings';
import { getSource, sourceName } from '../sources';
import { deleteLocalSeries } from '../sources/local';
import { forgetBooks } from '../lib/books';
import { canOpenOnPhone, openOnPhone } from '../lib/openOnPhone';

const STATUS_ICON: Record<number, string> = {
  0: 'block',
  1: 'schedule',
  2: 'done_all',
  3: 'attach_money',
  4: 'done',
  5: 'close',
  6: 'pause',
};

export default function MangaDetails() {
  const { mangaId = '' } = useParams();
  const nav = useNavigate();
  const st = useSettings();
  const manga = useLiveQuery(async () => (await db.manga.get(mangaId)) ?? null, [mangaId]);
  const [notFound, setNotFound] = useState<string>();
  // deep link to an entry that was never browsed: fetch it from its source
  useEffect(() => {
    if (manga !== null) return;
    const sep = mangaId.indexOf('::');
    const src = sep > 0 ? getSource(mangaId.slice(0, sep)) : undefined;
    if (!src) return setNotFound('Entry not found');
    src
      .getMangaDetails(mangaId.slice(sep + 2))
      .then((d) => upsertNetworkManga(src.id, { ...d, url: mangaId.slice(sep + 2) }))
      .catch((e) => setNotFound(errorMessage(e)));
  }, [manga, mangaId]);
  // your own books can be shared once they're on the server
  const onServer = useLiveQuery(async () => (manga?.sourceId === '0' ? (await db.localSeries.get(manga.url))?.books : undefined), [manga?.id]);
  const chapters = useLiveQuery(async () => {
    const m = await db.manga.get(mangaId);
    if (!m) return [];
    return db.chapters.where('mangaId').anyOf([m.id, ...(m.merged ?? [])]).toArray();
  }, [mangaId, manga?.merged?.join('|')]);
  const downloaded = useLiveQuery(async () => {
    const ids = (chapters ?? []).map((c) => c.id);
    const d = await db.downloads.bulkGet(ids);
    return new Set(d.filter((x) => x?.status === 'done').map((x) => x!.chapterId));
  }, [chapters]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<null | 'sheet' | 'categories' | 'edit' | 'cover' | 'deleteLocal' | 'unmerge' | 'share' | 'tracking'>(null);
  const comments = useComments('manga', manga?.title);
  const [commentsOpen, setCommentsOpen] = useCommentsOpen();
  const accounts = accountStore.use();
  useCoverColor(manga ? coverRef(manga) : undefined);
  const { toggle: toggleFavorite, dialog: favDialog } = useFavoriteToggle();
  const source = manga ? getSource(manga.sourceId) : undefined;

  const refresh = async (m: Manga) => {
    setRefreshing(true);
    setError(undefined);
    try {
      const { added } = await refreshManga(m);
      for (const id of m.merged ?? []) {
        const other = await db.manga.get(id);
        if (other) await refreshManga(other, { details: !other.initialized }).catch(() => {});
      }
      if (added.length && m.initialized) toast(`${added.length} new chapter${added.length === 1 ? '' : 's'}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!manga) return;
    const stale = !manga.initialized || Date.now() - manga.lastFetched > (manga.favorite ? 12 : 1) * 3600e3;
    if (stale && getSource(manga.sourceId) && !st.downloadedOnly) refresh(manga);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manga?.id]);

  const cs: ChapterSettings = manga?.chapterSettings ?? DEFAULT_CHAPTER_SETTINGS;
  const isMerged = !!manga?.merged?.length;
  const visible = useMemo(() => {
    if (!chapters || !manga) return [];
    const isDl = (c: Chapter) => manga.sourceId === '0' || !!downloaded?.has(c.id);
    const f = (v: number, cond: boolean) => v === 0 || (v === 1 ? cond : !cond);
    const list = chapters.filter(
      (c) => f(cs.unread, !c.read) && f(cs.downloaded, isDl(c)) && f(cs.bookmarked, c.bookmark) && (!st.downloadedOnly || isDl(c)),
    );
    return sortChapters(list, cs, isMerged);
  }, [chapters, cs, downloaded, manga, isMerged, st.downloadedOnly]);

  const toggleSel = useToggle(visible.map((c) => c.id), setSelected);

  if (!manga)
    return (
      <div>
        <TopBar back title="" />
        {notFound ? <Empty message={notFound} /> : <Spinner />}
      </div>
    );

  const info = displayInfo(manga);
  const next = chapters ? nextUnread(manga, chapters) : undefined;
  const anyRead = chapters?.some((c) => c.read || c.lastPageRead > 0);
  const selecting = selected.size > 0;
  const selectedChapters = () => (chapters ?? []).filter((c) => selected.has(c.id));
  const order = chapters ? readingOrder(manga, chapters) : [];
  const download = (list: Chapter[]) => {
    enqueueDownloads(list);
    toast(list.length ? `Queued ${list.length} chapter${list.length === 1 ? '' : 's'}` : 'Nothing to download');
  };
  const unreadNotDl = order.filter((c) => !c.read && !downloaded?.has(c.id));
  const webUrl = source?.getMangaWebUrl?.(manga.url);
  const filterActive = cs.unread || cs.downloaded || cs.bookmarked;

  return (
    <div className="no-nav-page">
      {selecting ? (
        <TopBar
          className="selecting"
          actions={
            <>
              <IconButton icon="select_all" label="Select all" onClick={() => setSelected(new Set(visible.map((c) => c.id)))} />
              <IconButton
                icon="flip_to_back"
                label="Invert selection"
                onClick={() => setSelected(new Set(visible.map((c) => c.id).filter((id) => !selected.has(id))))}
              />
            </>
          }
        >
          <IconButton icon="close" label="Clear selection" onClick={() => setSelected(new Set())} />
          <div className="title">{selected.size} selected</div>
        </TopBar>
      ) : (
        <TopBar
          back
          title=""
          actions={
            <>
              <IconButton icon="refresh" label="Refresh" onClick={() => refresh(manga)} disabled={refreshing || !source} />
              <IconButton icon="filter_list" label="Filter chapters" active={!!filterActive} onClick={() => setDialog('sheet')} />
              <OverflowMenu
                items={[
                  { label: 'Download next chapter', icon: 'download', onClick: () => download(unreadNotDl.slice(0, 1)), hidden: manga.sourceId === '0' },
                  { label: 'Download next 5 chapters', icon: 'download', onClick: () => download(unreadNotDl.slice(0, 5)), hidden: manga.sourceId === '0' },
                  { label: 'Download next 10 chapters', icon: 'download', onClick: () => download(unreadNotDl.slice(0, 10)), hidden: manga.sourceId === '0' },
                  { label: 'Download unread', icon: 'download', onClick: () => download(unreadNotDl), hidden: manga.sourceId === '0' },
                  { label: 'Download all', icon: 'download_for_offline', onClick: () => download(order.filter((c) => !downloaded?.has(c.id))), hidden: manga.sourceId === '0' },
                  { label: 'Delete downloaded chapters', icon: 'delete', onClick: () => deleteDownloads(order.map((c) => c.id)), hidden: manga.sourceId === '0' },
                  { label: manga.queued ? 'Take off Up next' : 'Add to Up next', icon: 'low_priority', onClick: () => toggleUpNext('manga', manga.id, manga.queued), hidden: !manga.favorite },
                  { label: 'Open on your phone', icon: 'smartphone', onClick: () => openOnPhone({ ...seriesOf(manga), kind: 'manga' }), hidden: manga.sourceId === '0' || isNovel(manga) || !canOpenOnPhone() },
                  { label: 'Edit categories', icon: 'label', onClick: () => setDialog('categories'), hidden: !manga.favorite },
                  { label: 'Migrate', icon: 'swap_horiz', onClick: () => nav(`/migrate/${encodeURIComponent(manga.id)}`), hidden: !manga.favorite },
                  { label: 'Edit info', icon: 'edit', onClick: () => setDialog('edit') },
                  { label: 'Merge with another entry', icon: 'merge_type', onClick: () => nav(`/migrate/${encodeURIComponent(manga.id)}?merge=1`) },
                  { label: 'Unmerge entries', icon: 'call_split', onClick: () => setDialog('unmerge'), hidden: !isMerged },
                  {
                    label: 'Share link',
                    icon: 'link',
                    hidden: !webUrl,
                    onClick: async () => {
                      if (navigator.share) navigator.share({ title: info.title, url: webUrl }).catch(() => {});
                      else {
                        await navigator.clipboard.writeText(webUrl!);
                        toast('Link copied to clipboard');
                      }
                    },
                  },
                  { label: 'Delete from device', icon: 'delete_forever', onClick: () => setDialog('deleteLocal'), hidden: manga.sourceId !== '0' },
                ]}
              />
            </>
          }
        />
      )}
      {refreshing && (
        <div className="progress-bar indeterminate" style={{ position: 'sticky', top: 'calc(var(--top-h) + var(--banners))', zIndex: 19, borderRadius: 0 }}>
          <div />
        </div>
      )}

      <Header manga={manga} info={info} onCover={() => setDialog('cover')} />

      <div className="container" style={{ padding: '0 8px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-around', padding: '8px 0', maxWidth: 600 }}>
          <ActionButton
            icon={manga.favorite ? 'favorite' : 'favorite_border'}
            filled={!!manga.favorite}
            active={!!manga.favorite}
            label={manga.favorite ? 'In library' : 'Add to library'}
            onClick={() => toggleFavorite(manga)}
          />
          <ActionButton icon="public" label="WebView" disabled={!webUrl} onClick={() => window.open(webUrl, '_blank', 'noopener')} />
          <ActionButton icon="edit" label="Edit" onClick={() => setDialog('edit')} />
          <ActionButton icon="merge_type" label={isMerged ? `Merged (${manga.merged!.length + 1})` : 'Merge'} active={isMerged} onClick={() => nav(`/migrate/${encodeURIComponent(manga.id)}?merge=1`)} />
          {accounts.me && manga.sourceId !== '0' && <ActionButton icon="sync" label="Tracking" onClick={() => setDialog('tracking')} />}
          {accounts.me && (manga.sourceId !== '0' || !!onServer?.length) && <ActionButton icon="share" label="Share" onClick={() => setDialog('share')} />}
          {comments.available && manga.sourceId !== '0' && (
            <ActionButton icon="forum" label={comments.count ? `Comments (${comments.count})` : 'Comments'} onClick={() => setCommentsOpen(true)} />
          )}
        </div>

        {info.description && (
          <div className="section" style={{ position: 'relative' }}>
            <div
              style={{
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5,
                color: 'var(--on-surface-variant)',
                maxHeight: expanded ? undefined : '4.5em',
                overflow: 'hidden',
                maskImage: expanded ? undefined : 'linear-gradient(black 40%, transparent)',
                cursor: 'pointer',
              }}
              onClick={() => setExpanded(!expanded)}
            >
              {info.description}
            </div>
            <div className="center">
              <IconButton icon={expanded ? 'expand_less' : 'expand_more'} label={expanded ? 'Show less' : 'Show more'} onClick={() => setExpanded(!expanded)} />
            </div>
          </div>
        )}
        {info.genres.length > 0 && (
          <div className={expanded ? 'chips section' : 'chip-row'} style={expanded ? { marginBottom: 12 } : undefined}>
            {info.genres.map((g) => (
              <button
                key={g}
                className="chip"
                title="Click: search this source · Right click: global search"
                onClick={() => (source ? nav(sourcePath(manga.sourceId, { q: g })) : nav(globalSearchPath(g, isNovel(manga))))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  nav(globalSearchPath(g, isNovel(manga)));
                }}
              >
                {g}
              </button>
            ))}
          </div>
        )}

        {manga.sourceId !== '0' && <SeriesExtras kind="manga" title={info.title} />}

        {/* as in TachiyomiSY: what AniList, MangaUpdates and MyAnimeList suggest for this entry */}
        <div style={{ padding: '4px 16px 8px' }}>
          <button className="btn tonal" style={{ width: '100%' }} onClick={() => nav(recommendationsPath(manga.id))}>
            See recommendations
          </button>
        </div>

        {error && (
          <div className="row" style={{ cursor: 'default' }}>
            <Icon name="error" className="error-text" />
            <div className="body error-text">{error}</div>
            <button className="btn text small" onClick={() => refresh(manga)}>
              Retry
            </button>
          </div>
        )}

        <div className="row" style={{ cursor: 'default', minHeight: 48 }}>
          <div className="body" style={{ fontWeight: 500, fontSize: 16 }}>
            {chapters ? `${chapters.length} chapter${chapters.length === 1 ? '' : 's'}` : ''}
            {filterActive ? <span className="muted small-text"> · {visible.length} shown</span> : null}
            {chapters && <ReadingTimeLeft chapters={chapters} />}
          </div>
        </div>

        {chapters && chapters.length === 0 && !refreshing && <div className="center muted" style={{ padding: 32 }}>No chapters found</div>}
        <div className="list" style={{ paddingBottom: 96 }}>
          {visible.map((c) => (
            <ChapterRow
              key={c.id}
              chapter={c}
              manga={manga}
              selected={selected.has(c.id)}
              showSource={isMerged}
              onClick={(e) => (selecting || e.shiftKey ? toggleSel(c.id, e) : nav(readerPath(c.id)))}
              onLong={() => toggleSel(c.id)}
            />
          ))}
        </div>
      </div>

      {!selecting && next && (
        <button className="fab no-nav" onClick={() => nav(readerPath(next.id))}>
          <Icon name="play_arrow" filled />
          {anyRead ? 'Resume' : 'Start'}
        </button>
      )}

      {selecting && (
        <div className="selection-bar">
          <IconButton icon="bookmark_add" label="Bookmark" onClick={() => (markChapters([...selected], { bookmark: true }), setSelected(new Set()))} />
          <IconButton icon="bookmark_remove" label="Remove bookmark" onClick={() => (markChapters([...selected], { bookmark: false }), setSelected(new Set()))} />
          <IconButton icon="done_all" label="Mark as read" onClick={() => (markChapters([...selected], { read: true }), setSelected(new Set()))} />
          <IconButton icon="remove_done" label="Mark as unread" onClick={() => (markChapters([...selected], { read: false }), setSelected(new Set()))} />
          {selected.size === 1 && (
            <IconButton
              icon="keyboard_double_arrow_down"
              label="Mark previous as read"
              onClick={() => {
                const idx = order.findIndex((c) => selected.has(c.id));
                markChapters(order.slice(0, idx).map((c) => c.id), { read: true });
                setSelected(new Set());
              }}
            />
          )}
          {manga.sourceId !== '0' && (
            <>
              <IconButton icon="download" label="Download" onClick={() => (download(selectedChapters()), setSelected(new Set()))} />
              <IconButton icon="delete" label="Delete downloads" onClick={() => (deleteDownloads([...selected]), setSelected(new Set()))} />
            </>
          )}
        </div>
      )}

      {dialog === 'sheet' && <ChapterSheet manga={manga} settings={cs} merged={isMerged} onClose={() => setDialog(null)} />}
      {dialog === 'categories' && (
        <CategoryPickerDialog initial={manga.categories} onClose={() => setDialog(null)} onConfirm={(ids) => setMangaCategories([manga.id], ids)} />
      )}
      {dialog === 'edit' && <EditInfoDialog manga={manga} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog items={[manga.sourceId === '0' ? { ...seriesOf(manga), kind: 'book', books: onServer } : seriesOf(manga)]} onClose={() => setDialog(null)} />}
      {dialog === 'tracking' && <TrackingDialog kind="manga" id={manga.id} title={manga.title} onClose={() => setDialog(null)} />}
      {commentsOpen && comments.available && manga.sourceId !== '0' && (
        <CommentsPanel kind="manga" title={manga.title} series={{ ...seriesOf(manga), title: manga.title, kind: 'manga' }} onClose={() => setCommentsOpen(false)} />
      )}
      {dialog === 'cover' && <CoverDialog manga={manga} onClose={() => setDialog(null)} />}
      {dialog === 'unmerge' && (
        <UnmergeDialog manga={manga} onClose={() => setDialog(null)} />
      )}
      {dialog === 'deleteLocal' && (
        <ConfirmDialog
          title="Delete from device"
          message="This removes this entry's files from this browser, and its books from your server. Other devices that have them keep theirs. This cannot be undone."
          confirmLabel="Delete"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await forgetBooks(manga.url);
            } catch (e) {
              return toast(`Not deleted: ${errorMessage(e)}`);
            }
            await deleteLocalSeries(manga.url);
            await db.chapters.where('mangaId').equals(manga.id).delete();
            await db.history.where('mangaId').equals(manga.id).delete();
            await db.manga.delete(manga.id);
            toast('Deleted');
            nav(-1);
          }}
        />
      )}
      {favDialog}
    </div>
  );
}

function Header({ manga, info, onCover }: { manga: Manga; info: ReturnType<typeof displayInfo>; onCover: () => void }) {
  const src = useImageSrc(coverRef(manga));
  const nav = useNavigate();
  const [author, setAuthor] = useState<string | null>(null);
  return (
    <div style={{ position: 'relative', overflow: 'hidden', marginTop: -64, paddingTop: 64 }}>
      {src && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: `url("${src}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center 30%',
            opacity: 0.25,
            filter: 'blur(3px)',
            maskImage: 'linear-gradient(black, transparent)',
          }}
        />
      )}
      <div className="container" style={{ position: 'relative', display: 'flex', gap: 16, padding: '16px 16px 8px' }}>
        <div style={{ width: 110, flexShrink: 0, cursor: 'zoom-in' }} onClick={onCover}>
          <Cover src={coverRef(manga)} alt={info.title} />
        </div>
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'center' }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 500, lineHeight: 1.3, userSelect: 'text' }}>
            {/* searches all sources for this title, as tapping the title does in the app (not when selecting it to copy) */}
            <Link
              to={globalSearchPath(info.title, isNovel(manga))}
              className="source-link"
              title="Search other sources for this title"
              onClick={(e) => window.getSelection()?.toString() && e.preventDefault()}
            >
              {info.title}
            </Link>
          </h1>
          {(info.author || info.artist) && (
            <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="person" style={{ fontSize: 16 }} />
              {/* what else they made; the app searches all sources, which the dialog does too */}
              <span style={{ userSelect: 'text' }}>
                {[...new Set([info.author, info.artist].flatMap((a) => (a ?? '').split(/\s*,\s*/)).filter(Boolean))].map((name, i) => (
                  <span key={name}>
                    {i > 0 && ', '}
                    <button type="button" className="source-link author-link" title={`More by ${name}`} onClick={() => !window.getSelection()?.toString() && setAuthor(name)}>
                      {name}
                    </button>
                  </span>
                ))}
              </span>
            </div>
          )}
          <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Icon name={STATUS_ICON[info.status] ?? 'block'} style={{ fontSize: 16 }} />
            {STATUS_LABEL[info.status]}
            <span>•</span>
            {/* opens the source's Popular / Latest / Filter page, as in the app */}
            {getSource(manga.sourceId) ? (
              <Link to={sourcePath(manga.sourceId)} className="source-link" title="Browse this source">
                {sourceName(manga.sourceId)}
              </Link>
            ) : (
              sourceName(manga.sourceId)
            )}
          </div>
        </div>
      </div>
      {author && <AuthorDialog name={author} title={manga.title} onClose={() => setAuthor(null)} onGo={(to) => (setAuthor(null), nav(to))} />}
    </div>
  );
}

function ActionButton({ icon, label, onClick, active, filled, disabled }: { icon: string; label: string; onClick: () => void; active?: boolean; filled?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 4,
        padding: '8px 4px',
        borderRadius: 12,
        flex: 1,
        fontSize: 12,
        color: active ? 'var(--primary)' : 'var(--on-surface-variant)',
        opacity: disabled ? 0.38 : 1,
      }}
      className="action-btn"
    >
      <Icon name={icon} filled={filled} />
      {label}
    </button>
  );
}

function ChapterRow({
  chapter: c,
  manga,
  selected,
  showSource,
  onClick,
  onLong,
}: {
  chapter: Chapter;
  manga: Manga;
  selected: boolean;
  showSource: boolean;
  onClick: (e: React.MouseEvent) => void;
  onLong: () => void;
}) {
  const press = useLongPress(onLong, onClick);
  const cs = manga.chapterSettings ?? DEFAULT_CHAPTER_SETTINGS;
  const title = cs.display === 'number' && c.chapterNumber >= 0 ? `Chapter ${chapterNumberText(c.chapterNumber)}` : c.name;
  const sub = [
    c.dateUpload ? formatDate(c.dateUpload) : '',
    !c.read && c.lastPageRead > 0 ? placeText(c) : '',
    c.scanlator ?? '',
    showSource ? sourceName(c.mangaId.split('::')[0]) : '',
  ].filter(Boolean);
  return (
    <div className={`row${selected ? ' selected' : ''}${c.read ? ' dim' : ''}`} {...press} style={{ paddingRight: 4 }}>
      <div className="body">
        <div className="primary-text" style={{ display: 'flex', alignItems: 'center', gap: 4, color: c.bookmark ? 'var(--primary)' : undefined }}>
          {c.bookmark && <Icon name="bookmark" filled style={{ fontSize: 16 }} />}
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
        </div>
        <div className="secondary-text">{sub.join(' • ')}</div>
      </div>
      <DownloadButton chapter={c} />
    </div>
  );
}

function ChapterSheet({ manga, settings: s, merged, onClose }: { manga: Manga; settings: ChapterSettings; merged: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'filter' | 'sort' | 'display'>('filter');
  const set = (p: Partial<ChapterSettings>) => updateChapterSettings(manga, p);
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
          <TriRow label="Downloaded" value={s.downloaded} onChange={(v) => set({ downloaded: v })} />
          <TriRow label="Unread" value={s.unread} onChange={(v) => set({ unread: v })} />
          <TriRow label="Bookmarked" value={s.bookmarked} onChange={(v) => set({ bookmarked: v })} />
        </>
      )}
      {tab === 'sort' && (
        <>
          {(
            [
              ['source', merged ? 'By source (uses chapter number when merged)' : 'By source'],
              ['number', 'By chapter number'],
              ['upload', 'By upload date'],
              ['alpha', 'Alphabetically'],
            ] as const
          ).map(([v, l]) => (
            <SortRow key={v} label={l} active={s.sortBy === v} desc={s.desc} onClick={() => (s.sortBy === v ? set({ desc: !s.desc }) : set({ sortBy: v, desc: true }))} />
          ))}
        </>
      )}
      {tab === 'display' && (
        <>
          <RadioRow label="Source title" checked={s.display === 'name'} onClick={() => set({ display: 'name' })} />
          <RadioRow label="Chapter number" checked={s.display === 'number'} onClick={() => set({ display: 'number' })} />
        </>
      )}
    </Sheet>
  );
}

function EditInfoDialog({ manga, onClose }: { manga: Manga; onClose: () => void }) {
  const info = displayInfo(manga);
  const [title, setTitle] = useState(info.title);
  const [author, setAuthor] = useState(info.author ?? '');
  const [artist, setArtist] = useState(info.artist ?? '');
  const [description, setDescription] = useState(info.description ?? '');
  const [genres, setGenres] = useState(info.genres.join(', '));
  const [status, setStatus] = useState<MangaStatus>(info.status);
  const [cover, setCover] = useState<File | null | 'reset'>(null);

  const save = async () => {
    const g = genres.split(',').map((x) => x.trim()).filter(Boolean);
    const custom: CustomInfo = {
      title: title.trim() && title.trim() !== manga.title ? title.trim() : undefined,
      author: author !== (manga.author ?? '') ? author : undefined,
      artist: artist !== (manga.artist ?? '') ? artist : undefined,
      description: description !== (manga.description ?? '') ? description : undefined,
      genres: g.join('|') !== manga.genres.join('|') ? g : undefined,
      status: status !== manga.status ? status : undefined,
      cover: manga.custom?.cover,
    };
    if (cover === 'reset') {
      await db.covers.delete(`custom:${manga.id}`);
      custom.cover = undefined;
    } else if (cover) {
      await db.covers.put({ id: `custom:${manga.id}`, blob: cover });
      custom.cover = true;
    }
    const clean = Object.fromEntries(Object.entries(custom).filter(([, v]) => v !== undefined)) as CustomInfo;
    await db.manga.update(manga.id, { custom: Object.keys(clean).length ? clean : undefined });
    toast('Info updated');
    onClose();
  };

  return (
    <Dialog
      title="Edit info"
      onClose={onClose}
      actions={
        <>
          <button
            className="btn text"
            style={{ marginRight: 'auto' }}
            onClick={async () => {
              await db.covers.delete(`custom:${manga.id}`);
              await db.manga.update(manga.id, { custom: undefined });
              toast('Reset to source info');
              onClose();
            }}
          >
            Reset
          </button>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <label className="field-label">Title</label>
      <input className="textfield" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="field-label">Author</label>
      <input className="textfield" value={author} onChange={(e) => setAuthor(e.target.value)} />
      <label className="field-label">Artist</label>
      <input className="textfield" value={artist} onChange={(e) => setArtist(e.target.value)} />
      <label className="field-label">Description</label>
      <textarea className="textfield" value={description} onChange={(e) => setDescription(e.target.value)} />
      <label className="field-label">Tags (comma separated)</label>
      <input className="textfield" value={genres} onChange={(e) => setGenres(e.target.value)} />
      <label className="field-label">Status</label>
      <select className="textfield" value={status} onChange={(e) => setStatus(Number(e.target.value))}>
        {Object.entries(STATUS_LABEL).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <label className="field-label">Cover</label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <label className="btn tonal small">
          <Icon name="image" /> Choose image
          <input hidden type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && setCover(e.target.files[0])} />
        </label>
        {manga.custom?.cover && (
          <button className="btn text small" onClick={() => setCover('reset')}>
            Use source cover
          </button>
        )}
        <span className="small-text">{cover === 'reset' ? 'Source cover' : cover ? cover.name : ''}</span>
      </div>
    </Dialog>
  );
}

function CoverDialog({ manga, onClose }: { manga: Manga; onClose: () => void }) {
  // the full-size cover here: elsewhere the server sends covers shrunk to card size
  const ref = coverRef(manga);
  const src = useImageSrc(ref?.startsWith('/ext/sources/') && ref.includes('/cover?') ? `${ref}&full=1` : ref);
  return (
    <Dialog
      onClose={onClose}
      actions={
        <>
          <label className="btn text" style={{ marginRight: 'auto' }}>
            Set custom cover
            <input
              hidden
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                await db.covers.put({ id: `custom:${manga.id}`, blob: f });
                await db.manga.update(manga.id, { custom: { ...manga.custom, cover: true } });
                toast('Cover updated');
                onClose();
              }}
            />
          </label>
          {src && (
            <a className="btn text" href={src} download={`${manga.title}.jpg`}>
              Save
            </a>
          )}
          <button className="btn text" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {src ? <img src={src} alt="" style={{ width: '100%', borderRadius: 12, marginTop: 24 }} /> : <Empty message="No cover" />}
    </Dialog>
  );
}

function UnmergeDialog({ manga, onClose }: { manga: Manga; onClose: () => void }) {
  const others = useLiveQuery(() => db.manga.bulkGet(manga.merged ?? []), [manga.merged?.join('|')]) ?? [];
  const nav = useNavigate();
  return (
    <Dialog title="Merged entries" flush onClose={onClose} actions={<button className="btn text" onClick={onClose}>Done</button>}>
      {others.map(
        (o) =>
          o && (
            <div className="row" key={o.id} style={{ cursor: 'default' }}>
              <Cover src={coverRef(o)} className="thumb cover" />
              <div className="body" onClick={() => nav(mangaPath(o.id))} style={{ cursor: 'pointer' }}>
                <div className="primary-text">{o.title}</div>
                <div className="secondary-text">{sourceName(o.sourceId)}</div>
              </div>
              <button
                className="btn text small"
                onClick={async () => {
                  const merged = (manga.merged ?? []).filter((x) => x !== o.id);
                  await db.manga.update(manga.id, { merged: merged.length ? merged : undefined });
                  if (!merged.length) onClose();
                }}
              >
                Unmerge
              </button>
            </div>
          ),
      )}
    </Dialog>
  );
}
