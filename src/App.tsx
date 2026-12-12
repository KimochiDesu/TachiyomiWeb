import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense, useEffect } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Hotkeys } from './components/Hotkeys';
import { Icon, SnackbarHost, Spinner } from './components/ui';
import { db } from './db';
import { resumeDownloads } from './lib/downloads';
import { maybeAutoUpdate, wrapDirectCoverUrls } from './lib/library';
import { loadRepos } from './lib/repos';
import { startSync } from './lib/sync';
import { loadAccount } from './lib/account';
import { startSocial, useSocialBadge } from './lib/social';
import { loadRunner, runnerStore } from './sources/runner';
import ExtensionRepos from './screens/ExtensionRepos';
import About from './screens/About';
import Anime from './screens/Anime';
import AnimeDetails from './screens/AnimeDetails';
import AnimeSourceBrowse from './screens/AnimeSourceBrowse';
import Browse from './screens/Browse';
import Categories from './screens/Categories';
import Downloads from './screens/Downloads';
import GlobalSearch from './screens/GlobalSearch';
import AnimeSearch from './screens/AnimeSearch';
import HistoryScreen from './screens/History';
import Library from './screens/Library';
import MangaDetails from './screens/MangaDetails';
import Recommendations from './screens/Recommendations';
import MigrateSearch from './screens/MigrateSearch';
import MigrateBroken from './screens/MigrateBroken';
import Duplicates from './screens/Duplicates';
import SourceHealth from './screens/SourceHealth';
import MigrateSource from './screens/MigrateSource';
import More from './screens/More';
import Reader from './screens/Reader';
import Settings from './screens/Settings';
import Social from './screens/Social';
import SourceBrowse from './screens/SourceBrowse';
import Stats from './screens/Stats';
import Updates from './screens/Updates';
import { useSettings } from './settings';
import { useApplyTheme } from './theme';

// the player brings hls.js: loaded only when someone watches
const Watch = lazy(() => import('./screens/Watch'));

const TABS = [
  { to: '/library', icon: 'collections_bookmark', label: 'Library' },
  { to: '/updates', icon: 'new_releases', label: 'Updates' },
  { to: '/history', icon: 'history', label: 'History' },
  { to: '/browse', icon: 'explore', label: 'Browse' },
  { to: '/anime', icon: 'movie', label: 'Anime' },
  { to: '/social', icon: 'group', label: 'Social' },
  { to: '/more', icon: 'more_horiz', label: 'More' },
];
const TOP_LEVEL = ['/library', '/updates', '/history', '/browse', '/anime', '/social', '/more'];

export default function App() {
  useApplyTheme();
  const location = useLocation();
  const { downloadedOnly, incognito } = useSettings();
  const social = useSocialBadge();
  const queued = useLiveQuery(() => db.downloads.where('status').anyOf('queued', 'downloading').count(), []) ?? 0;
  const isReader = location.pathname.startsWith('/reader/') || location.pathname.startsWith('/watch/');
  // the five main pages show the bar everywhere; the pages under them show it only as the side bar of a wide
  // screen (on a phone they take the whole screen, as in the app); the reader never shows it
  const topLevel = TOP_LEVEL.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/tab`)) || location.pathname === '/browse' || location.pathname === '/anime';
  // the player keeps the side bar of a wide screen, like the pages under the main ones; the reader has none
  const showNav = !location.pathname.startsWith('/reader/');

  useEffect(() => {
    resumeDownloads();
    maybeAutoUpdate();
    loadRepos();
    loadRunner();
    loadAccount();
    startSocial();
    startSync();
    wrapDirectCoverUrls().catch((e) => console.warn('cover links', e));
  }, []);
  // re-render screens when server-run extensions are installed or removed
  runnerStore.use();

  useEffect(() => {
    if (!isReader) window.scrollTo(0, 0);
  }, [location.pathname, isReader]);

  return (
    <div className="app">
      {!isReader && (downloadedOnly || incognito) && (
        <div style={{ position: 'sticky', top: 0, zIndex: 40 }}>
          {downloadedOnly && <div className="mode-banner">Downloaded only</div>}
          {incognito && <div className="mode-banner incognito">Incognito mode</div>}
        </div>
      )}
      {showNav && (
        <nav className={`bottom-nav${topLevel ? '' : ' rail-only'}`} aria-label="Main">
          <Link to="/library" className="rail-logo-link" title="Library" aria-label="Home (Library)">
            <img src="/icon.svg" alt="Tachiyomi Web" className="rail-logo" />
          </Link>
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="pill">
                <Icon name={t.icon} />
                {t.to === '/more' && queued > 0 && <span className="nav-badge">{queued}</span>}
                {t.to === '/social' && social > 0 && <span className="nav-badge">{social}</span>}
              </span>
              {t.label}
            </NavLink>
          ))}
        </nav>
      )}
      <main className={`main${topLevel ? '' : ' no-nav'}${showNav ? '' : ' reader-main'}`}>
        <Routes>
          <Route path="/" element={<Navigate to="/library" replace />} />
          <Route path="/library" element={<Library />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/history" element={<HistoryScreen />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/browse/tab/:tab" element={<Browse />} />
          <Route path="/browse/source/:sourceId" element={<SourceBrowse />} />
          <Route path="/browse/global" element={<GlobalSearch />} />
          <Route path="/browse/repos" element={<ExtensionRepos kind="manga" />} />
          <Route path="/browse/migrate-broken" element={<MigrateBroken />} />
          <Route path="/browse/duplicates" element={<Duplicates />} />
          <Route path="/browse/health" element={<SourceHealth />} />
          <Route path="/browse/migrate/:sourceId" element={<MigrateSource />} />
          <Route path="/migrate/:mangaId" element={<MigrateSearch />} />
          <Route path="/manga/:mangaId" element={<MangaDetails />} />
          <Route path="/manga/:mangaId/recommendations" element={<Recommendations />} />
          <Route path="/reader/:chapterId" element={<Reader />} />
          <Route path="/anime" element={<Anime />} />
          <Route path="/anime/repos" element={<ExtensionRepos kind="anime" />} />
          <Route path="/anime/categories" element={<Categories anime />} />
          <Route path="/anime/search" element={<AnimeSearch />} />
          <Route path="/anime/source/:sourceId" element={<AnimeSourceBrowse />} />
          <Route path="/anime/:id" element={<AnimeDetails />} />
          <Route
            path="/watch/:episodeId"
            element={
              <Suspense fallback={<Spinner />}>
                <Watch />
              </Suspense>
            }
          />
          <Route path="/social" element={<Social />} />
          <Route path="/more" element={<More />} />
          <Route path="/more/downloads" element={<Downloads />} />
          <Route path="/more/categories" element={<Categories />} />
          <Route path="/more/stats" element={<Stats />} />
          <Route path="/more/settings" element={<Settings />} />
          <Route path="/more/settings/:section" element={<Settings />} />
          <Route path="/more/about" element={<About />} />
          <Route path="*" element={<Navigate to="/library" replace />} />
        </Routes>
      </main>
      <SnackbarHost />
      <Hotkeys />
    </div>
  );
}
