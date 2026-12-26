// Ctrl+K (or More → Search everything): your library, chats, screens and settings in one box.
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { db, displayTitle } from '../db';
import { matches } from '../lib/anilist';
import { animePath } from '../lib/anime';
import { globalSearchPath, mangaPath } from '../lib/routes';
import { EVERYONE, personName, useSocial } from '../lib/social';
import { createStore } from '../lib/store';
import { Cover } from './manga';
import { Icon, useEscape } from './ui';
import { libraryAnime, libraryManga } from '../lib/nsfw';

export const quickSearch = createStore(false);

interface Hit {
  key: string;
  title: string;
  sub: string;
  to: string;
  icon?: string;
  cover?: string;
}
const PLACES: [string, string, string, string?][] = [
  ['Library', '/library', 'collections_bookmark'],
  ['Updates', '/updates', 'new_releases'],
  ['Release calendar', '/updates/calendar', 'calendar_month', 'upcoming airing'],
  ['History', '/history', 'history'],
  ['Browse', '/browse', 'explore', 'sources'],
  ['Extensions', '/browse/tab/extensions', 'extension'],
  ['Source health', '/browse/health', 'monitor_heart', 'broken'],
  ['Duplicates', '/browse/duplicates', 'content_copy'],
  ['Anime', '/anime', 'movie'],
  ["This season's anime", '/anime/season', 'calendar_month', 'airing new'],
  ['Social', '/social', 'groups', 'friends'],
  ['Chat', '/social?tab=chat', 'chat', 'messages'],
  ['Comments', '/social?tab=comments', 'comment'],
  ['Download queue', '/more/downloads', 'download'],
  ['Categories', '/more/categories', 'label'],
  ['Page bookmarks', '/more/pages', 'photo_library'],
  ['Statistics', '/more/stats', 'query_stats', 'badges streak'],
  ['Your year', '/more/wrapped', 'celebration', 'wrapped'],
  ['Sequels', '/more/sequels', 'next_plan'],
  ['Anime of your manga', '/more/sequels?list=anime', 'live_tv', 'adaptation'],
  ['Find by mood', '/browse/mood', 'mood', 'tags genre recommend'],
  ['Charts', '/browse/charts', 'trending_up', 'trending top popular best rated coming soon'],
  ['What can I finish?', '/more/finish', 'hourglass_bottom', 'time left short tonight'],
  ['Left behind', '/more/finish?list=behind', 'history_toggle_off', 'forgotten dropped paused'],
  ['Pick for me', '/more/finish?list=pick', 'casino', 'random surprise choose'],
  ['Today', '/more/today', 'wb_sunny', 'new continue airing birthday'],
  ['Journal', '/more/journal', 'auto_stories', 'began finished month diary'],
  ['Library check-up', '/more/checkup', 'fact_check', 'missing chapters quiet hiatus gaps'],
  ["What's new", '/more/new', 'tour', 'tour guide help'],
  ['Up next', '/more/next', 'low_priority', 'queue plan to read later watch'],
  ['Ready for a trip', '/more/trip', 'luggage', 'offline download travel flight'],
  ['What takes the space', '/more/storage', 'hard_drive', 'storage downloads delete size'],
  ['Compare two series', '/more/compare', 'compare_arrows', 'versus'],
  ['Blind date', '/browse/blind', 'redeem', 'surprise random mystery'],
  ['Made for you', '/browse/charts?list=you', 'auto_awesome', 'recommend suggestions'],
  ['Hidden gems', '/browse/charts?list=gems', 'diamond', 'underrated unknown'],
  ['Cover of the day', '/social?tab=games', 'today', 'game daily streak'],
  ['Remote', '/more/remote', 'settings_remote', 'phone player tv computer'],
  ['Your week', '/more/wrapped?week=0', 'calendar_view_week', 'recap summary'],
  ['Authors you follow', '/more/authors', 'favorite', 'mangaka artist'],
  ['Import a list', '/more/import-list', 'playlist_add', 'anilist myanimelist'],
  ['Report a problem', '/more/report', 'bug_report', 'debug'],
  ['Account settings', '/more/settings/account', 'account_circle', 'password picture name'],
  ['Appearance settings', '/more/settings/appearance', 'palette', 'theme color colour dark bar tabs start page'],
  ['Library settings', '/more/settings/library', 'collections_bookmark', 'notifications'],
  ['Reader settings', '/more/settings/reader', 'chrome_reader_mode'],
  ['Download settings', '/more/settings/downloads', 'download', 'wifi mobile data ahead'],
  ['Browse settings', '/more/settings/browse', 'explore', 'languages'],
  ['Tracking settings', '/more/settings/tracking', 'sync', 'anilist myanimelist'],
  ['Data and storage', '/more/settings/data', 'storage', 'backup restore'],
  ['About', '/more/about', 'info', 'version'],
];
const EACH = 8;

