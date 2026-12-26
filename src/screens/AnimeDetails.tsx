import { useMarks } from "../lib/fillers";
import { MarathonDialog } from "../components/MarathonDialog";
import { toggleUpNext } from "../lib/upNext";
import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  CategoryPickerDialog,
  Cover,
  MangaCard,
  MangaGrid,
} from "../components/manga";
import {
  Empty,
  Icon,
  IconButton,
  OverflowMenu,
  Spinner,
  TopBar,
  useLongPress,
} from "../components/ui";
import { animeId, db, STATUS_LABEL, type Anime, type Episode } from "../db";
import {
  animePath,
  animeSourcePath,
  episodeLabel,
  formatSeconds,
  markEpisodes,
  nextEpisode,
  refreshAnime,
  setAnimeFavorite,
  sortEpisodes,
  upsertAnime,
  watchPath,
} from "../lib/anime";
import { formatDate } from "../lib/format";
import { accountStore } from "../lib/account";
import { animeSeriesOf } from "../lib/social";
import { CommentsPanel, useComments, useCommentsOpen } from "../components/Comments";
import { ShareDialog } from "../components/ShareDialog";
import { useCoverColor } from "../lib/coverColor";
import { SeriesExtras } from "../components/SeriesExtras";
import { WatchingTimeLeft } from "../components/TimeLeft";
import { TrackingDialog } from "../components/Tracking";
import { errorMessage, toast } from "../lib/store";
import { useSettings } from "../settings";
import { animeSource, animeSourceName, type SAnime } from "../sources/anime";
import { canOpenOnPhone, openOnPhone } from "../lib/openOnPhone";

