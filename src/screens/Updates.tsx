import { isNovel, placeText } from "../lib/novels";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { DownloadButton } from "../components/DownloadButton";
import { Cover } from "../components/manga";
import {
  Empty,
  Icon,
  IconButton,
  Spinner,
  Tabs,
  TopBar,
  useLongPress,
} from "../components/ui";
import {
  db,
  displayTitle,
  type Anime,
  type Chapter,
  type Episode,
  type Manga,
} from "../db";
import {
  animePath,
  episodeLabel,
  formatSeconds,
  updateAnimeLibrary,
  watchPath,
} from "../lib/anime";
import { toast } from "../lib/store";
import { deleteDownloads, enqueueDownloads } from "../lib/downloads";
import { dayKey, formatDate } from "../lib/format";
import { coverRef } from "../lib/images";
import {
  cancelLibraryUpdate,
  libraryUpdate,
  markChapters,
  updateLibrary,
} from "../lib/library";
import { useToggle } from "../lib/range";
import { mangaPath, readerPath } from "../lib/routes";
import { getServerUpdates } from "../lib/serverUpdates";
import { setSettings, useSettings } from "../settings";
import { libraryAnime, libraryManga } from "../lib/nsfw";

interface UpdateItem {
  chapter: Chapter;
  manga: Manga;
  downloaded: boolean;
}

export default function Updates() {
  const [params, setParams] = useSearchParams();
  // anime get their own tab once there's an anime library
  const hasAnime =
    (useLiveQuery(() => db.anime.where("favorite").equals(1).count(), []) ??
      0) > 0;
  const hasNovels = (useLiveQuery(() => db.manga.where("favorite").equals(1).filter(isNovel).count(), []) ?? 0) > 0;
  const asked = params.get("tab");
  const tab = hasAnime && asked === "anime" ? "anime" : hasNovels && asked === "novel" ? "novel" : "manga";
  const tabs = hasAnime || hasNovels ? (
    <Tabs
      fill
      value={tab}
      onChange={(t) =>
        setParams(t === "manga" ? {} : { tab: t }, { replace: true })
      }
      tabs={[
        { value: "manga", label: "Manga" },
        ...(hasAnime ? [{ value: "anime", label: "Anime" }] : []),
        ...(hasNovels ? [{ value: "novel", label: "Novels" }] : []),
      ]}
    />
  ) : null;
  return tab === "anime" ? (
    <AnimeUpdates tabs={tabs} />
  ) : (
    <MangaUpdates key={tab} tabs={tabs} novels={tab === "novel"} />
  );
}

