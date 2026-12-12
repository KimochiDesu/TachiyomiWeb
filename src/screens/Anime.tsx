import { useLiveQuery } from "dexie-react-hooks";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Cover, MangaCard, MangaGrid } from "../components/manga";
import { useProgressive } from "../lib/useProgressive";
import {
  CheckRow,
  Dialog,
  Empty,
  Icon,
  IconButton,
  RadioRow,
  SearchBar,
  Tabs,
  TopBar,
} from "../components/ui";
import { db, type Anime as AnimeEntry, type Episode } from "../db";
import {
  animePath,
  animeSourcePath,
  episodeLabel,
  formatSeconds,
  sortEpisodes,
  updateAnimeLibrary,
  watchPath,
} from "../lib/anime";
import { createStore, toast } from "../lib/store";
import type { DisplayMode } from "../settings";
import { runnerStore, type RunnerExtension } from "../sources/runner";
import { animeSourceName, animeSources } from "../sources/anime";
import { useSettings } from "../settings";
import { SourceIcon } from "../components/SourceResults";
import {
  ExtensionsTab,
  LanguagesDialog,
  RunnerExtensionSettings,
} from "./Browse";

type Tab = "library" | "history" | "sources" | "extensions";

/** How the anime library is filtered, sorted and shown (this browser), as the manga library's sheet. */
type AnimeSort = "title" | "unwatched" | "lastWatched" | "dateAdded" | "latest";
interface AnimeLibPrefs {
  sort: AnimeSort;
  desc: boolean;
  unwatched: boolean;
  started: boolean;
  completed: boolean;
  mode: DisplayMode | null;
  continueRow: boolean;
}
const LIB_DEFAULTS: AnimeLibPrefs = {
  sort: "title",
  desc: false,
  unwatched: false,
  started: false,
  completed: false,
  mode: null,
  continueRow: true,
};
const animeLibStore = createStore<AnimeLibPrefs>({
  ...LIB_DEFAULTS,
  ...(() => {
    try {
      return JSON.parse(localStorage.getItem("animeLibrary") ?? "{}");
    } catch {
      return {};
    }
  })(),
});
animeLibStore.subscribe(() =>
  localStorage.setItem("animeLibrary", JSON.stringify(animeLibStore.get())),
);
const setLib = (p: Partial<AnimeLibPrefs>) =>
  animeLibStore.set((s) => ({ ...s, ...p }));

const SORTS: { value: AnimeSort; label: string }[] = [
  { value: "title", label: "Alphabetically" },
  { value: "unwatched", label: "Unwatched episodes" },
  { value: "lastWatched", label: "Last watched" },
  { value: "latest", label: "Latest episode" },
  { value: "dateAdded", label: "Date added" },
];