export default function AnimeDetails() {
  const { id: rawId = "" } = useParams();
  const id = decodeURIComponent(rawId);
  const nav = useNavigate();
  const location = useLocation();
  const st = useSettings();
  const anime = useLiveQuery(() => db.anime.get(id), [id]);
  const episodes =
    useLiveQuery(
      () => db.episodes.where("animeId").equals(id).toArray(),
      [id],
    ) ?? [];
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [seasons, setSeasons] = useState<SAnime[] | null>(null);
  const [webUrl, setWebUrl] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);
  const [picking, setPicking] = useState<"add" | "set" | null>(null);
  const [marathon, setMarathon] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [tracking, setTracking] = useState(false);
  const comments = useComments("anime", anime?.title);
  const [commentsOpen, setCommentsOpen] = useCommentsOpen();
  const accounts = accountStore.use();
  const hasCategories =
    (useLiveQuery(() => db.animeCategories.count(), []) ?? 0) > 0;
  const source = anime ? animeSource(anime.sourceId) : undefined;
  useCoverColor(anime?.thumbnailUrl);
  const markOf = useMarks(anime?.title);

  const refresh = async (a: Anime, quiet = false) => {
    setLoading(true);
    setError(undefined);
    try {
      const r = await refreshAnime(a);
      setSeasons(r.seasons.length ? r.seasons : null);
      setWebUrl(r.webUrl);
    } catch (e) {
      setError(errorMessage(e));
      if (!quiet) toast(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  // fetch details and episodes the first time (and the seasons of a season group every time: they aren't stored)
  const first = anime?.id;
  useEffect(() => {
    if (!anime || !source) return;
    if (!anime.initialized || anime.fetchType === "seasons" || !episodes.length)
      refresh(anime, true);
    else setWebUrl(source.getWebUrl(anime.url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, !!source]);

  const order = anime?.episodeOrder ?? "desc";
  const list = useMemo(() => sortEpisodes(episodes, order), [episodes, order]);
  const next = useMemo(() => nextEpisode(episodes), [episodes]);

  if (anime === undefined) return <Spinner />;
  if (anime === null || !anime)
    return (
      <div>
        <TopBar back title="Anime" />
        <Empty message="This entry isn't in this browser. Open it again from its source." />
      </div>
    );

  const selecting = selected.size > 0;
  const toggleSel = (eid: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(eid)) n.delete(eid);
      else n.add(eid);
      return n;
    });
  const resumeLabel = next
    ? next.lastSecondSeen > 0
      ? "Resume"
      : episodes.some((e) => e.seen)
        ? "Continue"
        : "Start"
    : null;
  const ids = [...selected];

  return (
    <div className="no-nav-page">
      {selecting ? (
        <TopBar
          title={`${selected.size} selected`}
          actions={
            <>
              <IconButton
                icon="select_all"
                label="Select all"
                onClick={() => setSelected(new Set(list.map((e) => e.id)))}
              />
              <IconButton
                icon="close"
                label="Done"
                onClick={() => setSelected(new Set())}
              />
            </>
          }
        />
      ) : (
        <TopBar
          back
          // opened from a link or a reload, Back goes to the anime's source
          onBack={() =>
            location.key !== "default"
              ? nav(-1)
              : nav(animeSourcePath(anime.sourceId), { replace: true })
          }
          actions={
            <>
              <IconButton
                icon="refresh"
                label="Refresh"
                onClick={() => refresh(anime)}
              />
              <OverflowMenu
                items={[
                  {
                    label: order === "desc" ? "Oldest first" : "Newest first",
                    icon: "swap_vert",
                    onClick: () =>
                      db.anime.update(anime.id, {
                        episodeOrder: order === "desc" ? "asc" : "desc",
                      }),
                  },
                  {
                    label: "When would I be done?",
                    icon: "flag",
                    hidden: anime.fetchType === "seasons" || !episodes.length,
                    onClick: () => setMarathon(true),
                  },
                  {
                    label: anime.queued ? "Take off Up next" : "Add to Up next",
                    icon: "low_priority",
                    hidden: !anime.favorite,
                    onClick: () => toggleUpNext("anime", anime.id, anime.queued),
                  },
                  {
                    label: "Open on your phone",
                    icon: "smartphone",
                    hidden: !canOpenOnPhone(),
                    onClick: () => openOnPhone(animeSeriesOf(anime)),
                  },
                  {
                    label: "Set categories",
                    icon: "label",
                    hidden: !anime.favorite,
                    onClick: () => setPicking("set"),
                  },
                  {
                    label: "Open in web browser",
                    icon: "public",
                    hidden: !webUrl,
                    onClick: () => window.open(webUrl, "_blank", "noopener"),
                  },
                ]}
              />
            </>
          }
        />
      )}

      <AnimeHeader anime={anime} />
      {marathon && <MarathonDialog episodes={episodes} onClose={() => setMarathon(false)} />}
      {sharing && (
        <ShareDialog
          items={[animeSeriesOf(anime)]}
          onClose={() => setSharing(false)}
        />
      )}
      {tracking && <TrackingDialog kind="anime" id={anime.id} title={anime.title} onClose={() => setTracking(false)} />}
      {commentsOpen && comments.available && (
        <CommentsPanel
          kind="anime"
          title={anime.title}
          series={{ ...animeSeriesOf(anime), title: anime.title, kind: "anime" }}
          onClose={() => setCommentsOpen(false)}
        />
      )}
      {picking && (
        <CategoryPickerDialog
          anime
          title={picking === "add" ? "Add to library" : "Set categories"}
          initial={anime.categories ?? []}
          onClose={() => setPicking(null)}
          onConfirm={async (ids) => {
            if (picking === "add") {
              await setAnimeFavorite(anime, true);
              toast("Added to library");
            }
            await db.anime.update(anime.id, { categories: ids });
          }}
        />
      )}

      <div
        className="container"
        style={{ display: "flex", gap: 4, padding: "0 8px" }}
      >
        <button
          className="action-btn"
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 4,
            padding: "8px 4px",
            borderRadius: 12,
            fontSize: 12,
            color: anime.favorite
              ? "var(--primary)"
              : "var(--on-surface-variant)",
          }}
          onClick={async () => {
            // with categories, adding asks which ones (as Tachiyomi does)
            if (!anime.favorite && hasCategories) return setPicking("add");
            await setAnimeFavorite(anime, !anime.favorite);
            if (!anime.favorite) return toast("Added to library");
            const { categories, dateAdded } = anime;
            toast("Removed from library", {
              label: "Undo",
              run: () => void db.anime.update(anime.id, { favorite: 1, categories, dateAdded }),
            });
          }}
        >
          <Icon name="favorite" filled={!!anime.favorite} />
          {anime.favorite ? "In library" : "Add to library"}
        </button>
        {webUrl && (
          <button
            className="action-btn"
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
              padding: "8px 4px",
              borderRadius: 12,
              fontSize: 12,
              color: "var(--on-surface-variant)",
            }}
            onClick={() => window.open(webUrl, "_blank", "noopener")}
          >
            <Icon name="public" />
            WebView
          </button>
        )}
        {!!anime.favorite && (
          <button
            className="action-btn"
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
              padding: "8px 4px",
              borderRadius: 12,
              fontSize: 12,
              color: "var(--on-surface-variant)",
            }}
            title="Move this show to another source"
            onClick={() => nav(`/anime/search?migrate=${encodeURIComponent(anime.id)}`)}
          >
            <Icon name="swap_horiz" />
            Migrate
          </button>
        )}
        {accounts.me && (
          <button
            className="action-btn"
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
              padding: "8px 4px",
              borderRadius: 12,
              fontSize: 12,
              color: "var(--on-surface-variant)",
            }}
            onClick={() => setTracking(true)}
          >
            <Icon name="sync" />
            Tracking
          </button>
        )}
        {accounts.me && (
          <button
            className="action-btn"
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
              padding: "8px 4px",
              borderRadius: 12,
              fontSize: 12,
              color: "var(--on-surface-variant)",
            }}
            onClick={() => setSharing(true)}
          >
            <Icon name="share" />
            Share
          </button>
        )}
        {comments.available && (
          <button
            className="action-btn"
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 4,
              padding: "8px 4px",
              borderRadius: 12,
              fontSize: 12,
              color: "var(--on-surface-variant)",
            }}
            onClick={() => setCommentsOpen(true)}
          >
            <Icon name="forum" />
            {comments.count ? `Comments (${comments.count})` : "Comments"}
          </button>
        )}
      </div>

      {anime.description && (
        <div className="container" style={{ padding: "4px 16px" }}>
          <p
            className="muted"
            style={{
              margin: 0,
              whiteSpace: "pre-line",
              cursor: "pointer",
              ...(expanded
                ? {}
                : {
                    display: "-webkit-box",
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }),
            }}
            onClick={() => setExpanded(!expanded)}
          >
            {anime.description}
          </p>
        </div>
      )}
      {anime.genres.length > 0 && (
        <div className="chip-row container">
          {anime.genres.map((g) => (
            <span key={g} className="chip" style={{ cursor: "default" }}>
              {g}
            </span>
          ))}
        </div>
      )}

      <div className="container">
        <SeriesExtras kind="anime" title={anime.title} />
      </div>

      {anime.fetchType === "seasons" ? (
        <>
          <div className="list-header container">Seasons</div>
          {loading && !seasons && <Spinner />}
          {error && !seasons && <Empty message={error} />}
          {seasons && (
            <MangaGrid
              mode={st.displayMode === "list" ? "comfortable" : st.displayMode}
              columns={st.columns}
            >
              {seasons.map((s) => (
                <MangaCard
                  key={s.url}
                  title={s.title}
                  cover={s.thumbnailUrl}
                  mode={
                    st.displayMode === "list" ? "comfortable" : st.displayMode
                  }
                  onClick={async () => {
                    await upsertAnime(anime.sourceId, s);
                    nav(animePath(animeId(anime.sourceId, s.url)));
                  }}
                />
              ))}
            </MangaGrid>
          )}
        </>
      ) : (
        <div className="container">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "8px 16px 0",
            }}
          >
            <div className="list-header" style={{ padding: 0, flex: 1 }}>
              {episodes.length} episode{episodes.length === 1 ? "" : "s"}
              <WatchingTimeLeft episodes={episodes} />
            </div>
            {loading && <Spinner small />}
          </div>
          {error && !episodes.length && (
            <Empty message={error}>
              <button className="btn tonal" onClick={() => refresh(anime)}>
                <Icon name="refresh" /> Retry
              </button>
            </Empty>
          )}
          {!loading && !error && !episodes.length && (
            <Empty message="No episodes found" />
          )}
          {list.map((e) => (
            <EpisodeRow
              key={e.id}
              episode={e}
              mark={markOf(e)}
              selected={selected.has(e.id)}
              onClick={() =>
                selecting ? toggleSel(e.id) : nav(watchPath(e.id))
              }
              onLong={() => toggleSel(e.id)}
            />
          ))}
        </div>
      )}

      {next && !selecting && resumeLabel && (
        <button
          className="fab extended"
          onClick={() => nav(watchPath(next.id))}
        >
          <Icon name="play_arrow" filled /> {resumeLabel}
        </button>
      )}
      {selecting && (
        <div className="selection-bar">
          <IconButton
            icon="done_all"
            label="Mark as watched"
            onClick={() => (
              markEpisodes(ids, { seen: true }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="remove_done"
            label="Mark as unwatched"
            onClick={() => (
              markEpisodes(ids, { seen: false }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="bookmark_add"
            label="Bookmark"
            onClick={() => (
              markEpisodes(ids, { bookmark: true }),
              setSelected(new Set())
            )}
          />
          <IconButton
            icon="bookmark_remove"
            label="Remove bookmark"
            onClick={() => (
              markEpisodes(ids, { bookmark: false }),
              setSelected(new Set())
            )}
          />
        </div>
      )}
    </div>
  );
}

function AnimeHeader({ anime }: { anime: Anime }) {
  const bg = anime.backgroundUrl || anime.thumbnailUrl;
  return (
    <div
      style={{
        position: "relative",
        overflow: "hidden",
        marginTop: -64,
        paddingTop: 64,
      }}
    >
      {bg && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundImage: `url("${bg}")`,
            backgroundSize: "cover",
            backgroundPosition: "center 30%",
            opacity: 0.25,
            filter: "blur(3px)",
            maskImage: "linear-gradient(black, transparent)",
          }}
        />
      )}
      <div
        className="container"
        style={{
          position: "relative",
          display: "flex",
          gap: 16,
          padding: "16px 16px 8px",
        }}
      >
        <div style={{ width: 110, flexShrink: 0 }}>
          <Cover src={anime.thumbnailUrl} alt={anime.title} />
        </div>
        <div
          style={{
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            justifyContent: "center",
          }}
        >
          <h1
            style={{
              margin: 0,
              fontSize: 20,
              fontWeight: 500,
              lineHeight: 1.3,
              userSelect: "text",
            }}
          >
            {anime.title}
          </h1>
          {(anime.author || anime.artist) && (
            <div
              className="muted"
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              <Icon name="movie" style={{ fontSize: 16 }} />
              {[...new Set([anime.author, anime.artist].filter(Boolean))].join(
                ", ",
              )}
            </div>
          )}
          <div
            className="muted"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
            }}
          >
            {STATUS_LABEL[anime.status]}
            <span>•</span>
            {animeSource(anime.sourceId) ? (
              <Link
                to={animeSourcePath(anime.sourceId)}
                className="source-link"
                title="Browse this source"
              >
                {animeSourceName(anime.sourceId)}
              </Link>
            ) : (
              animeSourceName(anime.sourceId)
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function EpisodeRow({
  episode: e,
  mark,
  selected,
  onClick,
  onLong,
}: {
  episode: Episode;
  /** Filler, Recap or '' */
  mark: string;
  selected: boolean;
  onClick: () => void;
  onLong: () => void;
}) {
  const press = useLongPress(onLong, onClick);
  const sub = [
    e.dateUpload ? formatDate(e.dateUpload) : "",
    !e.seen && e.lastSecondSeen > 0
      ? `Stopped at ${formatSeconds(e.lastSecondSeen)}`
      : "",
    e.scanlator ?? "",
  ].filter(Boolean);
  const progress =
    !e.seen && e.lastSecondSeen > 0 && e.totalSeconds > 0
      ? e.lastSecondSeen / e.totalSeconds
      : 0;
  return (
    <div
      className={`row${selected ? " selected" : ""}${e.seen ? " dim" : ""}`}
      {...press}
      style={{ position: "relative" }}
    >
      {e.previewUrl && (
        <img
          src={e.previewUrl}
          alt=""
          loading="lazy"
          className="episode-preview"
        />
      )}
      <div className="body">
        <div
          className="primary-text"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            color: e.bookmark ? "var(--primary)" : undefined,
          }}
        >
          {e.bookmark && (
            <Icon name="bookmark" filled style={{ fontSize: 16 }} />
          )}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
            {episodeLabel(e)}
          </span>
          {mark && <span className={`episode-mark ${mark.toLowerCase()}`}>{mark}</span>}
        </div>
        {sub.length > 0 && (
          <div className="secondary-text">{sub.join(" • ")}</div>
        )}
      </div>
      {progress > 0 && (
        <div
          className="episode-progress"
          style={{ width: `${Math.min(100, progress * 100)}%` }}
        />
      )}
    </div>
  );
}
