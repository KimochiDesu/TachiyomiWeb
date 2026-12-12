import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Cover } from "../components/manga";
import { SourceIcon } from "../components/SourceResults";
import { Dialog, Empty, IconButton, Spinner, TopBar } from "../components/ui";
import { db } from "../db";
import { animePath, migrateAnime, upsertAnime } from "../lib/anime";
import { errorMessage, toast } from "../lib/store";
import { animeSources, type AnimeSource, type SAnime } from "../sources/anime";

type Row = { source: AnimeSource; state: "loading" | "done" | "error"; items: SAnime[]; error?: string };

/**
 * Searches every installed anime source at once (as Browse's global search does for manga). With ?migrate=<id>,
 * picking a result moves that show there, keeping its watched episodes and categories.
 */
export default function AnimeSearch() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const migrateId = params.get("migrate");
  const old = useLiveQuery(async () => (migrateId ? db.anime.get(migrateId) : undefined), [migrateId]);
  const [text, setText] = useState(q);
  const [rows, setRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState<{ source: AnimeSource; item: SAnime } | null>(null);
  const [moving, setMoving] = useState(false);

  useEffect(() => setText(q), [q]);
  // a migration starts with the show's title
  useEffect(() => {
    if (old && !q) setParams({ q: old.title, migrate: old.id }, { replace: true });
  }, [old, q, setParams]);

  useEffect(() => {
    if (!q.trim()) return setRows([]);
    let stop = false;
    const list = animeSources().filter((s) => !migrateId || s.id !== old?.sourceId);
    setRows(list.map((source) => ({ source, state: "loading", items: [] })));
    const queue = [...list];
    const set = (id: string, patch: Partial<Row>) => !stop && setRows((rs) => rs.map((r) => (r.source.id === id ? { ...r, ...patch } : r)));
    const worker = async () => {
      for (let s = queue.shift(); s && !stop; s = queue.shift()) {
        try {
          const r = await s.search(1, q.trim(), {});
          set(s.id, { state: "done", items: r.animes });
        } catch (e) {
          set(s.id, { state: "error", error: errorMessage(e) });
        }
      }
    };
    Promise.all([worker(), worker(), worker(), worker()]);
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, migrateId, old?.sourceId]);

  const submit = () => text.trim() && setParams(migrateId ? { q: text.trim(), migrate: migrateId } : { q: text.trim() }, { replace: true });

  const open = async (source: AnimeSource, item: SAnime) => {
    if (migrateId) return setPicked({ source, item });
    try {
      const a = await upsertAnime(source.id, item);
      nav(animePath(a.id));
    } catch (e) {
      toast(errorMessage(e));
    }
  };

  // sources with results first, then those still searching, then the empty and failed ones
  const rank = (r: Row) => (r.items.length ? 0 : r.state === "loading" ? 1 : r.state === "done" ? 2 : 3);
  const shown = [...rows].sort((a, b) => rank(a) - rank(b));

  return (
    <div className="no-nav-page">
      <TopBar back>
        <input
          className="search-field"
          value={text}
          autoFocus={!q}
          placeholder={migrateId ? `Migrate${old ? ` ${old.title}` : ""}: search…` : "Search all anime sources…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        <IconButton icon="search" label="Search" onClick={submit} />
      </TopBar>
      {!q.trim() ? (
        <Empty message="Search every anime source you have installed at once." face="(・ω・)" />
      ) : !rows.length ? (
        <Empty message="No anime sources installed yet. Add them under Anime → Extensions." />
      ) : (
        shown.map((r) => (
          <div key={r.source.id} className="global-row">
            <div className="list-header" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SourceIcon source={{ extensionId: `runner:${r.source.info.pkg}`, name: r.source.name }} />
              {r.source.name}
              {r.state === "loading" && <Spinner small />}
              {r.state === "error" && <span className="error-text small-text">{r.error}</span>}
              {r.state === "done" && !r.items.length && <span className="muted small-text">No results</span>}
            </div>
            {r.items.length > 0 && (
              <div className="continue-items">
                {r.items.slice(0, 20).map((it) => (
                  <button key={it.url} className="continue-item" onClick={() => open(r.source, it)} title={it.title}>
                    <Cover src={it.thumbnailUrl} className="cover" />
                    <div className="continue-title">{it.title}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))
      )}
      {picked && old && (
        <Dialog
          title="Move this anime?"
          onClose={() => !moving && setPicked(null)}
          actions={
            <>
              <button className="btn text" disabled={moving} onClick={() => setPicked(null)}>
                Cancel
              </button>
              <button
                className="btn text"
                disabled={moving}
                onClick={async () => {
                  setMoving(true);
                  try {
                    const a = await migrateAnime(old, picked.source.id, picked.item);
                    toast(`Moved to ${picked.source.name}`);
                    nav(animePath(a.id), { replace: true });
                  } catch (e) {
                    toast(errorMessage(e));
                    setMoving(false);
                  }
                }}
              >
                {moving ? "Moving…" : "Move"}
              </button>
            </>
          }
        >
          <p>
            “{old.title}” moves to {picked.source.name} as “{picked.item.title}”. Watched episodes (matched by number) and categories
            come along; the old entry leaves your library.
          </p>
        </Dialog>
      )}
    </div>
  );
}