function AnimeLibraryDialog({ onClose }: { onClose: () => void }) {
  const p = animeLibStore.use();
  const [tab, setTab] = useState("filter");
  return (
    <Dialog title="Anime library" flush onClose={onClose}>
      <Tabs
        fill
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "filter", label: "Filter" },
          { value: "sort", label: "Sort" },
          { value: "display", label: "Display" },
        ]}
      />
      {tab === "filter" ? (
        <div className="list">
          <CheckRow label="Unwatched" checked={p.unwatched} onChange={(v) => setLib({ unwatched: v })} />
          <CheckRow label="Started" sub="Watched some of it" checked={p.started} onChange={(v) => setLib({ started: v })} />
          <CheckRow label="Completed" sub="The show has ended" checked={p.completed} onChange={(v) => setLib({ completed: v })} />
        </div>
      ) : tab === "sort" ? (
        <div className="list">
          {SORTS.map((s) => (
            <div key={s.value} className="row" onClick={() => setLib(p.sort === s.value ? { desc: !p.desc } : { sort: s.value, desc: s.value !== "title" })}>
              <Icon name={p.sort === s.value ? (p.desc ? "arrow_downward" : "arrow_upward") : "blank"} style={{ visibility: p.sort === s.value ? "visible" : "hidden" }} />
              <div className="body">{s.label}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="list">
          {(
            [
              [null, "Same as the manga library"],
              ["compact", "Compact grid"],
              ["comfortable", "Comfortable grid"],
              ["cover", "Cover-only grid"],
              ["list", "List"],
            ] as [DisplayMode | null, string][]
          ).map(([m, label]) => (
            <RadioRow key={label} label={label} checked={p.mode === m} onClick={() => setLib({ mode: m })} />
          ))}
          <CheckRow label="Show Continue watching" checked={p.continueRow} onChange={(v) => setLib({ continueRow: v })} />
        </div>
      )}
    </Dialog>
  );
}

/** Shows you're in the middle of: the next episode to watch, newest first. */
function ContinueWatching() {
  const nav = useNavigate();
  const rows = useLiveQuery(async () => {
    const hist = await db.animeHistory.orderBy("lastWatched").reverse().limit(200).toArray();
    const seen = new Set<string>();
    const out: { a: AnimeEntry; e: Episode }[] = [];
    for (const h of hist) {
      if (seen.has(h.animeId)) continue;
      seen.add(h.animeId);
      const a = await db.anime.get(h.animeId);
      if (!a) continue;
      const eps = sortEpisodes(await db.episodes.where("animeId").equals(a.id).toArray(), "asc");
      const last = eps.find((x) => x.id === h.episodeId);
      // the same episode when it isn't finished, otherwise the next one not watched yet
      const e = last && !last.seen ? last : eps.find((x) => !x.seen && (!last || x.sourceOrder < last.sourceOrder));
      if (e) out.push({ a, e });
      if (out.length >= 12) break;
    }
    return out;
  }, []);
  if (!rows?.length) return null;
  return (
    <div className="continue-row">
      <div className="list-header">Continue watching</div>
      <div className="continue-items">
        {rows.map(({ a, e }) => (
          <button key={a.id} className="continue-item" onClick={() => nav(watchPath(e.id))} title={`${a.title} · ${episodeLabel(e)}`}>
            <Cover src={a.thumbnailUrl} className="cover" />
            <div className="continue-title">{a.title}</div>
            <div className="secondary-text small-text">
              {episodeLabel(e)}
              {e.lastSecondSeen > 0 ? ` · ${formatSeconds(e.lastSecondSeen)}` : ""}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The anime section: what you watch from Aniyomi extensions, kept apart from manga as in Aniyomi. */
export default function Anime() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "library";
  const setTab = (t: Tab) =>
    setParams(t === "library" ? {} : { tab: t }, { replace: true });
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [langDialog, setLangDialog] = useState(false);
  const [libDialog, setLibDialog] = useState(false);
  const [updating, setUpdating] = useState("");
  const update = async () => {
    setUpdating("0");
    const r = await updateAnimeLibrary((d, t) => setUpdating(`${d}/${t}`));
    setUpdating("");
    toast(
      `${r.found ? `${r.found} new episode${r.found === 1 ? "" : "s"}` : "No new episodes"}${r.failed.length ? ` · couldn't check ${r.failed.length}: ${r.failed.slice(0, 3).join(", ")}` : ""}`,
      undefined,
      r.failed.length ? 7000 : undefined,
    );
  };

  return (
    <div>
      {searching ? (
        <TopBar>
          <SearchBar
            value={q}
            onChange={setQ}
            onSubmit={() => {}}
            placeholder={
              tab === "extensions" ? "Search extensions…" : "Search anime…"
            }
            onClose={() => (setSearching(false), setQ(""))}
          />
        </TopBar>
      ) : (
        <TopBar
          title="Anime"
          subtitle={
            updating ? `Checking for new episodes ${updating}` : undefined
          }
          actions={
            tab === "sources" ? (
              <IconButton
                icon="travel_explore"
                label="Search all anime sources"
                onClick={() => nav("/anime/search")}
              />
            ) : (
              <>
                <IconButton
                  icon="search"
                  label="Search"
                  onClick={() => setSearching(true)}
                />
                {tab === "library" && (
                  <IconButton
                    icon="refresh"
                    label="Check for new episodes"
                    disabled={!!updating}
                    onClick={update}
                  />
                )}
                {tab === "library" && (
                  <IconButton
                    icon="filter_list"
                    label="Filter, sort and display"
                    onClick={() => setLibDialog(true)}
                  />
                )}
                {tab === "library" && (
                  <IconButton
                    icon="label"
                    label="Edit anime categories"
                    onClick={() => nav("/anime/categories")}
                  />
                )}
                {tab === "extensions" && (
                  <IconButton
                    icon="translate"
                    label="Languages"
                    onClick={() => setLangDialog(true)}
                  />
                )}
              </>
            )
          }
        />
      )}
      <Tabs
        fill
        value={tab}
        onChange={(t) => (setTab(t), setSearching(false), setQ(""))}
        tabs={[
          { value: "library", label: "Library" },
          { value: "history", label: "History" },
          { value: "sources", label: "Sources" },
          { value: "extensions", label: "Extensions" },
        ]}
      />
      {tab === "library" ? (
        <AnimeLibrary q={q} />
      ) : tab === "history" ? (
        <AnimeHistory q={q} />
      ) : tab === "sources" ? (
        <AnimeSources />
      ) : (
        <div className="narrow">
          <ExtensionsTab kind="anime" query={q} />
        </div>
      )}
      {langDialog && <LanguagesDialog onClose={() => setLangDialog(false)} />}
      {libDialog && <AnimeLibraryDialog onClose={() => setLibDialog(false)} />}
    </div>
  );
}

function AnimeLibrary({ q }: { q: string }) {
  const nav = useNavigate();
  const st = useSettings();
  const [params, setParams] = useSearchParams();
  const categories =
    useLiveQuery(() => db.animeCategories.orderBy("order").toArray(), []) ?? [];
  const data = useLiveQuery(async () => {
    const list = await db.anime.where("favorite").equals(1).toArray();
    const eps = await db.episodes
      .where("animeId")
      .anyOf(list.map((a) => a.id))
      .toArray();
    const unseen = new Map<string, number>();
    const started = new Set<string>();
    const latest = new Map<string, number>();
    for (const e of eps) {
      if (!e.seen) unseen.set(e.animeId, (unseen.get(e.animeId) ?? 0) + 1);
      if (e.seen || e.lastSecondSeen > 0) started.add(e.animeId);
      const t = e.dateUpload || e.dateFetch;
      if (t > (latest.get(e.animeId) ?? 0)) latest.set(e.animeId, t);
    }
    const watched = new Map<string, number>();
    for (const h of await db.animeHistory.toArray())
      if (h.lastWatched > (watched.get(h.animeId) ?? 0)) watched.set(h.animeId, h.lastWatched);
    return { list, unseen, started, latest, watched };
  }, []);
  // category tabs: Default (shows in none) when there are such shows, then each category that isn't hidden
  const known = new Set(categories.map((c) => c.id!));
  const inNone = (a: AnimeEntry) =>
    !(a.categories ?? []).some((c) => known.has(c));
  const tabs = [
    ...((data?.list ?? []).some(inNone)
      ? [{ value: "0", label: "Default" }]
      : []),
    ...categories
      .filter((c) => !c.hidden)
      .map((c) => ({ value: String(c.id), label: c.name })),
  ];
  const cat =
    tabs.find((t) => t.value === params.get("cat"))?.value ??
    tabs[0]?.value ??
    "0";
  const p = animeLibStore.use();
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const d = data!;
    const key = (a: AnimeEntry): number | string =>
      p.sort === "unwatched"
        ? d.unseen.get(a.id) ?? 0
        : p.sort === "lastWatched"
          ? d.watched.get(a.id) ?? 0
          : p.sort === "latest"
            ? d.latest.get(a.id) ?? 0
            : p.sort === "dateAdded"
              ? a.dateAdded
              : a.title.toLowerCase();
    return (data?.list ?? [])
      .filter(
        (a) =>
          tabs.length < 2 ||
          (cat === "0"
            ? inNone(a)
            : (a.categories ?? []).includes(Number(cat))),
      )
      .filter((a) => !ql || a.title.toLowerCase().includes(ql))
      .filter((a) => !p.unwatched || (d.unseen.get(a.id) ?? 0) > 0)
      .filter((a) => !p.started || d.started.has(a.id))
      .filter((a) => !p.completed || a.status === 2 || a.status === 4)
      .sort((a, b) => {
        const x = key(a);
        const y = key(b);
        const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
        return (p.desc ? -c : c) || a.title.localeCompare(b.title);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, q, cat, categories, p]);
  if (!data) return null;
  if (!data.list.length) {
    return (
      <Empty
        message="Your anime library is empty. Find something to watch under Sources."
        face="(￣ー￣)"
      >
        <Link to="/anime?tab=sources" className="btn tonal">
          <Icon name="explore" /> Sources
        </Link>
      </Empty>
    );
  }
  const mode = p.mode ?? st.displayMode;
  return (
    <>
      {p.continueRow && !q && <ContinueWatching />}
      {tabs.length > 1 && (
        <Tabs
          value={cat}
          onChange={(v) => setParams({ cat: v }, { replace: true })}
          tabs={tabs}
        />
      )}
      <AnimeGrid
        items={items}
        mode={mode}
        columns={st.columns}
        reset={`${cat}|${q}|${mode}|${p.sort}|${p.desc}`}
        render={(a) => {
          const n = data.unseen.get(a.id) ?? 0;
          return (
            <MangaCard
              key={a.id}
              title={a.title}
              cover={a.thumbnailUrl}
              mode={mode}
              badges={n ? [{ kind: "unread", text: String(n) }] : []}
              onClick={() => nav(animePath(a.id))}
            />
          );
        }}
      />
    </>
  );
}

function AnimeHistory({ q }: { q: string }) {
  const nav = useNavigate();
  const rows = useLiveQuery(async () => {
    const hist = await db.animeHistory
      .orderBy("lastWatched")
      .reverse()
      .limit(300)
      .toArray();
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
    <div className="list container" style={{ maxWidth: 820 }}>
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

function AnimeSources() {
  const nav = useNavigate();
  const runner = runnerStore.use();
  const list = animeSources();
  const [settings, setSettings] = useState<{
    extension: RunnerExtension;
    source: string;
  } | null>(null);
  const extensionOf = (id: string) =>
    runner.extensions.find((e) => e.sources.some((s) => s.id === id));
  if (runner.available === false)
    return (
      <Empty
        message={`Anime needs the server's extension runner${runner.error ? `: ${runner.error}` : "."}`}
      />
    );
  if (!list.length) {
    return (
      <Empty message="No anime sources yet. Add an Aniyomi extension repo under Extensions → Anime extension repos, then install anime extensions from the Extensions list.">
        <Link to="/anime?tab=extensions" className="btn tonal">
          <Icon name="extension" /> Extensions
        </Link>
      </Empty>
    );
  }
  return (
    <div className="list container" style={{ maxWidth: 820 }}>
      {list.map((s) => (
        <div
          key={s.id}
          className="row"
          onClick={() => nav(animeSourcePath(s.id))}
        >
          {/* the extension's icon from its repo, as for manga sources */}
          <SourceIcon
            source={{ extensionId: `runner:${s.info.pkg}`, name: s.name }}
          />
          <div className="body">
            <div className="primary-text">{animeSourceName(s.id)}</div>
            <div className="secondary-text">
              {s.lang === "all" ? "Multi" : s.lang.toUpperCase()}
              {s.nsfw && <span className="error-text"> · 18+</span>}
            </div>
          </div>
          {s.supportsLatest && (
            <button
              className="btn small text"
              onClick={(ev) => {
                ev.stopPropagation();
                nav(`${animeSourcePath(s.id)}?mode=latest`);
              }}
            >
              Latest
            </button>
          )}
          {s.info.configurable && (
            <IconButton
              icon="settings"
              label="Source settings"
              onClick={(ev) => {
                ev.stopPropagation();
                const extension = extensionOf(s.id);
                if (extension) setSettings({ extension, source: s.id });
              }}
            />
          )}
        </div>
      ))}
      {settings && (
        <RunnerExtensionSettings
          extension={settings.extension}
          source={settings.source}
          onClose={() => setSettings(null)}
        />
      )}
    </div>
  );
}

/** The library grid, drawn a screenful at a time as it scrolls (see useProgressive). */
function AnimeGrid({
  items,
  mode,
  columns,
  reset,
  render,
}: {
  items: AnimeEntry[];
  mode: DisplayMode;
  columns?: number;
  reset: string;
  render: (a: AnimeEntry) => ReactNode;
}) {
  const { shown, sentinel } = useProgressive(items.length, reset);
  return (
    <>
      <MangaGrid mode={mode} columns={columns}>
        {items.slice(0, shown).map(render)}
      </MangaGrid>
      <div ref={sentinel} />
    </>
  );
}
