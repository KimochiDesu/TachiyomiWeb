import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Cover, MangaCard, MangaGrid } from '../components/manga';
import { Empty, Icon, IconButton, SearchBar, Tabs, TopBar } from '../components/ui';
import { db, type Anime as AnimeEntry, type Episode } from '../db';
import { animePath, animeSourcePath, episodeLabel, formatSeconds, updateAnimeLibrary, watchPath } from '../lib/anime';
import { toast } from '../lib/store';
import { runnerStore } from '../sources/runner';
import { animeSourceName, animeSources } from '../sources/anime';
import { useSettings } from '../settings';

type Tab = 'library' | 'history' | 'sources';

/** The anime section: what you watch from Aniyomi extensions, kept apart from manga as in Aniyomi. */
export default function Anime() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'library';
  const setTab = (t: Tab) => setParams(t === 'library' ? {} : { tab: t }, { replace: true });
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const [updating, setUpdating] = useState('');
  const update = async () => {
    setUpdating('0');
    const r = await updateAnimeLibrary((d, t) => setUpdating(`${d}/${t}`));
    setUpdating('');
    toast(
      `${r.found ? `${r.found} new episode${r.found === 1 ? '' : 's'}` : 'No new episodes'}${r.failed.length ? ` · couldn't check ${r.failed.length}: ${r.failed.slice(0, 3).join(', ')}` : ''}`,
      undefined,
      r.failed.length ? 7000 : undefined,
    );
  };

  return (
    <div>
      {searching ? (
        <TopBar>
          <SearchBar value={q} onChange={setQ} onSubmit={() => {}} placeholder="Search anime…" onClose={() => (setSearching(false), setQ(''))} />
        </TopBar>
      ) : (
        <TopBar
          title="Anime"
          subtitle={updating ? `Checking for new episodes ${updating}` : undefined}
          actions={
            tab !== 'sources' ? (
              <>
                <IconButton icon="search" label="Search" onClick={() => setSearching(true)} />
                {tab === 'library' && <IconButton icon="refresh" label="Check for new episodes" disabled={!!updating} onClick={update} />}
              </>
            ) : undefined
          }
        />
      )}
      <Tabs
        fill
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'library', label: 'Library' },
          { value: 'history', label: 'History' },
          { value: 'sources', label: 'Sources' },
        ]}
      />
      {tab === 'library' ? <AnimeLibrary q={q} /> : tab === 'history' ? <AnimeHistory q={q} /> : <AnimeSources />}
    </div>
  );
}

function AnimeLibrary({ q }: { q: string }) {
  const nav = useNavigate();
  const st = useSettings();
  const data = useLiveQuery(async () => {
    const list = await db.anime.where('favorite').equals(1).toArray();
    const eps = await db.episodes.where('animeId').anyOf(list.map((a) => a.id)).toArray();
    const unseen = new Map<string, number>();
    for (const e of eps) if (!e.seen) unseen.set(e.animeId, (unseen.get(e.animeId) ?? 0) + 1);
    return { list, unseen };
  }, []);
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (data?.list ?? []).filter((a) => !ql || a.title.toLowerCase().includes(ql)).sort((a, b) => a.title.localeCompare(b.title));
  }, [data, q]);
  if (!data) return null;
  if (!data.list.length) {
    return (
      <Empty message="Your anime library is empty. Find something to watch under Sources." face="(￣ー￣)">
        <Link to="/anime?tab=sources" className="btn tonal">
          <Icon name="explore" /> Sources
        </Link>
      </Empty>
    );
  }
  const mode = st.displayMode;
  return (
    <MangaGrid mode={mode} columns={st.columns}>
      {items.map((a) => {
        const n = data.unseen.get(a.id) ?? 0;
        return (
          <MangaCard
            key={a.id}
            title={a.title}
            cover={a.thumbnailUrl}
            mode={mode}
            badges={n ? [{ kind: 'unread', text: String(n) }] : []}
            onClick={() => nav(animePath(a.id))}
          />
        );
      })}
    </MangaGrid>
  );
}

function AnimeHistory({ q }: { q: string }) {
  const nav = useNavigate();
  const rows = useLiveQuery(async () => {
    const hist = await db.animeHistory.orderBy('lastWatched').reverse().limit(300).toArray();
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
              {e.lastSecondSeen > 0 && ` · ${formatSeconds(e.lastSecondSeen)}`} · {new Date(at).toLocaleDateString()}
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
  if (runner.available === false) return <Empty message={`Anime needs the server's extension runner${runner.error ? `: ${runner.error}` : '.'}`} />;
  if (!list.length) {
    return (
      <Empty message="No anime sources yet. Add an Aniyomi extension repo under Browse → Extensions → Extension repos, then install anime extensions from the Extensions list.">
        <Link to="/browse/tab/extensions" className="btn tonal">
          <Icon name="extension" /> Extensions
        </Link>
      </Empty>
    );
  }
  return (
    <div className="list container" style={{ maxWidth: 820 }}>
      {list.map((s) => (
        <div key={s.id} className="row" onClick={() => nav(animeSourcePath(s.id))}>
          <div className="source-icon" style={{ background: '#7E57C2' }}>
            {s.name.slice(0, 2)}
          </div>
          <div className="body">
            <div className="primary-text">{animeSourceName(s.id)}</div>
            <div className="secondary-text">
              {s.lang === 'all' ? 'Multi' : s.lang.toUpperCase()}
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
        </div>
      ))}
    </div>
  );
}
