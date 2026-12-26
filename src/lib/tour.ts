// What's new, step by step. Nobody has to take it: it never opens by itself, and closing it ends it.
import { createStore } from './store';

export interface Step {
  title: string;
  text: string;
  icon: string;
  /** the page it's shown on; none: wherever you are */
  to?: string;
  /** what's pointed at there */
  at?: string;
}

/** Which news this is: More marks it until it was opened once. */
export const NEWS = '1.7.2';

export const STEPS: Step[] = [
  { icon: 'explicit', title: 'NSFW filter', text: 'Tag a category as NSFW, and its series are gone from your library, history and the rest. You are told how to get to them when you tag the first one.', to: '/more/categories' },
  { icon: 'smartphone', title: 'Open on your phone', text: 'In the menu of a series: your phone goes there the next time you open the app, once.' },
  { icon: 'settings_remote', title: 'Your phone as a remote', text: 'Play, pause and skip what is on your computer or TV from here.', to: '/more/remote' },
  { icon: 'favorite', title: 'Follow an author', text: 'Tap the name of an author on the page of a series, then Follow: you hear when something new of theirs comes.', to: '/more/authors' },
  { icon: 'calendar_view_week', title: 'Your week', text: 'What you read and watched in the last seven days.', to: '/more/wrapped?week=0' },
  { icon: 'music_note', title: 'Songs and fillers', text: 'The page of an anime lists its openings and endings, and says which episodes are filler or recap.' },
  { icon: 'filter_list', title: 'Tags, and A to Z', text: 'Filter by tag: tap once for only these, twice to leave them out. A long library sorted by name has letters at its side.', to: '/library', at: 'main button[aria-label="Filter"]' },
  { icon: 'chrome_reader_mode', title: 'New in the reader', text: 'Open the menu while you read: a list of the chapters, and with double pages a button to move the pairs by one page. Settings can show the time left in the chapter.' },
  { icon: 'bottom_navigation', title: 'Your bar', text: 'In Settings, Appearance: choose which pages the bar has, in which order, and which one the site opens with.' },
  { icon: 'forum', title: 'Talk about a chapter', text: 'At the end of a chapter you can say what you think. It stays covered for whoever has not read that far.' },
  { icon: 'low_priority', title: 'Up next', text: 'Put what you want to read next in a list, in your order. The reader shows it when you have caught up with a series.', to: '/more/next' },
  { icon: 'luggage', title: 'Ready for a trip', text: 'Say how long you are away, and it downloads enough chapters for that.', to: '/more/trip' },
  { icon: 'fast_forward', title: 'No more openings', text: 'Under the video, turn on Skip openings: they are left out by themselves, and Undo brings one back. The menu of an anime tells you when you would be done with it.' },
  { icon: 'redeem', title: 'Blind date', text: 'A story without its name and cover. Say yes to find out what it is.', to: '/browse', at: 'main button[aria-label="Blind date"]' },
  { icon: 'query_stats', title: 'When you read', text: 'Your hours and days, and your busiest day, are in Statistics.', to: '/more/stats', at: '.habits' },
  { icon: 'format_bold', title: 'Bold and spoilers', text: 'In a chat, select words you typed to make them bold or hide them as a spoiler.', to: '/social?tab=chat&with=everyone', at: '.chat-input textarea' },
];

/** the step it's at; null: closed */
export const tourStore = createStore<number | null>(null);

const KEY = 'tour:seen';
export const newsStore = createStore(localStorage.getItem(KEY) !== NEWS);
export function seenNews() {
  localStorage.setItem(KEY, NEWS);
  newsStore.set(false);
}
