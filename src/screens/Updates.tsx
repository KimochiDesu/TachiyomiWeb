import { isNovel, placeText } from "../lib/novels";
import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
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
  const { lastLibraryUpdate, downloadedOnly, groupUpdates } = useSettings();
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

  const toggle = useToggle((items ?? []).map((i) => i.chapter.id), setSelected);
  const sel = () => (items ?? []).filter((i) => selected.has(i.chapter.id));

  const groups: { day: number; items: UpdateItem[] }[] = [];
  /** a day's chapters by series, in the order of their newest */
  const bySeries = (list: UpdateItem[]) => {
    const out = new Map<string, UpdateItem[]>();
    for (const it of list) out.set(it.manga.id, [...(out.get(it.manga.id) ?? []), it]);
    return [...out.values()];
  };
  const row = (it: UpdateItem) => (
    <UpdateRow
      key={it.chapter.id}
      item={it}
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
            lastLibraryUpdate
              ? `Library last updated: ${formatDate(lastLibraryUpdate)} ${new Date(lastLibraryUpdate).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : undefined
          }
          actions={
            <>
              <IconButton
                icon="stacks"
                label={groupUpdates ? "One row per chapter" : "One row per series"}
                active={groupUpdates}
                onClick={() => setSettings({ groupUpdates: !groupUpdates })}
              />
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
              {(groupUpdates ? bySeries(g.items) : [g.items]).map((list) => {
                const key = `${g.day}|${list[0].manga.id}`;
                if (!groupUpdates || list.length === 1) return list.map(row);
                const open = opened.has(key);
                const unread = list.filter((i) => !i.chapter.read);
                return (
                  <div key={key} className={open ? "update-series open" : "update-series"}>
                    <div
                      className={`row${unread.length ? "" : " dim"}`}
                      role="button"
                      aria-expanded={open}
                      onClick={() =>
                        setOpened((s) => {
                          const n = new Set(s);
                          if (!n.delete(key)) n.add(key);
                          return n;
                        })
                      }
                    >
                      <Cover src={coverRef(list[0].manga)} className="thumb cover" />
                      <div className="body">
                        <div className="primary-text">{displayTitle(list[0].manga)}</div>
                        <div className="secondary-text">
                          {list.length} chapters
                          {unread.length < list.length && ` · ${unread.length} unread`}
                        </div>
                      </div>
                      {unread.length > 0 && (
                        <IconButton
                          icon="play_arrow"
                          label="Read the first of them"
                          onClick={(e) => {
                            e.stopPropagation();
                            nav(readerPath([...unread].sort((a, b) => a.chapter.chapterNumber - b.chapter.chapterNumber || b.chapter.sourceOrder - a.chapter.sourceOrder)[0].chapter.id));
                          }}
                        />
                      )}
                      <Icon name={open ? "expand_less" : "expand_more"} />
                    </div>
                    {open && list.map(row)}
                  </div>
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

function UpdateRow({
  item,
  selected,
  onClick,
  onLong,
  onCover,
}: {
  item: UpdateItem;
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
  return (
    <div>
      <TopBar
        title="Updates"
        subtitle={
          checking ? `Checking for new episodes ${checking}` : undefined
        }
        actions={
          <>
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
              {g.items.map(({ episode: e, anime: a }) => (
                <div
                  key={e.id}
                  className={`row${e.seen ? " dim" : ""}`}
                  onClick={() => nav(watchPath(e.id))}
                >
                  <div
                    onClick={(ev) => {
                      ev.stopPropagation();
                      nav(animePath(a.id));
                    }}
                  >
                    <Cover src={a.thumbnailUrl} className="thumb cover" />
                  </div>
                  <div className="body">
                    <div className="primary-text">{a.title}</div>
                    <div className="secondary-text">
                      {episodeLabel(e)}
                      {!e.seen &&
                        e.lastSecondSeen > 0 &&
                        ` · Stopped at ${formatSeconds(e.lastSecondSeen)}`}
                    </div>
                  </div>
                  <Icon name="play_arrow" />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
