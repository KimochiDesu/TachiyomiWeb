// TV mode (Settings → Appearance): everything bigger, and moved around with a remote's arrows or a gamepad.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { nextBox, type Direction } from '../lib/spatial';
import { useSettings } from '../settings';

const CAN = 'a[href], button:not(:disabled), input:not(:disabled), select, textarea, summary, [tabindex]:not([tabindex="-1"]), .card, .row';
const ARROWS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** gamepad buttons (the standard layout) as keys */
const PAD: Record<number, string> = { 0: 'Enter', 1: 'Escape', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight' };
const REPEAT_MS = 180;

const typing = (el: Element | null) => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(checkbox|radio|range|button|color)$/.test(el.type));

/** What the arrows can reach: in the top dialog or menu when one is open. */
function reachable() {
  const layers = document.querySelectorAll<HTMLElement>('.dialog, .menu, .sheet, .quick-search');
  const root: ParentNode = layers[layers.length - 1] ?? document;
  return [...root.querySelectorAll<HTMLElement>(CAN)].filter((el) => {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) return false;
    const look = getComputedStyle(el);
    // a row that does nothing isn't a stop
    return look.visibility !== 'hidden' && (!el.matches('.row') || look.cursor === 'pointer');
  });
}

function move(dir: Direction) {
  const all = reachable();
  if (!all.length) return;
  const now = document.activeElement as HTMLElement | null;
  const at = now && all.includes(now) ? now : null;
  let to: HTMLElement | undefined;
  if (at) {
    const others = all.filter((x) => x !== at && !x.contains(at));
    to = others[nextBox(at.getBoundingClientRect(), others.map((x) => x.getBoundingClientRect()), dir)];
  } else {
    // the page's own things before the navigation bar
    const seen = all.filter((x) => x.getBoundingClientRect().bottom > 0);
    to = seen.find((x) => x.matches('main .card, main .row')) ?? seen.find((x) => !x.closest('nav')) ?? seen[0];
  }
  if (!to) return;
  if (to.tabIndex < 0) to.tabIndex = -1;
  to.focus({ preventScroll: true });
  to.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
}

export function TvMode() {
  const { tvMode } = useSettings();
  const { pathname } = useLocation();
  const reader = pathname.startsWith('/reader/');
  const player = pathname.startsWith('/watch/');

  // pages and videos have the whole screen as they are
  useEffect(() => {
    document.documentElement.toggleAttribute('data-tv', tvMode);
    document.documentElement.toggleAttribute('data-tv-big', tvMode && !reader && !player);
  }, [tvMode, reader, player]);

  useEffect(() => {
    if (!tvMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      const layer = document.querySelector('.scrim, .menu-backdrop');
      // the arrows turn pages and seek, until the reader's menu is open or a button of the player is chosen
      const theirs = !layer && ((reader && !document.querySelector('.reader-bottom')) || (player && (!el || el === document.body || el instanceof HTMLVideoElement)));
      const dir = ARROWS[e.key];
      if (dir) {
        if (theirs && !(player && dir === 'down')) return;
        // in a text box left and right move the cursor
        if (typing(el) && (dir === 'left' || dir === 'right')) return;
        if (el instanceof HTMLInputElement && el.type === 'range' && (dir === 'left' || dir === 'right')) return;
        e.preventDefault();
        e.stopPropagation();
        move(dir);
      } else if (e.key === 'Enter' && el && el !== document.body && !theirs && !typing(el)) {
        e.preventDefault();
        e.stopPropagation();
        el.click();
      } else if (e.key === 'Enter' && player && theirs) {
        // the player's own key
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      } else if (e.key === 'Escape' && player && !layer && el && el !== document.body) {
        // from the buttons back to the video, then back to the series
        e.preventDefault();
        e.stopPropagation();
        el.blur();
      }
    };
    window.addEventListener('keydown', onKey, true);

    // a gamepad has no events of its own for buttons
    let frame = 0;
    const held = new Map<string, number>();
    const poll = (now: number) => {
      frame = requestAnimationFrame(poll);
      const down = new Set<string>();
      for (const pad of navigator.getGamepads?.() ?? []) {
        if (!pad) continue;
        pad.buttons.forEach((b, i) => b.pressed && PAD[i] && down.add(PAD[i]));
        const [x = 0, y = 0] = pad.axes;
        if (Math.abs(x) > 0.6) down.add(x > 0 ? 'ArrowRight' : 'ArrowLeft');
        else if (Math.abs(y) > 0.6) down.add(y > 0 ? 'ArrowDown' : 'ArrowUp');
      }
      for (const k of held.keys()) if (!down.has(k)) held.delete(k);
      for (const key of down) {
        const next = held.get(key);
        // held down: arrows go on after a moment, the others don't
        if (next !== undefined && (now < next || !ARROWS[key])) continue;
        held.set(key, now + (next === undefined ? REPEAT_MS * 2.5 : REPEAT_MS));
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      }
    };
    const start = () => (cancelAnimationFrame(frame), (frame = requestAnimationFrame(poll)));
    if ((navigator.getGamepads?.() ?? []).some(Boolean)) start();
    window.addEventListener('gamepadconnected', start);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('gamepadconnected', start);
      cancelAnimationFrame(frame);
    };
  }, [tvMode, reader, player]);
  return null;
}
