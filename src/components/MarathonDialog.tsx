// "When would I be done?": the rest of a show in one go, or some every evening.
import { useState } from 'react';
import type { Episode } from '../db';
import { formatDuration, formatTime } from '../lib/format';
import { evenings, marathonMs } from '../lib/marathon';
import { paceOf } from '../lib/timeLeft';
import { SwitchRow } from '../screens/Library';
import { Dialog, Icon } from './ui';

export function MarathonDialog({ episodes, onClose }: { episodes: Episode[]; onClose: () => void }) {
  const left = episodes.filter((e) => !e.seen).length || episodes.length;
  // as long as those you watched, else the usual 24 minutes
  const seconds = paceOf([], episodes.filter((e) => e.totalSeconds > 0).map((e) => e.totalSeconds)) || 24 * 60;
  const [count, setCount] = useState(left);
  const [speed, setSpeed] = useState(1);
  const [skip, setSkip] = useState(true);
  const [breaks, setBreaks] = useState(true);
  const [hours, setHours] = useState(2);
  const plan = { episodes: count, seconds, speed, skip, breaks };
  const ms = marathonMs(plan);
  const end = new Date(Date.now() + ms);
  const today = end.toDateString() === new Date().toDateString();
  const night = evenings(plan, hours);
  const last = new Date(Date.now() + (night.days - 1) * 864e5);
  return (
    <Dialog
      title="When would I be done?"
      onClose={onClose}
      actions={
        <button className="btn text" onClick={onClose}>
          Close
        </button>
      }
    >
      <label className="field-label" style={{ marginTop: 0 }}>
        {count} episode{count === 1 ? '' : 's'} of about {Math.round(seconds / 60)} minutes
        <input type="range" min={1} max={left} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ width: '100%' }} />
      </label>
      <div className="marathon" aria-live="polite">
        <div>
          <Icon name="flag" />
          <span className="muted small-text">All in one go, from now</span>
          <b>
            {today ? '' : `${end.toLocaleDateString([], { weekday: 'long', ...(ms > 6 * 864e5 && { day: 'numeric', month: 'long' }) })}, `}
            {formatTime(end.getTime())}
          </b>
          <span className="muted small-text">{formatDuration(ms)}</span>
        </div>
        <div>
          <Icon name="bedtime" />
          <span className="muted small-text">{hours} hour{hours === 1 ? '' : 's'} an evening</span>
          <b>{!night.each ? 'Too short for one' : night.days === 1 ? 'This evening' : last.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</b>
          {night.each > 0 && (
            <span className="muted small-text">
              {night.each} episode{night.each === 1 ? '' : 's'} each, {night.days} evening{night.days === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </div>
      <div className="field-label">Hours an evening</div>
      <div className="chips">
        {[1, 2, 3, 4].map((h) => (
          <button key={h} className={`chip${h === hours ? ' selected' : ''}`} aria-pressed={h === hours} onClick={() => setHours(h)}>
            {h}
          </button>
        ))}
      </div>
      <div className="field-label">Speed</div>
      <div className="chips">
        {[1, 1.25, 1.5, 2].map((v) => (
          <button key={v} className={`chip${v === speed ? ' selected' : ''}`} aria-pressed={v === speed} onClick={() => setSpeed(v)}>
            {v}×
          </button>
        ))}
      </div>
      <SwitchRow label="Without openings and endings" value={skip} onChange={setSkip} />
      <SwitchRow label="A break of 10 minutes after every 3" value={breaks} onChange={setBreaks} />
    </Dialog>
  );
}
