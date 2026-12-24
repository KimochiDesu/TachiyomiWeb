// Touch controls of the video player, like the Android app's (PlayerGestures.kt): double-tap a side to skip 10 seconds
// (each further tap adds 10), hold for double speed and, in full screen, swipe up or down on the left for brightness and
// on the right for volume. Outside full screen a swipe scrolls the page. Single taps stay the browser's own controls.

const HOLD_MS = 500;
const DOUBLE_MS = 300;
const SLOP = 10;
/** the browser's own buttons and time bar, and the phone's own swipes from the edges */
const TOP = 40;
const BOTTOM = 80;

export function touchControls(el: HTMLVideoElement, canHold: () => boolean) {
  const hint = document.createElement('div');
  hint.className = 'touch-hint';
  // a popover is drawn above a video in full screen too
  hint.setAttribute('popover', 'manual');
  document.body.append(hint);
  let hiding = 0;
  const show = (icon: string, text: string, ms = 700) => {
    const i = document.createElement('span');
    i.className = 'material-symbols-rounded';
    i.textContent = icon;
    hint.replaceChildren(i, text);
    if (!hint.matches(':popover-open')) hint.showPopover?.();
    clearTimeout(hiding);
    if (ms) hiding = window.setTimeout(hide, ms);
  };
  const hide = () => hint.matches(':popover-open') && hint.hidePopover();

  let brightness = 1;
  let start: { x: number; y: number; side: number; right: boolean } | null = null;
  let drag: { y: number; level: number } | null = null;
  let holding = 0;
  let speedBefore: number | null = null;
  let lastTap = { at: 0, side: 0 };
  let skipped = 0;

  const release = () => {
    clearTimeout(holding);
    if (speedBefore !== null) {
      el.playbackRate = speedBefore;
      speedBefore = null;
      hide();
    }
  };

  const onStart = (e: TouchEvent) => {
    release();
    start = drag = null;
    const t = e.touches[0];
    const box = el.getBoundingClientRect();
    const y = t.clientY - box.top;
    if (e.touches.length > 1 || y < TOP || y > box.height - BOTTOM) return void (lastTap.at = 0);
    const x = (t.clientX - box.left) / box.width;
    const side = x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0;
    if (side && side === lastTap.side && e.timeStamp - lastTap.at < DOUBLE_MS && el.readyState >= 1) {
      // the browser doesn't see this tap: it would skip or go full screen as well
      e.preventDefault();
      skipped += 10;
      el.currentTime = Math.max(0, Math.min(el.duration || Infinity, el.currentTime + side * 10));
      lastTap.at = e.timeStamp;
      return show(side < 0 ? 'fast_rewind' : 'fast_forward', `${skipped} s`);
    }
    skipped = 0;
    lastTap = { at: 0, side };
    start = { x: t.clientX, y: t.clientY, side, right: x > 0.5 };
    holding = window.setTimeout(() => {
      if (el.paused || !canHold()) return;
      speedBefore = el.playbackRate;
      el.playbackRate = 2;
      show('fast_forward', '2× speed', 0);
    }, HOLD_MS);
  };

  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const t = e.touches[0];
    if (speedBefore !== null) return e.preventDefault();
    if (!drag) {
      const dx = Math.abs(t.clientX - start.x);
      const dy = Math.abs(t.clientY - start.y);
      if (dx < SLOP && dy < SLOP) return;
      clearTimeout(holding);
      if (!document.fullscreenElement?.contains(el) || dy < dx * 1.5) return void (start = null);
      drag = { y: t.clientY, level: start.right ? (el.muted ? 0 : el.volume) : brightness };
    }
    e.preventDefault();
    // most of the height is the whole range
    drag.level = Math.max(0, Math.min(1, drag.level + (drag.y - t.clientY) / (el.clientHeight * 0.75)));
    drag.y = t.clientY;
    if (start.right) {
      el.muted = drag.level === 0;
      el.volume = drag.level;
      // iPads leave the volume to their buttons
      if (Math.abs(el.volume - drag.level) > 0.01) return show('volume_up', "Use the device's volume buttons");
      return show(drag.level ? 'volume_up' : 'volume_off', `${Math.round(drag.level * 100)}%`);
    }
    // a page can't change the screen's brightness: it darkens the picture
    brightness = Math.max(0.1, drag.level);
    el.style.filter = brightness < 1 ? `var(--picture, ) brightness(${brightness})` : '';
    show('brightness_6', `${Math.round(brightness * 100)}%`);
  };

  const onEnd = (e: TouchEvent) => {
    // the end of a gesture isn't a tap
    if (drag || speedBefore !== null) e.preventDefault();
    else if (start && e.type === 'touchend') lastTap.at = e.timeStamp;
    release();
    start = drag = null;
  };

  // holding would open the browser's menu for the video
  const onMenu = (e: Event) => start && e.preventDefault();

  const listeners = [['touchstart', onStart], ['touchmove', onMove], ['touchend', onEnd], ['touchcancel', onEnd], ['contextmenu', onMenu]] as [string, (e: Event) => void][];
  for (const [name, fn] of listeners) el.addEventListener(name, fn, { passive: false });
  return () => {
    for (const [name, fn] of listeners) el.removeEventListener(name, fn);
    release();
    clearTimeout(hiding);
    hint.remove();
  };
}
