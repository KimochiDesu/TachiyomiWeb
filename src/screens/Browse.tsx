import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SourceCarousel, SourceIcon } from '../components/SourceResults';
import { CheckRow, Dialog, Empty, Icon, IconButton, Menu, RadioRow, SearchBar, Spinner, Switch, Tabs, TopBar, useLongPress } from '../components/ui';
import { fetchRepo, REPO_WORDS, repoExtension, reposOfKind, repoStore, WEB_IMPLEMENTATIONS, type ExtensionKind, type RepoExtension } from '../lib/repos';
import { db, type FeedItem, type SavedSearch } from '../db';
import { mangaPath, sourcePath, globalSearchPath } from '../lib/routes';
import { errorMessage, toast } from '../lib/store';
import { accountStore } from '../lib/account';
import {
  getRunnerPreferences,
  installRunnerExtension,
  reportRunnerExtensionOrigins,
  runnerStore,
  setRunnerPreference,
  uninstallRunnerExtension,
  type RunnerExtension,
  type RunnerPreference,
} from '../sources/runner';
import { getSettings, setSettings, useSettings } from '../settings';
import { EXTENSIONS, getEnabledSources, getSource, localSource, sourceName } from '../sources';
import { LANGUAGE_NAMES } from '../sources/languages';
import type { Source } from '../sources/types';
import { animeSourceName, animeSources } from '../sources/anime';
import { animeSourcePath } from '../lib/anime';
import {
  actOnExtensionRequest,
  extensionRequestStore,
  personById,
  personName,
  requestExtension,
  socialStore,
  useExtensionRequests,
  type ExtensionRequest,
} from '../lib/social';
import { HIDDEN, hiddenStore, libraryManga, nsfwStore, tagExtension } from '../lib/nsfw';

type BrowseTab = 'sources' | 'feed' | 'extensions' | 'migrate';

export default function Browse() {
  const params = useParams();
  const nav = useNavigate();
  const [search] = useSearchParams();
  // Manga | Anime | Novels, as on Updates and History: only manga have more than Sources and Extensions
  const kind = (['anime', 'novel'] as const).find((k) => k === search.get('kind')) ?? 'manga';
  const anime = kind === 'anime';
  const novel = kind === 'novel';
  const tab: BrowseTab = kind !== 'manga' ? (params.tab === 'extensions' ? 'extensions' : 'sources') : ((params.tab as BrowseTab) ?? 'sources');
  const go = (t: BrowseTab, k: ExtensionKind) => {
    setSearching(false);
    setQuery('');
    nav(`${t === 'sources' ? '/browse' : `/browse/tab/${t}`}${k === 'manga' ? '' : `?kind=${k}`}`, { replace: true });
  };
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [langDialog, setLangDialog] = useState(false);

  return (
    <div>
      {searching ? (
        <TopBar>
          <SearchBar
            value={query}
            onChange={setQuery}
            placeholder={tab === 'extensions' ? 'Search extensions…' : anime ? 'Search all anime sources…' : novel ? 'Search all novel sources…' : 'Global search…'}
            onClose={() => {
              setSearching(false);
              setQuery('');
            }}
            onSubmit={() =>
              tab !== 'extensions' && query.trim() && nav(anime ? `/anime/search?q=${encodeURIComponent(query.trim())}` : globalSearchPath(query.trim(), novel))
            }
          />
        </TopBar>
      ) : (
        <TopBar
          title="Browse"
          actions={
            <>
              {tab !== 'migrate' && tab !== 'feed' && (
                <IconButton
                  icon={tab === 'extensions' ? 'search' : 'travel_explore'}
                  label={tab === 'extensions' ? 'Search' : anime ? 'Search all anime sources' : novel ? 'Search all novel sources' : 'Global search'}
                  onClick={() => (anime && tab === 'sources' ? nav('/anime/search') : setSearching(true))}
                />
              )}
              {tab === 'sources' && !novel && <IconButton icon="trending_up" label="Charts" onClick={() => nav(`/browse/charts${anime ? '?kind=anime' : ''}`)} />}
              {tab === 'sources' && !novel && <IconButton icon="redeem" label="Blind date" onClick={() => nav(`/browse/blind${anime ? '?kind=anime' : ''}`)} />}
              {tab === 'sources' && !novel && <IconButton icon="mood" label="Find by mood" onClick={() => nav(`/browse/mood${anime ? '?kind=anime' : ''}`)} />}
              {(tab === 'sources' || tab === 'extensions') && <IconButton icon="translate" label="Languages" onClick={() => setLangDialog(true)} />}
            </>
          }
        />
      )}
      <Tabs<ExtensionKind>
        fill
        value={kind}
        onChange={(k) => go(tab === 'extensions' ? 'extensions' : 'sources', k)}
        tabs={[
          { value: 'manga', label: 'Manga' },
          { value: 'anime', label: 'Anime' },
          { value: 'novel', label: 'Novels' },
        ]}
      />
      <Tabs<BrowseTab>
        fill
        value={tab}
        onChange={(t) => go(t, kind)}
        tabs={
          kind !== 'manga'
            ? [
                { value: 'sources', label: 'Sources' },
                { value: 'extensions', label: 'Extensions' },
              ]
            : [
                { value: 'sources', label: 'Sources' },
                { value: 'feed', label: 'Feed' },
                { value: 'extensions', label: 'Extensions' },
                { value: 'migrate', label: 'Migrate' },
              ]
        }
      />
      <div className="narrow">
        {anime ? (
          tab === 'sources' ? <AnimeSources /> : <ExtensionsTab kind="anime" query={query} />
        ) : novel ? (
          tab === 'sources' ? <SourcesTab novels /> : <ExtensionsTab kind="novel" query={query} />
        ) : (
          <>
            {tab === 'sources' && <SourcesTab />}
            {tab === 'feed' && <FeedTab />}
            {tab === 'extensions' && <ExtensionsTab query={query} />}
            {tab === 'migrate' && <MigrateTab />}
          </>
        )}
      </div>
      {langDialog && <LanguagesDialog onClose={() => setLangDialog(false)} />}
    </div>
  );
}

