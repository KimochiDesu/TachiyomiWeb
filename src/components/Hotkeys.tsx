import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { recordLocation } from '../lib/navHistory';
import type { KeyScope } from '../lib/keys';
import { quickSearch } from './QuickSearch';
import { KeyList } from './Shortcuts';
import { Dialog } from './ui';

// Keyboard shortcuts for the whole site. The reader has its own (listed here too), and dialogs, menus and
// sheets close on Escape themselves.

// the tabs in the order of the navigation bar
const TOP_LEVEL = ['/library', '/updates', '/history', '/browse', '/anime', '/social', '/more'];
const TAB_KEYS: Record<string, string> = Object.fromEntries(TOP_LEVEL.map((p, i) => [String(i + 1), p]));

export const HOTKEYS: { group: string; own?: KeyScope; keys: [string, string][] }[] = [
  {
    group: 'Everywhere',
    keys: [
      ['Esc', 'Back (or close a dialog, menu or search)'],
      ['1 – 7', 'Library, Updates, History, Browse, Anime, Social, More'],
      ['Ctrl + K', 'Search everything: your library, chats, screens and settings'],
      ['/', 'Search'],
      ['Ctrl + / Ctrl −', 'Zoom the page in or out (Ctrl 0 resets)'],
      ['?', 'This list'],
    ],
  },
  {
    group: 'Reader',
    own: 'reader',
    keys: [
      ['← → ↑ ↓, Space, PgUp/PgDn', 'Turn the page or scroll'],
      ['Ctrl + wheel', 'Zoom the pages in or out'],
      ['Double-click', 'Zoom in or out (paged modes)'],
      ['Home / End', 'First or last page'],
      ['Esc', 'Back to the series'],
    ],
  },
  {
    group: 'Player',
    own: 'player',
    keys: [
      ['← →', 'Back or forward 5 seconds'],
      ['Space', 'Play or pause'],
    ],
  },
];

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};
/** A dialog, sheet or menu is open: it handles Escape. */
const overlayOpen = () => !!document.querySelector('.scrim, .menu-backdrop');

/** Where "back" goes when there's no page to go back to in this tab. */
function parentOf(path: string) {
  if (path.startsWith('/browse/')) return '/browse';
  if (path.startsWith('/anime/') || path.startsWith('/watch/')) return '/anime';
  if (path.startsWith('/more/settings/')) return '/more/settings';
  if (path.startsWith('/more/')) return '/more';
  return '/library';
}

export function Hotkeys() {
  const nav = useNavigate();
  const location = useLocation();
  const [help, setHelp] = useState(false);

  useEffect(() => recordLocation(location.pathname), [location.key, location.pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault(); // the browser's own search box
        if (quickSearch.get()) quickSearch.set(false);
        else if (!overlayOpen()) quickSearch.set(true);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const path = location.pathname;
      const reader = path.startsWith('/reader/');
      if (e.key === 'Escape') {
        if (isTyping(e.target)) return (e.target as HTMLElement).blur();
        if (reader || overlayOpen() || help) return;
        const top = TOP_LEVEL.some((p) => path === p || path.startsWith(`${p}/tab`));
        if (top) return;
        if ((window.history.state?.idx ?? 0) > 0) nav(-1);
        else nav(parentOf(path), { replace: true });
        return;
      }
      if (isTyping(e.target) || overlayOpen()) return;
      if (e.key === '?') return setHelp(true);
      if (reader) return;
      if (TAB_KEYS[e.key]) return nav(TAB_KEYS[e.key]);
      if (e.key === '/') {
        const input = document.querySelector<HTMLInputElement>('main input[type="search"], main input[type="text"]');
        const button = document.querySelector<HTMLButtonElement>('main button[aria-label="Search"]');
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        } else if (button) {
          e.preventDefault();
          button.click();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [location.pathname, nav, help]);

  if (!help) return null;
  return (
    <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)}>
      {HOTKEYS.map((g) => (
        <div key={g.group} style={{ marginBottom: 16 }}>
          <div className="field-label" style={{ marginBottom: 6 }}>
            {g.group}
          </div>
          {g.keys.map(([k, what]) => (
            <div key={k} style={{ display: 'flex', gap: 12, padding: '4px 0', alignItems: 'baseline' }}>
              <kbd style={{ minWidth: 150, fontFamily: 'inherit', fontWeight: 600, opacity: 0.9 }}>{k}</kbd>
              <span style={{ opacity: 0.8 }}>{what}</span>
            </div>
          ))}
          {g.own && <KeyList scope={g.own} />}
        </div>
      ))}
    </Dialog>
  );
}