export function QuickSearch() {
  return quickSearch.use() ? <Box /> : null;
}

function Box() {
  const nav = useNavigate();
  const s = useSocial();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const close = () => quickSearch.set(false);
  useEscape(close);
  const library = useLiveQuery(async () => {
    const manga = await libraryManga();
    const anime = await libraryAnime();
    return [
      ...manga.map((m): Hit => ({ key: `m${m.id}`, title: displayTitle(m), sub: 'Manga', to: mangaPath(m.id), cover: m.thumbnailUrl })),
      ...anime.map((a): Hit => ({ key: `a${a.id}`, title: a.title, sub: 'Anime', to: animePath(a.id), cover: a.thumbnailUrl })),
    ];
  }, []);
  const hits = useMemo(() => {
    const chat = (id: string) => `/social?tab=chat&with=${encodeURIComponent(id)}`;
    const chats: (Hit & { also: string })[] = s.available
      ? [
          { key: 'everyone', title: 'Everyone', also: '', sub: 'Chat', to: chat(EVERYONE), icon: 'groups' },
          ...s.groups.map((g) => ({ key: g.id, title: g.name, also: '', sub: 'Group', to: chat(g.id), icon: 'group' })),
          ...s.people.filter((p) => p.id !== s.me).map((p) => ({ key: p.id, title: personName(p), also: p.name, sub: 'Chat', to: chat(p.id), icon: 'person' })),
        ]
      : [];
    const typed = q.trim();
    return [
      ...matches(library ?? [], (x) => x.title, q, EACH),
      ...matches(chats, (x) => `${x.title} ${x.also}`, q, 5),
      ...matches(PLACES, ([title, , , also]) => `${title} ${also ?? ''}`, q, 5).map(([title, to, icon]): Hit => ({ key: to, title, sub: 'Go to', to, icon })),
      ...(typed
        ? [
            { key: 'sources', title: `Search manga sources for “${typed}”`, sub: 'Browse', to: globalSearchPath(typed), icon: 'travel_explore' },
            { key: 'anime', title: `Search anime sources for “${typed}”`, sub: 'Anime', to: `/anime/search?${new URLSearchParams({ q: typed })}`, icon: 'travel_explore' },
          ]
        : []),
    ];
  }, [q, library, s]);
  const go = (h?: Hit) => {
    if (!h) return;
    close();
    nav(h.to);
  };
  const chosen = Math.min(at, hits.length - 1);
  return createPortal(
    <>
      <div className="scrim" onClick={close} />
      <div className="quick-search" role="dialog" aria-modal aria-label="Search everything">
        <div className="quick-search-box">
          <Icon name="search" />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="quick-search-list"
            aria-activedescendant={hits[chosen] && `quick-${chosen}`}
            aria-label="Search everything"
            placeholder="A series, a person, a screen or a setting"
            value={q}
            onChange={(e) => (setQ(e.target.value), setAt(0))}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (hits.length) setAt((chosen + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(hits[chosen]);
              }
            }}
          />
        </div>
        <div id="quick-search-list" role="listbox" className="quick-search-list">
          {hits.map((h, i) => (
            <div
              key={h.key}
              id={`quick-${i}`}
              role="option"
              aria-selected={i === chosen}
              className={`row${i === chosen ? ' selected' : ''}`}
              ref={i === chosen ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseMove={() => i !== chosen && setAt(i)}
              onClick={() => go(h)}
            >
              {h.icon ? <Icon name={h.icon} className="lead" /> : <Cover src={h.cover} className="thumb cover" />}
              <div className="body">
                <div className="primary-text one-line">{h.title}</div>
                <div className="secondary-text small-text">{h.sub}</div>
              </div>
            </div>
          ))}
          {!q && <p className="muted small-text center">Type a few letters. The arrow keys choose, Enter opens.</p>}
        </div>
      </div>
    </>,
    document.body,
  );
}