/** The installed anime sources (from Aniyomi extensions run by the server's runner). */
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
        <Link to="/browse/tab/extensions?kind=anime" className="btn tonal">
          <Icon name="extension" /> Extensions
        </Link>
      </Empty>
    );
  }
  return (
    <div className="list">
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

function SourceRow({ source, pinned }: { source: Source; pinned: boolean }) {
  const nav = useNavigate();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const togglePin = () => {
    const p = getSettings().pinnedSources;
    setSettings({ pinnedSources: pinned ? p.filter((x) => x !== source.id) : [...p, source.id] });
  };
  const press = useLongPress(
    () => setMenu({ x: 80, y: 200 }),
    () => {
      setSettings({ lastUsedSource: source.id });
      nav(sourcePath(source.id));
    },
  );
  return (
    <div
      className="row"
      {...press}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <SourceIcon source={source} />
      <div className="body">
        <div className="primary-text">{source.name}</div>
        <div className="secondary-text">{LANGUAGE_NAMES[source.lang] ?? source.lang}</div>
      </div>
      {source.supportsLatest && (
        <button
          className="btn text small"
          onClick={(e) => {
            e.stopPropagation();
            setSettings({ lastUsedSource: source.id });
            nav(sourcePath(source.id, { mode: 'latest' }));
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          Latest
        </button>
      )}
      <IconButton
        icon="push_pin"
        label={pinned ? 'Unpin' : 'Pin'}
        filled={pinned}
        active={pinned}
        onClick={(e) => {
          e.stopPropagation();
          togglePin();
        }}
      />
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: pinned ? 'Unpin' : 'Pin', icon: 'push_pin', onClick: togglePin },
            { label: 'Popular', icon: 'local_fire_department', onClick: () => nav(sourcePath(source.id)) },
            { label: 'Latest', icon: 'schedule', onClick: () => nav(sourcePath(source.id, { mode: 'latest' })), hidden: !source.supportsLatest },
          ]}
        />
      )}
    </div>
  );
}

function SourcesTab({ novels = false }: { novels?: boolean }) {
  const st = useSettings();
  const runner = runnerStore.use();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sources = useMemo(() => getEnabledSources(novels), [novels, st.installedExtensions, st.enabledLanguages, st.showNsfwExtensions, runner.extensions]);
  const pinned = sources.filter((s) => st.pinnedSources.includes(s.id));
  const last = sources.find((s) => s.id === st.lastUsedSource);
  const byLang = new Map<string, Source[]>();
  for (const s of sources) {
    const lang = s.lang;
    byLang.set(lang, [...(byLang.get(lang) ?? []), s]);
  }
  const langs = [...byLang.keys()].sort((a, b) => (a === 'other' ? 1 : b === 'other' ? -1 : a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b)));
  if (novels && !sources.length)
    return (
      <Empty message="No novel sources yet. Add an LNReader plugin list under Extensions → Novel extension repos, then install sources from the Extensions list.">
        <Link to="/browse/tab/extensions?kind=novel" className="btn tonal">
          <Icon name="extension" /> Extensions
        </Link>
      </Empty>
    );
  if (!novels && sources.length === 1)
    return (
      <Empty message="No sources installed. Install an extension or enable more languages.">
        <SourceRow source={localSource} pinned={false} />
      </Empty>
    );
  return (
    <div className="list">
      {pinned.length > 0 && (
        <>
          <div className="list-header">Pinned</div>
          {pinned.map((s) => (
            <SourceRow key={`p${s.id}`} source={s} pinned />
          ))}
        </>
      )}
      {last && (
        <>
          <div className="list-header">Last used</div>
          <SourceRow source={last} pinned={st.pinnedSources.includes(last.id)} />
        </>
      )}
      {langs.map((l) => (
        <div key={l}>
          <div className="list-header">{LANGUAGE_NAMES[l] ?? l}</div>
          {byLang.get(l)!.map((s) => (
            <SourceRow key={s.id} source={s} pinned={st.pinnedSources.includes(s.id)} />
          ))}
        </div>
      ))}
    </div>
  );
}

