// The player's panels: every line of the subtitles, a part that repeats, the sound and the picture.
import { setSettings, useSettings } from '../settings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { foldTitle } from '../lib/anilist';
import { formatSeconds } from '../lib/anime';
import { isPlain, PLAIN_PICTURE, type Picture } from '../lib/picture';
import { BOOSTS, type Sound } from '../lib/sound';
import { Icon, IconButton } from './ui';

export interface Part {
  from: number;
  to: number | null;
}
interface Line {
  from: number;
  to: number;
  text: string;
}

function linesOf(track: TextTrack | undefined): Line[] {
  const out: Line[] = [];
  for (const c of Array.from(track?.cues ?? []) as VTTCue[]) {
    const text = (c.getCueAsHTML().textContent ?? '').replace(/\s+/g, ' ').trim();
    const last = out[out.length - 1];
    // the same words again, as signs and karaoke have them
    if (text && last?.text === text && c.startTime <= last.to + 0.5) last.to = Math.max(last.to, c.endTime);
    else if (text) out.push({ from: c.startTime, to: c.endTime, text });
  }
  return out;
}

/** Everything that's said, to read, search and go to. */
export function SubtitleLines({ track, delay, now, onGo, onRepeat }: { track: HTMLTrackElement | undefined; delay: number; now: number; onGo: (at: number) => void; onRepeat?: (p: Part) => void }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // after the player has moved the lines by your delay
    const read = () => setTimeout(() => setLines(linesOf(track?.track)));
    read();
    track?.addEventListener('load', read);
    return () => track?.removeEventListener('load', read);
  }, [track, delay]);
  const at = lines.reduce((n, l, i) => (l.from <= now + 0.05 ? i : n), -1);
  const typed = foldTitle(q);
  const shown = useMemo(() => lines.map((l, i) => ({ ...l, i })).filter((l) => !typed || foldTitle(l.text).includes(typed)), [lines, typed]);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('.now');
    // only the list moves, not the page
    if (el && !typed) box.current!.scrollTop = el.offsetTop - box.current!.clientHeight / 2 + el.clientHeight / 2;
  }, [at, typed, lines]);
  return (
    <div className="watch-panel">
      <input className="textfield lines-search" type="search" placeholder="Search what's said" aria-label="Search what's said" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="sub-lines" ref={box}>
        {shown.map((l) => (
          <div key={l.i} className={`sub-line${l.i === at ? ' now' : ''}`}>
            <button type="button" onClick={() => onGo(l.from)} aria-current={l.i === at || undefined}>
              <span className="muted small-text">{formatSeconds(Math.floor(l.from))}</span>
              <span>{l.text}</span>
            </button>
            {onRepeat && <IconButton icon="repeat" label="Repeat this line" onClick={() => onRepeat({ from: Math.max(0, l.from - 0.2), to: l.to + 0.3 })} />}
          </div>
        ))}
        {!shown.length && <p className="muted center">{lines.length ? 'Nobody says that' : 'The lines are loading'}</p>}
      </div>
    </div>
  );
}

export function RepeatPanel({ part, now, onChange }: { part: Part | null; now: number; onChange: (p: Part | null) => void }) {
  return (
    <div className="watch-panel chip-row">
      <button className="chip" onClick={() => onChange({ from: now, to: part?.to && part.to > now + 0.5 ? part.to : null })}>
        <Icon name="first_page" /> {part ? `Starts at ${formatSeconds(Math.floor(part.from))}` : 'Start here'}
      </button>
      <button className="chip" disabled={!part || now < part.from + 0.5} onClick={() => part && onChange({ ...part, to: now })}>
        <Icon name="last_page" /> {part?.to ? `Ends at ${formatSeconds(Math.floor(part.to))}` : 'End here'}
      </button>
      {part && (
        <button className="chip" onClick={() => onChange(null)}>
          <Icon name="close" /> Stop repeating
        </button>
      )}
    </div>
  );
}

export function SoundPanel({ sound, onChange }: { sound: Sound; onChange: (s: Sound) => void }) {
  return (
    <div className="watch-panel chip-row">
      {BOOSTS.map((b) => (
        <button key={b} className={`chip${sound.boost === b ? ' selected' : ''}`} aria-pressed={sound.boost === b} onClick={() => onChange({ ...sound, boost: b })}>
          {b === 1 ? 'Normal' : `${b * 100}%`}
        </button>
      ))}
      <button className={`chip${sound.even ? ' selected' : ''}`} aria-pressed={sound.even} onClick={() => onChange({ ...sound, even: !sound.even })} title="Quiet voices louder, loud music quieter">
        <Icon name="record_voice_over" /> Clear voices
      </button>
    </div>
  );
}

export function PicturePanel({ picture, onChange }: { picture: Picture; onChange: (p: Picture) => void }) {
  const { glow } = useSettings();
  const slider = (key: 'brightness' | 'contrast' | 'color', label: string) => (
    <label className="picture-row">
      <span>{label}</span>
      <input type="range" min={50} max={200} step={5} value={picture[key]} onChange={(e) => onChange({ ...picture, [key]: Number(e.target.value) })} />
      <span className="muted small-text">{picture[key]}%</span>
    </label>
  );
  return (
    <div className="watch-panel">
      {slider('brightness', 'Brightness')}
      {slider('contrast', 'Contrast')}
      {slider('color', 'Color')}
      <div className="chip-row">
        <button className={`chip${picture.fill ? ' selected' : ''}`} aria-pressed={picture.fill} onClick={() => onChange({ ...picture, fill: !picture.fill })} title="Cuts off what sticks out">
          <Icon name="aspect_ratio" /> No black bars
        </button>
        <button className={`chip${glow ? ' selected' : ''}`} aria-pressed={glow} onClick={() => setSettings({ glow: !glow })} title="The video's colors, softly around it">
          <Icon name="blur_on" /> Glow around it
        </button>
        <button className="chip" disabled={isPlain(picture)} onClick={() => onChange(PLAIN_PICTURE)}>
          <Icon name="restart_alt" /> Reset
        </button>
      </div>
    </div>
  );
}