function MangaUpdates({ tabs, novels }: { tabs: React.ReactNode; novels: boolean }) {
  const nav = useNavigate();
  const update = libraryUpdate.use();
  const { lastLibraryUpdate, downloadedOnly, updatesBySeries } = useSettings();
  // rows of several chapters that were opened
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const items = useLiveQuery(async () => {
    const favs = new Map(
      (await libraryManga()).map((m) => [
        m.id,
        m,
      ]),
    );
    // include chapters of merged entries
    const owner = new Map<string, Manga>();
    for (const m of favs.values())
      for (const id of m.merged ?? []) owner.set(id, m);
    const recent = await db.chapters
      .orderBy("dateFetch")
      .reverse()
      .limit(3000)
      .toArray();
    const done = new Set(
      (await db.downloads.where("status").equals("done").toArray()).map(
        (d) => d.chapterId,
      ),
    );
    const out: UpdateItem[] = [];
    for (const c of recent) {
      const m = favs.get(c.mangaId) ?? owner.get(c.mangaId);
      if (!m || isNovel(m) !== novels || c.dateFetch <= m.dateAdded) continue;
      const downloaded = done.has(c.id) || m.sourceId === "0";
      if (downloadedOnly && !downloaded) continue;
      out.push({ chapter: c, manga: m, downloaded });
      if (out.length >= 500) break;
    }
    return out;
  }, [downloadedOnly, novels]);

  // the server checks on its own, and other devices do too: their chapters come with the sync
  const [serverCheck, setServerCheck] = useState(0);
  useEffect(() => void getServerUpdates().then((s) => setServerCheck(s?.lastRun ?? 0), () => {}), []);
  const lastCheck = Math.max(lastLibraryUpdate, serverCheck, items?.[0]?.chapter.dateFetch ?? 0);

  // in the order they are shown, so a range has only what is between
  const shown = updatesBySeries ? bySeries(items ?? [], (i) => `${dayKey(i.chapter.dateFetch)}|${i.manga.id}`).flat() : items ?? [];
  const toggle = useToggle(shown.map((i) => i.chapter.id), setSelected);
  const sel = () => (items ?? []).filter((i) => selected.has(i.chapter.id));

  const groups: { day: number; items: UpdateItem[] }[] = [];
  const row = (it: UpdateItem, inside?: boolean) => (
    <UpdateRow
      key={it.chapter.id}
      item={it}
      inside={inside}
      selected={selected.has(it.chapter.id)}
      onClick={(e) => (selected.size || e.shiftKey ? toggle(it.chapter.id, e) : nav(readerPath(it.chapter.id)))}
      onLong={() => toggle(it.chapter.id)}
      onCover={() => nav(mangaPath(it.manga.id))}
    />
  );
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
              <IconButton
                icon="select_all"
                label="Select all"
                onClick={() =>
                  setSelected(new Set((items ?? []).map((i) => i.chapter.id)))
                }
              />
              <IconButton
                icon="flip_to_back"
                label="Invert selection"
                onClick={() =>
                  setSelected(
                    new Set(
                      (items ?? [])
                        .map((i) => i.chapter.id)
                        .filter((id) => !selected.has(id)),
                    ),
                  )
                }
              />
            </>
          }
        >
          <IconButton
            icon="close"
            label="Clear selection"
            onClick={() => setSelected(new Set())}
          />
          <div className="title">{selected.size} selected</div>
        </TopBar>
      ) : (
        <TopBar
          title="Updates"
          subtitle={
            lastCheck
              ? `Library last updated: ${formatDate(lastCheck)} ${new Date(lastCheck).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : undefined
          }
          actions={
            <>
              <GroupButton one="One row per chapter" />
              <IconButton
                icon="calendar_month"
                label="Release calendar"
                onClick={() => nav("/updates/calendar")}
              />
              {update.running ? (
                <IconButton
                  icon="close"
                  label="Cancel update"
                  onClick={cancelLibraryUpdate}
                />
              ) : (
                <IconButton
                  icon="refresh"
                  label="Update library"
                  onClick={() => updateLibrary()}
                />
              )}
            </>
          }
        />
      )}
      {!selected.size && tabs}
      {update.running && (
        <div className="update-banner">
          <div className="grow">
            <div>
              Checking for new chapters ({update.done}/{update.total})
              {update.current ? ` · ${update.current}` : ""}
            </div>
            <div className="progress-bar">
              <div
                style={{
                  width: `${update.total ? (update.done / update.total) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty message="No recent updates">
          <button
            className="btn tonal"
            onClick={() => updateLibrary()}
            disabled={update.running}
          >
            <Icon name="refresh" /> Check for updates
          </button>
        </Empty>
      ) : (
        <div className="list narrow">
          {groups.map((g) => (
            <div key={g.day}>
              <div className="list-header muted">
                {formatDate(g.items[0].chapter.dateFetch)}
              </div>
              {(updatesBySeries ? bySeries(g.items, (i) => i.manga.id) : [g.items]).map((list) => {
                const key = `${g.day}|${list[0].manga.id}`;
                if (!updatesBySeries || list.length === 1) return list.map((i) => row(i));
                const open = opened.has(key);
                const unread = list.filter((i) => !i.chapter.read);
                return (
                  <SeriesRow
                    key={key}
                    cover={coverRef(list[0].manga)}
                    title={displayTitle(list[0].manga)}
                    count={`${list.length} chapters`}
                    left={unread.length}
                    all={list.length}
                    leftWord="unread"
                    open={open}
                    onToggle={() => setOpened(flip(key))}
                    onCover={() => nav(mangaPath(list[0].manga.id))}
                    playLabel="Read the first of them"
                    onPlay={() =>
                      nav(readerPath([...unread].sort((a, b) => a.chapter.chapterNumber - b.chapter.chapterNumber || b.chapter.sourceOrder - a.chapter.sourceOrder)[0].chapter.id))
                    }
                  >
                    {list.map((i) => row(i, true))}
                  </SeriesRow>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {selected.size > 0 && (
        <div className="selection-bar">
          <IconButton
            icon="download"
            label="Download"
            onClick={() => (
              enqueueDownloads(sel().map((i) => i.chapter)),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="done_all"
            label="Mark as read"
            onClick={() => (
              markChapters([...selected], { read: true }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="remove_done"
            label="Mark as unread"
            onClick={() => (
              markChapters([...selected], { read: false }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="bookmark_add"
            label="Bookmark"
            onClick={() => (
              markChapters([...selected], { bookmark: true }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="bookmark_remove"
            label="Remove bookmark"
            onClick={() => (
              markChapters([...selected], { bookmark: false }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="delete"
            label="Delete downloads"
            onClick={() => (
              deleteDownloads([...selected]),
              setSelected(new Set())
            )}
          />
        </div>
      )}
    </div>
  );
}

/** a day's updates by series, in the order of their newest */
function bySeries<T>(list: T[], id: (item: T) => string): T[][] {
  const out = new Map<string, T[]>();
  for (const it of list) out.set(id(it), [...(out.get(id(it)) ?? []), it]);
  return [...out.values()];
}

/** opens a closed key and closes an open one */
const flip = (key: string) => (s: Set<string>) => {
  const n = new Set(s);
  if (!n.delete(key)) n.add(key);
  return n;
};

function GroupButton({ one }: { one: string }) {
  const { updatesBySeries } = useSettings();
  return (
    <IconButton
      icon="stacks"
      label={updatesBySeries ? one : "One row per series"}
      active={updatesBySeries}
      onClick={() => setSettings({ updatesBySeries: !updatesBySeries })}
    />
  );
}

/** One series with several updates on a day; pressing it shows them. */
function SeriesRow({
  cover,
  title,
  count,
  left,
  all,
  leftWord,
  open,
  onToggle,
  onCover,
  playLabel,
  onPlay,
  children,
}: {
  cover?: string;
  title: string;
  count: string;
  left: number;
  all: number;
  leftWord: string;
  open: boolean;
  onToggle: () => void;
  onCover: () => void;
  playLabel: string;
  onPlay: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={open ? "update-series open" : "update-series"}>
      <div
        className={`row${left ? "" : " dim"}`}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onToggle();
        }}
      >
        <div
          onClick={(e) => {
            e.stopPropagation();
            onCover();
          }}
        >
          <Cover src={cover} className="thumb cover" />
        </div>
        <div className="body">
          <div className="primary-text">{title}</div>
          <div className="secondary-text">
            {count}
            {left < all && ` · ${left} ${leftWord}`}
          </div>
        </div>
        {left > 0 && (
          <IconButton
            icon="play_arrow"
            label={playLabel}
            onClick={(e) => {
              e.stopPropagation();
              onPlay();
            }}
          />
        )}
        <Icon name={open ? "expand_less" : "expand_more"} />
      </div>
      {open && children}
    </div>
  );
}

function UpdateRow({
  item,
  inside,
  selected,
  onClick,
  onLong,
  onCover,
}: {
  item: UpdateItem;
  /** under its series' row: no cover or title again, and who translated it */
  inside?: boolean;
  selected: boolean;
  onClick: (e: React.MouseEvent) => void;
  onLong: () => void;
  onCover: () => void;
}) {
  const press = useLongPress(onLong, onClick);
  const c = item.chapter;
  return (
    <div
      className={`row${selected ? " selected" : ""}${c.read ? " dim" : ""}`}
      {...press}
    >
      {!inside && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            onCover();
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <Cover src={coverRef(item.manga)} className="thumb cover" />
        </div>
      )}
      <div className="body">
        {!inside && <div className="primary-text">{displayTitle(item.manga)}</div>}
        <div className="secondary-text">
          {c.bookmark && (
            <Icon
              name="bookmark"
              filled
              style={{
                fontSize: 14,
                color: "var(--primary)",
                verticalAlign: -2,
                marginRight: 2,
              }}
            />
          )}
          {c.name}
          {inside && c.scanlator && ` · ${c.scanlator}`}
          {!c.read && c.lastPageRead > 0 && ` · ${placeText(c)}`}
        </div>
      </div>
      <DownloadButton chapter={c} />
    </div>
  );
}

interface EpisodeUpdate {
  episode: Episode;
  anime: Anime;
}

/** New episodes of the shows in the anime library, newest first, by day (as Aniyomi's updates). */
function AnimeUpdates({ tabs }: { tabs: React.ReactNode }) {
  const nav = useNavigate();
  const [checking, setChecking] = useState("");
  const { updatesBySeries } = useSettings();
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const items = useLiveQuery(async () => {
    const favs = new Map(
      (await libraryAnime()).map((a) => [
        a.id,
        a,
      ]),
    );
    const recent = await db.episodes
      .orderBy("dateFetch")
      .reverse()
      .limit(3000)
      .toArray();
    const out: EpisodeUpdate[] = [];
    for (const e of recent) {
      const a = favs.get(e.animeId);
      // episodes found after the show was added, not the ones it came with
      if (!a || e.dateFetch <= a.dateAdded) continue;
      out.push({ episode: e, anime: a });
      if (out.length >= 500) break;
    }
    return out;
  }, []);
  const check = async () => {
    setChecking("0");
    const r = await updateAnimeLibrary((d, t) => setChecking(`${d}/${t}`));
    setChecking("");
    toast(
      r.found
        ? `${r.found} new episode${r.found === 1 ? "" : "s"}`
        : "No new episodes",
      undefined,
      r.failed.length ? 7000 : undefined,
    );
  };
  const groups: { day: number; items: EpisodeUpdate[] }[] = [];
  for (const it of items ?? []) {
    const day = dayKey(it.episode.dateFetch);
    if (groups.at(-1)?.day !== day) groups.push({ day, items: [] });
    groups.at(-1)!.items.push(it);
  }
  const row = ({ episode: e, anime: a }: EpisodeUpdate, inside?: boolean) => (
    <div
      key={e.id}
      className={`row${e.seen ? " dim" : ""}`}
      onClick={() => nav(watchPath(e.id))}
    >
      {!inside && (
        <div
          onClick={(ev) => {
            ev.stopPropagation();
            nav(animePath(a.id));
          }}
        >
          <Cover src={a.thumbnailUrl} className="thumb cover" />
        </div>
      )}
      <div className="body">
        {!inside && <div className="primary-text">{a.title}</div>}
        <div className="secondary-text">
          {episodeLabel(e)}
          {!e.seen &&
            e.lastSecondSeen > 0 &&
            ` · Stopped at ${formatSeconds(e.lastSecondSeen)}`}
        </div>
      </div>
      <Icon name="play_arrow" />
    </div>
  );
  return (
    <div>
      <TopBar
        title="Updates"
        subtitle={
          checking ? `Checking for new episodes ${checking}` : undefined
        }
        actions={
          <>
            <GroupButton one="One row per episode" />
            <IconButton
              icon="calendar_month"
              label="Release calendar"
              onClick={() => nav("/updates/calendar?kind=anime")}
            />
            <IconButton
              icon="refresh"
              label="Check for new episodes"
              disabled={!!checking}
              onClick={check}
            />
          </>
        }
      />
      {tabs}
      {!items ? (
        <Spinner />
      ) : items.length === 0 ? (
        <Empty message="No new episodes yet">
          <button className="btn tonal" onClick={check} disabled={!!checking}>
            <Icon name="refresh" /> Check for new episodes
          </button>
        </Empty>
      ) : (
        <div className="list narrow">
          {groups.map((g) => (
            <div key={g.day}>
              <div className="list-header muted">
                {formatDate(g.items[0].episode.dateFetch)}
              </div>
              {(updatesBySeries ? bySeries(g.items, (i) => i.anime.id) : [g.items]).map((list) => {
                const a = list[0].anime;
                const key = `${g.day}|${a.id}`;
                if (!updatesBySeries || list.length === 1) return list.map((i) => row(i));
                const unseen = list.filter((i) => !i.episode.seen);
                return (
                  <SeriesRow
                    key={key}
                    cover={a.thumbnailUrl}
                    title={a.title}
                    count={`${list.length} episodes`}
                    left={unseen.length}
                    all={list.length}
                    leftWord="unseen"
                    open={opened.has(key)}
                    onToggle={() => setOpened(flip(key))}
                    onCover={() => nav(animePath(a.id))}
                    playLabel="Watch the first of them"
                    onPlay={() =>
                      nav(watchPath([...unseen].sort((x, y) => x.episode.episodeNumber - y.episode.episodeNumber || y.episode.sourceOrder - x.episode.sourceOrder)[0].episode.id))
                    }
                  >
                    {list.map((i) => row(i, true))}
                  </SeriesRow>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