function FeedTab() {
  const nav = useNavigate();
  const feed = useLiveQuery(() => db.feed.orderBy('order').toArray(), []);
  const saved = useLiveQuery(() => db.savedSearches.toArray(), []) ?? [];
  const [adding, setAdding] = useState(false);

  return (
    <div>
      <div className="row" style={{ cursor: 'default' }}>
        <div className="body muted small-text">Saved searches and latest updates from your sources, in one place.</div>
        <button className="btn tonal small" onClick={() => setAdding(true)}>
          <Icon name="add" /> Add
        </button>
      </div>
      {feed?.length === 0 && <Empty message="Your feed is empty. Add a source's latest updates or a saved search." />}
      {feed?.map((f) => <FeedRow key={f.id} item={f} saved={saved.find((s) => s.id === f.savedSearchId)} onPick={(id) => nav(mangaPath(id))} />)}
      {adding && <AddFeedDialog onClose={() => setAdding(false)} count={feed?.length ?? 0} />}
    </div>
  );
}

function FeedRow({ item, saved, onPick }: { item: FeedItem; saved?: { name: string; query: string; filters: any }; onPick: (id: string) => void }) {
  const nav = useNavigate();
  const source = getSource(item.sourceId);
  const load = useCallback(() => {
    if (!source) return Promise.reject(new Error('Source not installed'));
    if (saved) return source.search(1, saved.query, saved.filters ?? {});
    return source.supportsLatest ? source.getLatest(1) : source.getPopular(1);
  }, [source, saved]);
  return (
    <SourceCarousel
      title={sourceName(item.sourceId)}
      subtitle={saved ? saved.name : 'Latest'}
      load={load}
      sourceId={item.sourceId}
      onPick={(_, id) => onPick(id)}
      onMore={() => nav(sourcePath(item.sourceId, saved ? { saved: item.savedSearchId } : { mode: 'latest' }))}
      extra={
        <IconButton
          icon="delete"
          label="Remove from feed"
          onClick={(e) => {
            e.stopPropagation();
            db.feed.delete(item.id!);
          }}
        />
      }
    />
  );
}

