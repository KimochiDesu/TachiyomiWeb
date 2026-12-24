// The release calendar as a file, for the calendar app on your phone.
export interface CalendarEvent {
  /** the same each time, so saving it again changes the event instead of adding another */
  id: string;
  title: string;
  /** a moment, or the start of a day */
  at: number;
  allDay: boolean;
  note?: string;
}
const pad = (n: number) => String(n).padStart(2, '0');
const day = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
const words = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
/** Calendars take at most 75 bytes a line; the rest goes on the next, after a space. */
const fold = (line: string) => {
  const out: string[] = [];
  let cur = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 73) {
      out.push(cur);
      cur = '';
      size = 0;
    }
    cur += ch;
    size += n;
  }
  return [...out, cur].join('\r\n ');
};
/** An .ics file, which every calendar app opens. */
export function toIcs(events: CalendarEvent[], now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tachiyomi Web//Release calendar//EN', 'X-WR-CALNAME:Tachiyomi Web'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${words(e.id)}@tachiyomi-web`, `DTSTAMP:${utc(now)}`, `SUMMARY:${words(e.title)}`);
    if (e.allDay) lines.push(`DTSTART;VALUE=DATE:${day(e.at)}`, `DTEND;VALUE=DATE:${day(e.at + 36 * 3600e3)}`, 'TRANSP:TRANSPARENT');
    else lines.push(`DTSTART:${utc(e.at)}`, `DTEND:${utc(e.at + 25 * 60e3)}`);
    if (e.note) lines.push(`DESCRIPTION:${words(e.note)}`);
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
