import { createStore } from './store';

/** How the anime player draws subtitles (this browser): size, colour, background, height and timing. */
export interface SubtitleStyle {
  /** Percent of the browser's own size. */
  size: number;
  color: string;
  background: 'none' | 'outline' | 'shadow' | 'box' | 'solid';
  font: 'sans' | 'serif' | 'mono' | 'rounded';
  bold: boolean;
  /** Lines up from the bottom (0 = where the subtitle file puts them). */
  raise: number;
  /** Seconds: positive shows them later, negative sooner. */
  delay: number;
}

export const SUBTITLE_DEFAULTS: SubtitleStyle = {
  size: 100,
  color: '#ffffff',
  background: 'shadow',
  font: 'sans',
  bold: false,
  raise: 0,
  delay: 0,
};

export const SUBTITLE_COLORS: { value: string; label: string }[] = [
  { value: '#ffffff', label: 'White' },
  { value: '#ffeb3b', label: 'Yellow' },
  { value: '#80deea', label: 'Cyan' },
  { value: '#a5d6a7', label: 'Green' },
  { value: '#f8bbd0', label: 'Pink' },
];

const FONTS: Record<SubtitleStyle['font'], string> = {
  sans: 'system-ui, "Segoe UI", Roboto, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, Consolas, "Courier New", monospace',
  rounded: '"Nunito", "Varela Round", "Arial Rounded MT Bold", system-ui, sans-serif',
};

export const subtitleStyleStore = createStore<SubtitleStyle>({
  ...SUBTITLE_DEFAULTS,
  ...(() => {
    try {
      return JSON.parse(localStorage.getItem('subtitleStyle') ?? '{}');
    } catch {
      return {};
    }
  })(),
});
subtitleStyleStore.subscribe(() => localStorage.setItem('subtitleStyle', JSON.stringify(subtitleStyleStore.get())));

export const setSubtitleStyle = (p: Partial<SubtitleStyle>) => subtitleStyleStore.set((s) => ({ ...s, ...p }));

/** The ::cue rule for the player's video element (selector given), from the style. */
export function subtitleCss(selector: string, s: SubtitleStyle) {
  const edge =
    s.background === 'outline'
      ? 'text-shadow: -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 0 3px #000;'
      : s.background === 'shadow'
        ? 'text-shadow: 0 2px 4px rgba(0,0,0,.9), 0 0 2px #000;'
        : 'text-shadow: none;';
  const bg = s.background === 'box' ? 'rgba(0,0,0,.55)' : s.background === 'solid' ? '#000' : 'transparent';
  return `${selector}::cue {
  font-size: ${s.size}%;
  color: ${s.color};
  background-color: ${bg};
  font-family: ${FONTS[s.font]};
  font-weight: ${s.bold ? 700 : 400};
  ${edge}
}`;
}

/** Track → the delay already applied to its cues, so a change shifts them by the difference only. */
const shifted = new WeakMap<TextTrack, number>();
/** Cue → its line as the subtitle file had it, to put back when Raise goes to 0. */
const lines = new WeakMap<VTTCue, { line: LineAndPositionSetting; snap: boolean }>();

/** How far styles.css moves all subtitles up while the player's bar shows. Firefox has no way to move them. */
export const BAR_LIFT = typeof CSS !== 'undefined' && CSS.supports('-moz-appearance', 'none') ? 0 : 72;

/**
 * Applies the timing and height settings to a track's cues (once they've loaded). `lifted`: the video, while its
 * bar shows. Cues in the top half then go down by what the lift takes, so they don't leave the picture.
 */
export function adjustCues(track: TextTrack, s: SubtitleStyle, lifted?: HTMLVideoElement | null) {
  const cues = track.cues;
  if (!cues || !cues.length) return;
  const d = s.delay - (shifted.get(track) ?? 0);
  let redraw = false;
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i] as VTTCue;
    if (d) {
      cue.startTime = Math.max(0, cue.startTime + d);
      cue.endTime = Math.max(0, cue.endTime + d);
    }
    if (!lines.has(cue)) lines.set(cue, { line: cue.line, snap: cue.snapToLines });
    const orig = lines.get(cue)!;
    // Signs the subtitle file places somewhere on screen stay there: Raise only moves the usual bottom lines.
    const raise = s.raise > 0 && orig.line === 'auto';
    const snap = raise ? true : orig.snap;
    let line = raise ? -1 - s.raise : orig.line;
    if (lifted && typeof line === 'number' && line >= 0) {
      const { clientWidth: w, clientHeight: h } = lifted;
      // a line of text is about 6.5% of the shorter side at the usual size
      if (snap) line += Math.ceil(BAR_LIFT / (Math.min(w, h) * 0.065 * (s.size / 100)));
      else if (line < 50) line += (BAR_LIFT / h) * 100;
    }
    if (cue.snapToLines !== snap) cue.snapToLines = snap;
    if (cue.line !== line) {
      cue.line = line;
      redraw ||= Array.from(track.activeCues ?? []).includes(cue);
    }
  }
  // Chrome leaves a cue that is on screen where it was until the track is shown anew
  if (redraw && track.mode === 'showing') {
    track.mode = 'hidden';
    track.mode = 'showing';
  }
  shifted.set(track, s.delay);
}