function AddFeedDialog({ onClose, count }: { onClose: () => void; count: number }) {
  const sources = getEnabledSources().filter((s) => !s.isLocal);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const saved = useLiveQuery(async (): Promise<SavedSearch[]> => (sourceId ? db.savedSearches.where('sourceId').equals(sourceId).toArray() : []), [sourceId]) ?? [];
  const add = async (savedSearchId?: number) => {
    await db.feed.add({ sourceId: sourceId!, savedSearchId, order: count });
    toast('Added to feed');
    onClose();
  };
  return (
    <Dialog title={sourceId ? sourceName(sourceId) : 'Add to feed'} small flush onClose={onClose} actions={<button className="btn text" onClick={onClose}>Cancel</button>}>
      {!sourceId &&
        sources.map((s) => (
          <div className="row" key={s.id} onClick={() => setSourceId(s.id)}>
            <SourceIcon source={s} />
            <div className="body">{sourceName(s.id)}</div>
          </div>
        ))}
      {sourceId && (
        <>
          <RadioRow label="Latest" checked={false} onClick={() => add()} />
          {saved.map((s) => (
            <RadioRow key={s.id} label={s.name} checked={false} onClick={() => add(s.id)} />
          ))}
          {!saved.length && <p className="small-text" style={{ padding: '0 24px' }}>Save a search from the source's filter sheet to add it here.</p>}
        </>
      )}
    </Dialog>
  );
}

/** Installed and available extensions of one kind: manga, anime or novels. */
export function ExtensionsTab({ query, kind = 'manga' }: { query: string; kind?: ExtensionKind }) {
  const words = REPO_WORDS[kind];
  const st = useSettings();
  const nav = useNavigate();
  const repos = repoStore.use();
  const runner = runnerStore.use();
  // server extensions are shared by everyone: only admins add and remove them
  const canManage = accountStore.use().admin;
  // LNReader's plugins don't need the runner (server/novels.mjs)
  const canInstall = kind === 'novel' || runner.available;
  const isTagged = (e: { sources: { id: string }[] }) => e.sources.some((s) => nsfwStore.get().sources.includes(s.id));
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [runnerSettings, setRunnerSettings] = useState<RunnerExtension | null>(null);
  const [unavailable, setUnavailable] = useState<RepoExtension | null>(null);
  // people who aren't admins ask the admins for an extension; admins see what was asked for at the top
  const social = socialStore.use();
  const canRequest = !canManage && social.available;
  const requests = useExtensionRequests().filter((r) => r.kind === kind);
  const openRequests = requests.filter((r) => r.status === 'open');
  const myRequest = (pkg: string) => requests.find((r) => r.pkg === pkg && r.status === 'open' && r.mine);
  const [asking, setAsking] = useState<RepoExtension | null>(null);
  const [askNote, setAskNote] = useState('');
  const [installingRequest, setInstallingRequest] = useState<string | null>(null);
  const [limit, setLimit] = useState(150);
  const q = query.toLowerCase();
  const list = kind !== 'manga' ? [] : EXTENSIONS.filter((e) => !q || e.name.toLowerCase().includes(q));
  const installed = list.filter((e) => st.installedExtensions.includes(e.id));
  const available = list.filter((e) => !st.installedExtensions.includes(e.id));
  const toggle = (id: string, on: boolean) =>
    setSettings({ installedExtensions: on ? [...st.installedExtensions, id] : st.installedExtensions.filter((x) => x !== id) });
  const runnerInstalled = runner.extensions.filter((e) => (e.kind ?? 'manga') === kind && (!q || e.name.toLowerCase().includes(q) || e.pkg.includes(q)));
  const kindRepos = reposOfKind(st.extensionRepos, repos.repos, kind);
  const runnerPkgs = new Set(runner.extensions.map((e) => e.pkg));

  // Tell the server which repo its extensions came from (for ones installed before it kept track), so the
  // Android app can install them too. The server keeps what it already knows.
  const originKey = canManage ? `${runner.extensions.map((e) => e.pkg).join(',')}|${Object.keys(repos.repos).join(',')}` : '';
  useEffect(() => {
    if (!originKey || !runner.extensions.length) return;
    const origins: Record<string, string> = {};
    for (const [url, index] of Object.entries(repos.repos)) {
      for (const x of index.extensions) if (runnerPkgs.has(x.pkg) && !origins[x.pkg]) origins[x.pkg] = url;
    }
    if (Object.keys(origins).length) reportRunnerExtensionOrigins(origins).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey]);

  const installFromRepo = async (e: RepoExtension) => {
    try {
      const ext = await installRunnerExtension(e.pkg, { jarUrl: e.jarUrl, apkUrl: e.apkUrl }, repos.repos[e.repoUrl]?.fingerprint, e.repoUrl);
      toast(`${ext.name} installed`);
      markRequestInstalled(e.pkg);
    } catch (err) {
      toast(`Couldn't install ${e.name}: ${errorMessage(err)}`, undefined, 7000);
    }
  };
  // someone asked for it: tell them (and take it off the admins' list)
  const markRequestInstalled = (pkg: string) => {
    for (const r of extensionRequestStore.get().list) if (r.pkg === pkg && r.status === 'open') actOnExtensionRequest(r.id, 'installed').catch(() => {});
  };
  /** Installs what was asked for, from the repo it was asked from: its index (and signing key) is read here, not taken from the request. */
  const installRequested = async (r: ExtensionRequest) => {
    setInstallingRequest(r.id);
    try {
      const index = repos.repos[r.repoUrl] ?? (await fetchRepo(r.repoUrl));
      const e = index.extensions.find((x) => x.pkg === r.pkg);
      if (!e || !(e.jarUrl || e.apkUrl)) throw new Error(`the repo no longer lists ${r.name}`);
      if (!index.fingerprint && r.kind !== 'novel') throw new Error("the repo doesn't say what key signs its extensions");
      const ext = await installRunnerExtension(e.pkg, { jarUrl: e.jarUrl, apkUrl: e.apkUrl }, index.fingerprint, r.repoUrl);
      await actOnExtensionRequest(r.id, 'installed');
      toast(`${ext.name} installed: ${r.asked > 1 ? `the ${r.asked} people who asked are` : 'the person who asked is'} told`);
    } catch (err) {
      toast(`Couldn't install ${r.name}: ${errorMessage(err)}`, undefined, 7000);
    } finally {
      setInstallingRequest(null);
    }
  };
  const sendRequest = async () => {
    if (!asking) return;
    try {
      await requestExtension({ ...asking, kind }, askNote.trim());
      toast(`Asked the admins for ${asking.name}`);
      setAsking(null);
      setAskNote('');
    } catch (err) {
      toast(errorMessage(err));
    }
  };
  const withdraw = async (r: ExtensionRequest) => {
    try {
      await actOnExtensionRequest(r.id, 'withdraw');
      toast(`Request for ${r.name} taken back`);
    } catch (err) {
      toast(errorMessage(err));
    }
  };

  const uninstall = async (e: RunnerExtension) => {
    try {
      await uninstallRunnerExtension(e.pkg);
      toast(`${e.name} uninstalled`);
    } catch (err) {
      toast(`Couldn't uninstall ${e.name}: ${errorMessage(err)}`, undefined, 7000);
    }
  };

  // repo catalog: filtered by enabled languages, NSFW setting and search
  const hidden = hiddenStore.use();
  const catalog = useMemo(() => {
    const seen = new Set<string>();
    const out: RepoExtension[] = [];
    for (const url of st.extensionRepos) {
      for (const e of repos.repos[url]?.extensions ?? []) {
        if (seen.has(e.pkg)) continue;
        seen.add(e.pkg);
        if ((e.kind ?? 'manga') !== kind) continue;
        if (runnerPkgs.has(e.pkg) || hidden.includes(e.pkg)) continue; // shown under Installed
        const web = WEB_IMPLEMENTATIONS[e.pkg];
        if (web && st.installedExtensions.includes(web)) continue; // shown under Installed
        if (!st.showNsfwExtensions && e.nsfw) continue;
        if (e.lang !== 'all' && !st.enabledLanguages.includes(e.lang) && !e.sources.some((s) => st.enabledLanguages.includes(s.lang))) continue;
        if (q && !e.name.toLowerCase().includes(q) && !e.pkg.includes(q)) continue;
        out.push(e);
      }
    }
    // web-installable first, then by language and name
    return out.sort(
      (a, b) =>
        Number(!WEB_IMPLEMENTATIONS[a.pkg]) - Number(!WEB_IMPLEMENTATIONS[b.pkg]) ||
        (a.lang === b.lang ? 0 : a.lang === 'all' ? -1 : b.lang === 'all' ? 1 : a.lang.localeCompare(b.lang)) ||
        a.name.localeCompare(b.name),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos.repos, st.extensionRepos, st.installedExtensions, st.enabledLanguages, st.showNsfwExtensions, q, runner.extensions, kind, hidden]);
  const repoName = (url: string) => repos.repos[url]?.shortName ?? repos.repos[url]?.name ?? '';

  const row = (e: (typeof EXTENSIONS)[number], isInstalled: boolean) => (
    <div className="row" key={e.id} style={{ cursor: 'default' }}>
      <div className="source-icon" style={{ background: e.iconColor }}>
        {e.iconText}
      </div>
      <div className="body">
        <div className="primary-text">{e.name}</div>
        <div className="secondary-text">
          {e.langs.length > 1 ? 'Multi' : e.langs[0]} · {e.version} · Web
          {e.nsfw && <span className="error-text"> · 18+</span>}
        </div>
        <div className="secondary-text wrap">{e.description}</div>
      </div>
      {isInstalled && e.hasSettings && <IconButton icon="settings" label="Settings" onClick={() => setSettingsFor(e.id)} />}
      <button className={`btn small ${isInstalled ? 'outlined' : 'tonal'}`} onClick={() => toggle(e.id, !isInstalled)}>
        {isInstalled ? 'Uninstall' : 'Install'}
      </button>
    </div>
  );

  let lastLang = '';
  return (
    <div className="list">
      <div className="row" onClick={() => nav(words.path)}>
        <Icon name="dns" className="lead" style={{ color: 'var(--primary)' }} />
        <div className="body">
          <div className="primary-text">{words.title}</div>
          <div className="secondary-text">
            {kindRepos.length
              ? `${kindRepos.length} repo${kindRepos.length === 1 ? '' : 's'}`
              : `None yet: add the URL of ${words.what} to see its extensions`}
            {kindRepos.length ? ` · ${kindRepos.reduce((n, url) => n + (repos.repos[url]?.extensions.filter((e) => (e.kind ?? 'manga') === kind).length ?? 0), 0)} extensions` : ''}
            {repos.loading ? ' · refreshing…' : ''}
            {kindRepos.some((url) => repos.errors[url]) ? ` · ${kindRepos.filter((url) => repos.errors[url]).length} failed to load` : ''}
          </div>
        </div>
        <Icon name="chevron_right" />
      </div>
      {canManage && openRequests.length > 0 && (
        <>
          <div className="list-header">Requested ({openRequests.length})</div>
          {openRequests.map((r) => {
            const who = (r.by ?? []).map((id) => personName(personById(id)) || 'Someone');
            const notes = Object.entries(r.notes ?? {}).filter(([, t]) => t);
            const already = runnerPkgs.has(r.pkg);
            return (
              <div className="row" key={r.id} style={{ cursor: 'default', alignItems: 'flex-start' }}>
                {r.iconUrl ? (
                  <img src={r.iconUrl} alt="" width={40} height={40} loading="lazy" style={{ borderRadius: 10, flexShrink: 0 }} />
                ) : (
                  <div className="source-icon" style={{ background: '#607D8B' }}>{r.name.slice(0, 2)}</div>
                )}
                <div className="body">
                  <div className="primary-text">{r.name}</div>
                  <div className="secondary-text">
                    {r.lang === 'all' ? 'Multi' : r.lang}
                    {r.version && ` · ${r.version}`} · {repoName(r.repoUrl) || new URL(r.repoUrl).host}
                  </div>
                  <div className="secondary-text wrap">Asked for by {who.join(', ') || 'someone'}</div>
                  {notes.map(([id, t]) => (
                    <div key={id} className="share-note">
                      “{t}” <span className="muted small-text">· {personName(personById(id)) || 'Someone'}</span>
                    </div>
                  ))}
                </div>
                {installingRequest === r.id ? (
                  <Spinner small />
                ) : (
                  <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                    <button className="btn small outlined" onClick={() => actOnExtensionRequest(r.id, 'dismiss').then(() => toast('Dismissed'), (e) => toast(errorMessage(e)))}>
                      Dismiss
                    </button>
                    {already ? (
                      <button className="btn small tonal" onClick={() => actOnExtensionRequest(r.id, 'installed').then(() => toast('Marked as installed'), (e) => toast(errorMessage(e)))}>
                        Done
                      </button>
                    ) : (
                      <button className="btn small tonal" disabled={!canInstall} onClick={() => installRequested(r)}>
                        Install
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
      {installed.length + runnerInstalled.length > 0 && <div className="list-header">Installed</div>}
      {installed.map((e) => row(e, true))}
      {runnerInstalled.map((e) => {
        const listing = repoExtension(e.pkg);
        const update = listing && listing.versionCode > e.versionCode && (listing.jarUrl || listing.apkUrl) ? listing : undefined;
        const busy = runner.busy[e.pkg];
        return (
          <div className="row" key={e.pkg} style={{ cursor: 'default' }}>
            <SourceIcon source={{ extensionId: `runner:${e.pkg}`, name: e.name }} />
            <div className="body">
              <div className="primary-text">{e.name}</div>
              <div className="secondary-text">
                {e.lang === 'all' ? 'Multi' : e.lang} · {e.versionName} · Server
                {e.nsfw && <span className="error-text"> · 18+</span>}
                {update && <span style={{ color: 'var(--primary)' }}> · update {update.version}</span>}
              </div>
            </div>
            {e.sources.some((s) => s.configurable) && <IconButton icon="settings" label="Settings" onClick={() => setRunnerSettings(e)} />}
            {canManage && (
              <IconButton
                icon="explicit"
                label={isTagged(e) ? 'NSFW for everyone: tap to untag' : 'Tag as NSFW for everyone'}
                active={isTagged(e)}
                onClick={() =>
                  tagExtension(e.pkg, e.sources.map((s) => s.id), !isTagged(e)).then(
                    () => toast(isTagged(e) ? `${e.name} ${HIDDEN}` : `${e.name} shows everywhere again`),
                    (x) => toast(errorMessage(x)),
                  )
                }
              />
            )}
            {/* the server's own video folder (server/localvideos.mjs) has nothing to uninstall */}
            {!canManage || e.pkg === 'tachiyomiweb.local' ? null : busy ? (
              <Spinner small />
            ) : update ? (
              <button className="btn small tonal" onClick={() => installFromRepo(update)}>
                Update
              </button>
            ) : (
              <button className="btn small outlined" onClick={() => uninstall(e)}>
                Uninstall
              </button>
            )}
          </div>
        );
      })}
      {kind === 'manga' && (!q || 'local source'.includes(q)) && (
        <div className="row" style={{ cursor: 'default' }}>
          <SourceIcon source={localSource} />
          <div className="body">
            <div className="primary-text">Local source</div>
            <div className="secondary-text wrap">Built in. Read .cbz/.zip archives and image folders imported from your device.</div>
          </div>
        </div>
      )}
      {available.length > 0 && <div className="list-header">Available</div>}
      {available.map((e) => row(e, false))}
      {catalog.slice(0, limit).map((e) => {
        const web = WEB_IMPLEMENTATIONS[e.pkg];
        const groupKey = web ? 'web' : e.lang;
        const header = groupKey !== lastLang ? (LANGUAGE_NAMES[e.lang] ?? e.lang) : null;
        lastLang = groupKey;
        return (
          <div key={e.repoUrl + e.pkg} style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 72px' }}>
            {header && <div className="list-header">{web ? 'Available for the web' : header}</div>}
            <div className="row" style={{ cursor: 'default' }}>
              {e.iconUrl ? (
                <img src={e.iconUrl} alt="" width={40} height={40} loading="lazy" style={{ borderRadius: 10, flexShrink: 0 }} />
              ) : (
                <div className="source-icon" style={{ background: '#607D8B' }}>{e.name.slice(0, 2)}</div>
              )}
              <div className="body">
                <div className="primary-text">{e.name}</div>
                <div className="secondary-text">
                  {e.lang === 'all' ? 'Multi' : e.lang} · {e.version} · {repoName(e.repoUrl)}
                  {e.nsfw && <span className="error-text"> · 18+</span>}
                </div>
              </div>
              {web ? (
                <button className="btn small tonal" onClick={() => toggle(web, true)}>
                  Install
                </button>
              ) : runner.busy[e.pkg] ? (
                <Spinner small />
              ) : canInstall && (e.jarUrl || e.apkUrl) && !canManage && myRequest(e.pkg) ? (
                <button className="btn small outlined" title="You asked the admins for it. Click to take that back." onClick={() => withdraw(myRequest(e.pkg)!)}>
                  <Icon name="schedule" /> Requested
                </button>
              ) : canInstall && (e.jarUrl || e.apkUrl) && canRequest ? (
                <button className="btn small tonal" title="Only admins install extensions: ask them for this one" onClick={() => setAsking(e)}>
                  Request
                </button>
              ) : canInstall && (e.jarUrl || e.apkUrl) && !canManage ? (
                <button className="btn small outlined" disabled title="Ask an admin of this server to install it">
                  Admin only
                </button>
              ) : canInstall && (e.jarUrl || e.apkUrl) ? (
                <button className="btn small tonal" onClick={() => installFromRepo(e)}>
                  Install
                </button>
              ) : (
                <button className="btn small outlined" onClick={() => setUnavailable(e)}>
                  {runner.available === null ? 'Checking…' : 'Unavailable'}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {catalog.length > limit && (
        <div className="center" style={{ padding: 16 }}>
          <button className="btn tonal" onClick={() => setLimit(limit + 300)}>
            Show more ({catalog.length - limit} left)
          </button>
        </div>
      )}
      {repos.loading && !catalog.length && <Spinner />}
      <p className="small-text muted section" style={{ marginTop: 24 }}>
        Repo extensions run on the server this site is hosted on, so they work the same on every device.
        {kind === 'novel' ? " Novel extensions have no signing key: each runs without reach to the server's files, but add only lists you trust." : " They're checked against the repo's signing key before they're loaded."} Change shown languages with the language button above.
      </p>
      {runnerSettings && <RunnerExtensionSettings extension={runnerSettings} onClose={() => setRunnerSettings(null)} />}
      {asking && (
        <Dialog
          title={`Ask for ${asking.name}`}
          small
          onClose={() => setAsking(null)}
          actions={
            <>
              <button className="btn text" onClick={() => setAsking(null)}>
                Cancel
              </button>
              <button className="btn text" onClick={sendRequest}>
                Request
              </button>
            </>
          }
        >
          <p className="secondary-text">Extensions run on this server for everyone, so only its admins install them. They'll see your request and you'll hear when it's installed.</p>
          <textarea
            className="textfield"
            rows={3}
            maxLength={500}
            placeholder="Why you'd like it (optional)"
            value={askNote}
            onChange={(ev) => setAskNote(ev.target.value)}
            style={{ width: '100%', marginTop: 12, resize: 'vertical', fontFamily: 'inherit' }}
          />
        </Dialog>
      )}
      {unavailable && (
        <Dialog
          title={unavailable.name}
          small
          onClose={() => setUnavailable(null)}
          actions={
            <button className="btn text" onClick={() => setUnavailable(null)}>
              OK
            </button>
          }
        >
          <p style={{ marginTop: 0 }}>
            <b>{unavailable.pkg}</b> v{unavailable.version} from {repos.repos[unavailable.repoUrl]?.name}
          </p>
          {!unavailable.jarUrl && !unavailable.apkUrl ? (
            <p>This repo doesn't list a file for this extension that the server can run. Try refreshing the repo.</p>
          ) : (
            <p>
              Extensions run on the server's extension runner, which isn't available right now
              {runner.error ? `: ${runner.error}` : '.'}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}

/** An extension's own settings screen, read from and saved on the server. */
export function RunnerExtensionSettings({ extension, source: openSource, onClose }: { extension: RunnerExtension; source?: string; onClose: () => void }) {
  const configurable = extension.sources.filter((s) => s.configurable);
  const [sourceId, setSourceId] = useState(openSource ?? (configurable.length === 1 ? configurable[0].id : null));
  const [prefs, setPrefs] = useState<RunnerPreference[] | null>(null);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ position: number; draft: any } | null>(null);
  // a change the extension is still acting on (a login, say): the screen waits for its outcome
  const [saving, setSaving] = useState(false);
  // the settings are the server's, shared by every account: only admins change them (the server says so too)
  const canEdit = accountStore.use().admin;

  useEffect(() => {
    if (!sourceId) return;
    setPrefs(null);
    setError(undefined);
    getRunnerPreferences(sourceId, extension.kind)
      .then(setPrefs)
      .catch((e) => setError(errorMessage(e)));
  }, [sourceId]);

  const save = async (position: number, value: unknown) => {
    setSaving(true);
    try {
      const { preferences, messages } = await setRunnerPreference(sourceId!, position, value, extension.kind);
      setPrefs(preferences);
      for (const m of messages) toast(m, undefined, /fail|error|invalid/i.test(m) ? 7000 : 3500);
    } catch (e) {
      toast(`Couldn't save: ${errorMessage(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const label = (p: RunnerPreference, v: any) => p.entries?.[p.entryValues?.indexOf(String(v)) ?? -1] ?? String(v ?? '');
  const summary = (p: RunnerPreference) => {
    const s = p.summary ?? '';
    if (p.type === 'list') return s.includes('%s') ? s.replace('%s', label(p, p.value)) : s || label(p, p.value);
    if (p.type === 'multiselect') return s || (p.value ?? []).map((v: string) => label(p, v)).join(', ');
    if (p.type === 'text') return s || p.value || (p.hidden ? 'Set by an admin' : '');
    return s;
  };
  const editingPref = editing && prefs?.[editing.position];
  const source = extension.sources.find((s) => s.id === sourceId);

  return (
    <Dialog
      title={source && configurable.length > 1 ? `${extension.name} (${source.lang})` : extension.name}
      flush
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      {!sourceId &&
        configurable.map((s) => (
          <div className="row" key={s.id} onClick={() => setSourceId(s.id)}>
            <div className="body">
              <div className="primary-text">{s.name}</div>
              <div className="secondary-text">{LANGUAGE_NAMES[s.lang] ?? s.lang}</div>
            </div>
            <Icon name="chevron_right" />
          </div>
        ))}
      {sourceId && !prefs && !error && <Spinner />}
      {prefs && !canEdit && <p className="secondary-text section">These settings are shared by everyone on this server. Only an admin can change them.</p>}
      {saving && prefs && (
        <div className="row" style={{ cursor: 'default' }} aria-live="polite">
          <Spinner small />
          <div className="body secondary-text">Saving…</div>
        </div>
      )}
      {error && <p className="error-text section">{error}</p>}
      {prefs?.map((p, i) => {
        if (!p.visible) return null;
        const disabled = (!p.enabled && canEdit) || saving;
        const style = disabled ? { opacity: 0.5, pointerEvents: 'none' as const } : !canEdit ? { pointerEvents: 'none' as const } : undefined;
        if (p.type === 'info')
          return (
            <div key={i} className="row" style={{ cursor: 'default' }}>
              <div className="body">
                {p.title && <div className="primary-text">{p.title}</div>}
                {p.summary && <div className="secondary-text wrap">{p.summary}</div>}
              </div>
            </div>
          );
        if (p.type === 'switch' || p.type === 'checkbox')
          return (
            <div key={i} className="row" style={style} onClick={() => save(i, !p.value)}>
              <div className="body">
                <div>{p.title}</div>
                {p.summary && <div className="secondary-text wrap">{p.summary}</div>}
              </div>
              <Switch label={p.title ?? undefined} checked={!!p.value} onChange={(v) => save(i, v)} />
            </div>
          );
        return (
          <div key={i} className="row" style={style} onClick={() => setEditing({ position: i, draft: p.type === 'multiselect' ? [...(p.value ?? [])] : (p.value ?? '') })}>
            <div className="body">
              <div>{p.title}</div>
              <div className="secondary-text wrap">{summary(p)}</div>
            </div>
          </div>
        );
      })}
      {editing && editingPref && (
        <Dialog
          title={editingPref.dialogTitle ?? editingPref.title ?? ''}
          small
          flush={editingPref.type !== 'text'}
          onClose={() => setEditing(null)}
          actions={
            <>
              <button className="btn text" onClick={() => setEditing(null)}>
                Cancel
              </button>
              {editingPref.type !== 'list' && (
                <button
                  className="btn text"
                  onClick={() => {
                    save(editing.position, editing.draft);
                    setEditing(null);
                  }}
                >
                  OK
                </button>
              )}
            </>
          }
        >
          {editingPref.type === 'text' && (
            <>
              {editingPref.dialogMessage && <p style={{ marginTop: 0 }}>{editingPref.dialogMessage}</p>}
              <input className="textfield" autoFocus value={editing.draft} onChange={(e) => setEditing({ ...editing, draft: e.target.value })} />
            </>
          )}
          {editingPref.type === 'list' &&
            (editingPref.entryValues ?? []).map((v, j) => (
              <RadioRow
                key={v}
                label={editingPref.entries?.[j] ?? v}
                checked={String(editingPref.value) === v}
                onClick={() => {
                  save(editing.position, v);
                  setEditing(null);
                }}
              />
            ))}
          {editingPref.type === 'multiselect' &&
            (editingPref.entryValues ?? []).map((v, j) => (
              <CheckRow
                key={v}
                label={editingPref.entries?.[j] ?? v}
                checked={editing.draft.includes(v)}
                onChange={(on) => setEditing({ ...editing, draft: on ? [...editing.draft, v] : editing.draft.filter((x: string) => x !== v) })}
              />
            ))}
        </Dialog>
      )}
    </Dialog>
  );
}

export function LanguagesDialog({ onClose }: { onClose: () => void }) {
  const st = useSettings();
  const repos = repoStore.use();
  const builtIn = EXTENSIONS.flatMap((e) => e.langs);
  const fromRepos = Object.values(repos.repos)
    .flatMap((r) => r.extensions.flatMap((e) => [e.lang, ...e.sources.map((s) => s.lang)]))
    .filter((l) => l && l !== 'all');
  const langs = [...new Set([...builtIn, ...[...new Set(fromRepos)].sort()])];
  return (
    <Dialog title="Languages" flush onClose={onClose} actions={<button className="btn text" onClick={onClose}>Done</button>}>
      {langs.map((l) => (
        <div
          key={l}
          className="row"
          onClick={() =>
            setSettings({ enabledLanguages: st.enabledLanguages.includes(l) ? st.enabledLanguages.filter((x) => x !== l) : [...st.enabledLanguages, l] })
          }
        >
          <div className="body">{LANGUAGE_NAMES[l] ?? l}</div>
          <Switch
            checked={st.enabledLanguages.includes(l)}
            onChange={(v) => setSettings({ enabledLanguages: v ? [...st.enabledLanguages, l] : st.enabledLanguages.filter((x) => x !== l) })}
          />
        </div>
      ))}
    </Dialog>
  );
}

function MigrateTab() {
  const nav = useNavigate();
  const counts = useLiveQuery(async () => {
    const favs = await libraryManga();
    const m = new Map<string, number>();
    favs.forEach((f) => m.set(f.sourceId, (m.get(f.sourceId) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => sourceName(a[0]).localeCompare(sourceName(b[0])));
  }, []);
  if (counts && !counts.length) return <Empty message="You have no library entries to migrate." />;
  return (
    <div className="list">
      <div className="row" onClick={() => nav('/browse/migrate-broken')}>
        <div className="source-icon" style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}>
          <Icon name="build" />
        </div>
        <div className="body">
          <div className="primary-text">Migrate broken entries</div>
          <div className="secondary-text">Entries whose source isn't installed or whose link no longer works, moved to the same title on a working source</div>
        </div>
      </div>
      <div className="row" onClick={() => nav('/browse/health')}>
        <div className="source-icon" style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}>
          <Icon name="monitor_heart" />
        </div>
        <div className="body">
          <div className="primary-text">Source health</div>
          <div className="secondary-text">Which of your sources are working, slow or failing right now</div>
        </div>
      </div>
      <div className="row" onClick={() => nav('/browse/duplicates')}>
        <div className="source-icon" style={{ background: 'var(--primary)', color: 'var(--on-primary)' }}>
          <Icon name="content_copy" />
        </div>
        <div className="body">
          <div className="primary-text">Series in your library twice</div>
          <div className="secondary-text">The same title on more than one source, to merge into one entry</div>
        </div>
      </div>
      <div className="list-header">Select a source to migrate from</div>
      {counts?.map(([id, n]) => {
        const s = getSource(id);
        return (
          <div className="row" key={id} onClick={() => nav(`/browse/migrate/${encodeURIComponent(id)}`)}>
            {s ? <SourceIcon source={s} /> : <div className="source-icon" style={{ background: '#555' }}>?</div>}
            <div className="body">
              <div className="primary-text">{sourceName(id)}</div>
            </div>
            <span className="badge lib" style={{ borderRadius: 10, padding: '2px 10px' }}>
              {n}
            </span>
          </div>
        );
      })}
    </div>
  );
}
