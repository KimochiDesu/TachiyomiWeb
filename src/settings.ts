import { useSyncExternalStore } from 'react';
import type { ReadingMode, TriState } from './db';
import { USUAL_TABS } from './lib/tabs';

export type ThemeMode = 'system' | 'light' | 'dark';
export type DisplayMode = 'compact' | 'comfortable' | 'cover' | 'list';
export type LibrarySort =
  | 'alpha'
  | 'lastRead'
  | 'lastUpdate'
  | 'unread'
  | 'total'
  | 'latestChapter'
  | 'dateAdded'
  | 'random';
export type LibraryGroup = 'category' | 'source' | 'status' | 'none';
export type TapLayout = 'default' | 'kindle' | 'edge' | 'rightleft' | 'disabled';
export type ScaleType = 'fitScreen' | 'fitWidth' | 'fitHeight' | 'original';
export type ReaderBg = 'black' | 'gray' | 'white' | 'auto';

export interface Settings {
  // Appearance
  themeMode: ThemeMode;
  /** one of theme.ts, or 'custom' (made from customColor) */
  colorScheme: string;
  customColor: string;
  /** a series' page takes the main color of its cover */
  coverColors: boolean;
  amoled: boolean;
  /** bigger, and moved around with arrows or a gamepad (components/TvMode.tsx) */
  tvMode: boolean;
  /** the bar's pages, in order (lib/tabs.ts) */
  navTabs: string[];
  /** the page the site opens with */
  startPage: string;
  relativeTime: boolean;
  dateFormat: 'locale' | 'iso' | 'dmy' | 'mdy';
  // Library
  displayMode: DisplayMode;
  /** letters at the side of a library sorted by name */
  letters: boolean;
  /** Updates: a series' new chapters of a day in one row */
  updatesBySeries: boolean;
  columns: number; // 0 = auto
  librarySort: LibrarySort;
  librarySortDesc: boolean;
  libraryGroup: LibraryGroup;
  filterDownloaded: TriState;
  filterUnread: TriState;
  filterStarted: TriState;
  filterBookmarked: TriState;
  filterCompleted: TriState;
  /** tags a series must have (1) or must not have (2) */
  filterTags: Record<string, TriState>;
  badgeUnread: boolean;
  badgeDownloaded: boolean;
  badgeLocal: boolean;
  badgeLanguage: boolean;
  continueReadingButton: boolean;
  showCategoryTabs: boolean;
  showItemCount: boolean;
  defaultCategory: number; // -1 = always ask, 0 = default
  updateInterval: number; // hours, 0 = off
  updateSkipCompleted: boolean;
  updateSkipUnread: boolean;
  updateSkipNotStarted: boolean;
  /** automatic updates check each series about as often as it gets new chapters (read lately: always) */
  updateByRhythm: boolean;
  updateReadWithinMonths: number; // only update series read (or added) in the last N months; 0 = all
  updateCategories: number[]; // empty = all
  lastLibraryUpdate: number;
  // Reader
  readingMode: Exclude<ReadingMode, 'default'>;
  /** manhwa and webtoons as a long strip, where the series has no mode of its own (lib/longStrip.ts) */
  autoStrip: boolean;
  tapLayout: TapLayout;
  invertTap: boolean;
  scaleType: ScaleType;
  readerBg: ReaderBg;
  showPageNumber: boolean;
  /** beside the page number, from how long your pages usually take */
  readerTimeLeft: boolean;
  /** the time and the battery, where the page number is */
  readerClock: boolean;
  /** pages in fewer bytes: never, on mobile data (or when the browser asks to save), always */
  dataSaver: 'off' | 'mobile' | 'always';
  /** your own keys: 'reader.n' -> key (lib/keys.ts) */
  keys: Record<string, string>;
  fullscreen: boolean;
  keepScreenOn: boolean;
  doublePages: boolean;
  webtoonPadding: number; // percent
  webtoonGap: boolean;
  skipRead: boolean;
  /** the same chapter from another scanlator is passed over */
  skipDuplicates: boolean;
  skipFiltered: boolean;
  autoNextChapter: boolean;
  brightness: number; // 20 - 120
  grayscale: boolean;
  invertColors: boolean;
  /** 0 - 100: how much of the blue goes out of the pages */
  warmth: number;
  /** only from eight in the evening to six in the morning */
  warmAtNight: boolean;
  preloadPages: number;
  /** cuts plain white or black edges off the pages */
  cropBorders: boolean;
  /** 1 (slow) - 10 (fast) */
  autoScrollSpeed: number;
  // Reader of novels
  novelTheme: 'site' | 'white' | 'paper' | 'gray' | 'black';
  novelSize: number;
  novelLine: number;
  novelWidth: number;
  novelSerif: boolean;
  novelJustify: boolean;
  novelVoiceSpeed: number;
  /** the video's colors around the player */
  glow: boolean;
  // Downloads
  /** so many of the next chapters are kept on this device while you read; 0: none */
  keepAhead: number;
  /** downloads wait while you're on mobile data */
  wifiOnly: boolean;
  removeAfterRead: boolean;
  downloadNewChapters: boolean;
  parallelPages: number;
  // Browse
  enabledLanguages: string[];
  hideInLibrary: boolean;
  pinnedSources: string[];
  lastUsedSource: string;
  installedExtensions: string[];
  extensionRepos: string[];
  showNsfwExtensions: boolean;
  // More
  downloadedOnly: boolean;
  incognito: boolean;
  /** keep the library, progress and history in sync through the server */
  syncEnabled: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  themeMode: 'system',
  colorScheme: 'default',
  customColor: '#ff8f5a',
  coverColors: true,
  amoled: false,
  tvMode: false,
  navTabs: USUAL_TABS,
  startPage: '/library',
  relativeTime: true,
  dateFormat: 'locale',
  displayMode: 'compact',
  letters: true,
  updatesBySeries: true,
  columns: 0,
  librarySort: 'alpha',
  librarySortDesc: false,
  libraryGroup: 'category',
  filterDownloaded: 0,
  filterUnread: 0,
  filterStarted: 0,
  filterBookmarked: 0,
  filterCompleted: 0,
  filterTags: {},
  badgeUnread: true,
  badgeDownloaded: true,
  badgeLocal: true,
  badgeLanguage: false,
  continueReadingButton: false,
  showCategoryTabs: true,
  showItemCount: false,
  defaultCategory: -1,
  updateInterval: 24,
  updateSkipCompleted: true,
  updateSkipUnread: false,
  updateSkipNotStarted: false,
  updateByRhythm: true,
  updateReadWithinMonths: 3,
  updateCategories: [],
  lastLibraryUpdate: 0,
  readingMode: 'rtl',
  autoStrip: true,
  tapLayout: 'default',
  invertTap: false,
  scaleType: 'fitScreen',
  readerBg: 'black',
  showPageNumber: true,
  readerTimeLeft: false,
  readerClock: false,
  dataSaver: 'off',
  keys: {},
  fullscreen: true,
  keepScreenOn: true,
  doublePages: false,
  webtoonPadding: 0,
  webtoonGap: false,
  skipRead: false,
  skipDuplicates: true,
  cropBorders: false,
  autoScrollSpeed: 4,
  novelTheme: 'site',
  novelSize: 18,
  novelLine: 1.7,
  novelWidth: 720,
  novelSerif: true,
  novelJustify: false,
  novelVoiceSpeed: 1,
  skipFiltered: true,
  autoNextChapter: true,
  brightness: 100,
  grayscale: false,
  invertColors: false,
  warmth: 0,
  warmAtNight: true,
  preloadPages: 4,
  glow: false,
  keepAhead: 0,
  wifiOnly: false,
  removeAfterRead: false,
  downloadNewChapters: false,
  parallelPages: 3,
  enabledLanguages: ['all', 'en'],
  hideInLibrary: false,
  pinnedSources: [],
  lastUsedSource: '',
  installedExtensions: [],
  // none built in: each person adds the extension repos they choose (Browse → Extensions → Extension repos)
  extensionRepos: [],
  showNsfwExtensions: true,
  downloadedOnly: false,
  incognito: false,
  syncEnabled: true,
};

const KEY = 'tachiyomi-web:settings';
let state: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {}
  return { ...DEFAULT_SETTINGS };
}

export function getSettings() {
  return state;
}

export function setSettings(patch: Partial<Settings>) {
  state = { ...state, ...patch };
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
}

export function replaceSettings(next: Partial<Settings>) {
  state = { ...DEFAULT_SETTINGS, ...next };
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

window.addEventListener('storage', (e) => {
  if (e.key === KEY) {
    state = load();
    listeners.forEach((l) => l());
  }
});

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings);
}

export function useSetting<K extends keyof Settings>(key: K): [Settings[K], (v: Settings[K]) => void] {
  const s = useSettings();
  return [s[key], (v) => setSettings({ [key]: v } as Partial<Settings>)];
}
