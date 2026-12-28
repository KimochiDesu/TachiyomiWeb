import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense, useEffect } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Hotkeys } from './components/Hotkeys';
import { QuickSearch } from './components/QuickSearch';
import { Tour } from './components/Tour';
import { TvMode } from './components/TvMode';
import { Icon, SnackbarHost, Spinner } from './components/ui';
import { db } from './db';
import { resumeDownloads } from './lib/downloads';
import { maybeAutoUpdate, wrapDirectCoverUrls } from './lib/library';
import { switchLibrarySide } from './lib/novels';
import { loadRepos } from './lib/repos';
import { startSmartCategories } from './lib/smartCategories';
import { startSync } from './lib/sync';
import { fetchBooks } from './lib/books';
import { accountStore, loadAccount, viewAs } from './lib/account';
import { chosenTabs, TABS } from './lib/tabs';
import { startSocial, useSocialBadge } from './lib/social';
import { loadRunner, runnerStore } from './sources/runner';
import Browse from './screens/Browse';
import GlobalSearch from './screens/GlobalSearch';
import HistoryScreen from './screens/History';
import Library from './screens/Library';
import MangaDetails from './screens/MangaDetails';
import MigrateSearch from './screens/MigrateSearch';
import More from './screens/More';
import NovelReader from './screens/NovelReader';
import Reader from './screens/Reader';
import SourceBrowse from './screens/SourceBrowse';
import Updates from './screens/Updates';
import { useSettings } from './settings';
import SeriesOpen from './screens/SeriesOpen';
import { AnnouncementBar } from './components/Announcement';
import { ProfileDialog, ReportDialog } from './components/SocialBits';
import { useApplyTheme } from './theme';
import { isTextChapter } from './lib/novels';
import { loadNsfw, nsfwStore } from './lib/nsfw';
import { takeOnPhone } from './lib/openOnPhone';

// the player brings hls.js: loaded only when someone watches
const Watch = lazy(() => import('./screens/Watch'));
// screens most visits don't open load when first opened (the reading ones stay in the first download)
const ExtensionRepos = lazy(() => import('./screens/ExtensionRepos'));
const About = lazy(() => import('./screens/About'));
const Anime = lazy(() => import('./screens/Anime'));
const AnimeDetails = lazy(() => import('./screens/AnimeDetails'));
const AnimeSourceBrowse = lazy(() => import('./screens/AnimeSourceBrowse'));
const Categories = lazy(() => import('./screens/Categories'));
const Downloads = lazy(() => import('./screens/Downloads'));
const AnimeSearch = lazy(() => import('./screens/AnimeSearch'));
const Recommendations = lazy(() => import('./screens/Recommendations'));
const MigrateBroken = lazy(() => import('./screens/MigrateBroken'));
const Duplicates = lazy(() => import('./screens/Duplicates'));
const SourceHealth = lazy(() => import('./screens/SourceHealth'));
const MigrateSource = lazy(() => import('./screens/MigrateSource'));
const Settings = lazy(() => import('./screens/Settings'));
const Social = lazy(() => import('./screens/Social'));
const Sequels = lazy(() => import('./screens/Sequels'));
const ImportList = lazy(() => import('./screens/ImportList'));
const ReportProblem = lazy(() => import('./screens/ReportProblem'));
const PageMarks = lazy(() => import('./screens/PageMarks'));
const Stats = lazy(() => import('./screens/Stats'));
const Wrapped = lazy(() => import('./screens/Wrapped'));
const Admin = lazy(() => import('./screens/Admin'));
const Calendar = lazy(() => import('./screens/Calendar'));
const Season = lazy(() => import('./screens/Season'));
const Moods = lazy(() => import('./screens/Moods'));
const Charts = lazy(() => import('./screens/Charts'));
const Leftovers = lazy(() => import('./screens/Leftovers'));
const Today = lazy(() => import('./screens/Today'));
const Journal = lazy(() => import('./screens/Journal'));
const News = lazy(() => import('./screens/News'));
const Trip = lazy(() => import('./screens/Trip'));
const UpNextScreen = lazy(() => import('./screens/UpNextScreen'));
const StorageUse = lazy(() => import('./screens/StorageUse'));
const Compare = lazy(() => import('./screens/Compare'));
const BlindDate = lazy(() => import('./screens/BlindDate'));
const Remote = lazy(() => import('./screens/Remote'));
const Authors = lazy(() => import('./screens/Authors'));
const Checkup = lazy(() => import('./screens/Checkup'));

