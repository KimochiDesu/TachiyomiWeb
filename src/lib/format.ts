import { getSettings } from '../settings';

const DAY = 864e5;

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function formatDate(t: number): string {
  if (!t) return '';
  const { relativeTime, dateFormat } = getSettings();
  if (relativeTime) {
    const days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    if (days > 1 && days < 7) return `${days} days ago`;
  }
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  switch (dateFormat) {
    case 'iso':
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    case 'dmy':
      return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
    case 'mdy':
      return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`;
    default:
      return d.toLocaleDateString();
  }
}

export function formatTime(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function dayKey(t: number) {
  return startOfDay(t);
}

export function formatDuration(ms: number) {
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  parts.push(`${mm}m`);
  return parts.join(' ');
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

export function chapterNumberText(n: number) {
  if (n < 0) return '?';
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}

const FACES = ['(･o･;)', 'Σ(ಠ_ಠ)', 'ಥ_ಥ', '(˘･_･˘)', '(；￣Д￣)', '(･Д･。', '( ˘･з･)', '(╥﹏╥)', '¯\\_(ツ)_/¯'];
export function randomFace(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0;
  return FACES[Math.abs(h) % FACES.length];
}
