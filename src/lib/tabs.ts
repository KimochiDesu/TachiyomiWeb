// The bar at the bottom (at the side on a wide screen): which pages it has, and in which order.
export const TABS = [
  { to: '/library', icon: 'collections_bookmark', label: 'Library' },
  { to: '/updates', icon: 'new_releases', label: 'Updates' },
  { to: '/history', icon: 'history', label: 'History' },
  { to: '/browse', icon: 'explore', label: 'Browse' },
  { to: '/anime', icon: 'movie', label: 'Anime' },
  { to: '/social', icon: 'group', label: 'Social' },
  { to: '/more/today', icon: 'wb_sunny', label: 'Today' },
  { to: '/more/next', icon: 'low_priority', label: 'Up next' },
  { to: '/more', icon: 'more_horiz', label: 'More' },
];
export const USUAL_TABS = ['/library', '/updates', '/history', '/browse', '/anime', '/social', '/more'];

/** The chosen ones in their order; More is always there, as everything else is behind it. */
export function chosenTabs(tabs: string[]) {
  const list = tabs.flatMap((t) => TABS.find((x) => x.to === t) ?? []);
  return list.some((t) => t.to === '/more') ? list : [...list, TABS.at(-1)!];
}