const TOP_LEVEL = ['/library', '/updates', '/history', '/browse', '/anime', '/social', '/more'];

/** The chapter's id begins with its source's. */
const AnyReader = () => (isTextChapter(useParams().chapterId ?? '') ? <NovelReader /> : <Reader />);

export default function App() {
  useApplyTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const { downloadedOnly, incognito, navTabs, startPage } = useSettings();
  const nsfw = nsfwStore.use();
  const viewing = accountStore.use().viewAs;
  const tabs = chosenTabs(navTabs);
  const social = useSocialBadge();
  const queued = useLiveQuery(() => db.downloads.where('status').anyOf('queued', 'downloading').count(), []) ?? 0;
  const isReader = location.pathname.startsWith('/reader/') || location.pathname.startsWith('/watch/');
  // the five main pages show the bar everywhere; the pages under them show it only as the side bar of a wide
  // screen (on a phone they take the whole screen, as in the app); the reader never shows it
  const topLevel = tabs.some((t) => t.to === location.pathname) || TOP_LEVEL.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/tab`)) || location.pathname === '/browse' || location.pathname === '/anime';
  // the player keeps the side bar of a wide screen, like the pages under the main ones; the reader has none
  const showNav = !location.pathname.startsWith('/reader/');

  useEffect(() => {
    resumeDownloads();
    maybeAutoUpdate();
    loadRepos();
    loadRunner();
    loadNsfw();
    loadAccount();
    startSocial();
    startSync();
    fetchBooks().catch((e) => console.warn('books', e));
    startSmartCategories();
    wrapDirectCoverUrls().catch((e) => console.warn('cover links', e));
  }, []);
  // a clicked notification (the Windows app shows them itself) opens what it's about
  useEffect(() => {
    const go = (e: Event) => navigate((e as CustomEvent<string>).detail);
    window.addEventListener('tw-navigate', go);
    return () => window.removeEventListener('tw-navigate', go);
  }, [navigate]);
  // "Open on your phone", pressed on another device
  useEffect(() => takeOnPhone(navigate), [navigate]);
  // re-render screens when server-run extensions are installed or removed
  runnerStore.use();

  useEffect(() => {
    if (!isReader) window.scrollTo(0, 0);
  }, [location.pathname, isReader]);

  const banners = isReader ? 0 : [viewing, downloadedOnly, incognito, nsfw.on].filter(Boolean).length;
  return (
    <div className="app" style={{ '--banners': `${banners * 28}px` } as React.CSSProperties}>
      {!isReader && banners > 0 && (
        <div style={{ position: 'sticky', top: 0, zIndex: 40 }}>
          {viewing && (
            <button type="button" className="mode-banner" onClick={() => viewAs(null)}>
              Viewing as {viewing}: tap to go back to admin
            </button>
          )}
          {downloadedOnly && <div className="mode-banner">Downloaded only</div>}
          {incognito && <div className="mode-banner incognito">Incognito mode</div>}
          {nsfw.on && (
            <button type="button" className="mode-banner nsfw" onClick={() => nsfwStore.set((s) => ({ ...s, on: false }))}>
              NSFW: tap to leave
            </button>
          )}
        </div>
      )}
      {showNav && (
        <nav className={`bottom-nav${topLevel ? '' : ' rail-only'}`} aria-label="Main">
          <Link to="/library" className="rail-logo-link" title="Library" aria-label="Home (Library)">
            <img src="/icon.svg" alt="Tachiyomi Web" className="rail-logo" />
          </Link>
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === '/more' && tabs.some((x) => x.to === location.pathname)}
              onClick={(e) => {
                // Library again: its other side (a click for a new tab stays one)
                if (t.to !== '/library' || location.pathname !== '/library' || e.ctrlKey || e.metaKey || e.shiftKey) return;
                e.preventDefault();
                switchLibrarySide();
              }}
              className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
              <span className="pill">
                <Icon name={t.icon} />
                {t.to === '/more' && queued > 0 && <span className="nav-badge">{queued}</span>}
                {t.to === '/social' && social > 0 && !isReader && <span className="nav-badge">{social}</span>}
              </span>
              {t.label}
            </NavLink>
          ))}
        </nav>
      )}
      <main className={`main${topLevel ? '' : ' no-nav'}${showNav ? '' : ' reader-main'}`}>
        {!isReader && <AnnouncementBar />}
        <Suspense fallback={<Spinner />}>
        {/* what the filter hides changed: every screen asks its data again */}
        <Routes key={`${nsfw.on}|${nsfw.sources}`}>
          <Route path="/" element={<Navigate to={TABS.some((t) => t.to === startPage) ? startPage : '/library'} replace />} />
          <Route path="/library" element={<Library />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/anime/season" element={<Season />} />
          <Route path="/updates/calendar" element={<Calendar />} />
          <Route path="/history" element={<HistoryScreen />} />
          <Route path="/browse" element={<Browse />} />
          <Route path="/browse/tab/:tab" element={<Browse />} />
          <Route path="/browse/source/:sourceId" element={<SourceBrowse />} />
          <Route path="/browse/global" element={<GlobalSearch />} />
          <Route path="/browse/mood" element={<Moods />} />
          <Route path="/browse/charts" element={<Charts />} />
          <Route path="/browse/repos" element={<ExtensionRepos kind="manga" />} />
          <Route path="/browse/novel-repos" element={<ExtensionRepos kind="novel" />} />
          <Route path="/browse/migrate-broken" element={<MigrateBroken />} />
          <Route path="/browse/duplicates" element={<Duplicates />} />
          <Route path="/browse/health" element={<SourceHealth />} />
          <Route path="/browse/migrate/:sourceId" element={<MigrateSource />} />
          <Route path="/migrate/:mangaId" element={<MigrateSearch />} />
          <Route path="/manga/:mangaId" element={<MangaDetails />} />
          <Route path="/manga/:mangaId/recommendations" element={<Recommendations />} />
          <Route path="/reader/:chapterId" element={<AnyReader />} />
          <Route path="/anime" element={<Anime />} />
          <Route path="/anime/repos" element={<ExtensionRepos kind="anime" />} />
          <Route path="/anime/categories" element={<Categories anime />} />
          <Route path="/anime/search" element={<AnimeSearch />} />
          <Route path="/anime/source/:sourceId" element={<AnimeSourceBrowse />} />
          <Route path="/anime/:id" element={<AnimeDetails />} />
          <Route
            path="/watch/:episodeId"
            element={<Watch />}
          />
          <Route path="/social" element={<Social />} />
          <Route path="/series/open" element={<SeriesOpen />} />
          <Route path="/more" element={<More />} />
          <Route path="/more/downloads" element={<Downloads />} />
          <Route path="/more/categories" element={<Categories />} />
          <Route path="/more/sequels" element={<Sequels />} />
          <Route path="/more/finish" element={<Leftovers />} />
          <Route path="/more/today" element={<Today />} />
          <Route path="/more/journal" element={<Journal />} />
          <Route path="/more/checkup" element={<Checkup />} />
          <Route path="/more/remote" element={<Remote />} />
          <Route path="/more/authors" element={<Authors />} />
          <Route path="/more/new" element={<News />} />
          <Route path="/more/trip" element={<Trip />} />
          <Route path="/more/next" element={<UpNextScreen />} />
          <Route path="/more/storage" element={<StorageUse />} />
          <Route path="/more/compare" element={<Compare />} />
          <Route path="/browse/blind" element={<BlindDate />} />
          <Route path="/more/import-list" element={<ImportList />} />
          <Route path="/more/report" element={<ReportProblem />} />
          <Route path="/more/pages" element={<PageMarks />} />
          <Route path="/more/stats" element={<Stats />} />
          <Route path="/more/wrapped" element={<Wrapped />} />
          <Route path="/more/admin" element={<Admin />} />
          <Route path="/more/settings" element={<Settings />} />
          <Route path="/more/settings/:section" element={<Settings />} />
          <Route path="/more/about" element={<About />} />
          <Route path="*" element={<Navigate to="/library" replace />} />
        </Routes>
        </Suspense>
      </main>
      <SnackbarHost />
      <ProfileDialog />
      <ReportDialog />
      <Hotkeys />
      <TvMode />
      <QuickSearch />
      <Tour />
    </div>
  );
}
