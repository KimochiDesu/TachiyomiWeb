// Release calendar: when the series in the library will likely have something new (src/lib/calendar.ts).
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, Icon, IconButton, Spinner, TopBar } from '../components/ui';
import { animePath } from '../lib/anime';
import { CharacterDialog, useInLibrary } from '../components/SeriesExtras';
import { getBirthdays, inText, type Birthday } from '../lib/anilist';
import { DAY, intervalText, loadUpcoming, releaseDays, startOfDay, type Upcoming } from '../lib/calendar';
import { downloadBlob } from '../lib/backup';
import { toIcs, type CalendarEvent } from '../lib/ics';
import { toast } from '../lib/store';
import { chapterNumberText, formatDate } from '../lib/format';
import { mangaPath } from '../lib/routes';

type Kind = 'all' | 'manga' | 'anime';
const LIST_DAYS = 14;

function monthStart(t: number, add = 0) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() + add, 1).getTime();
}

/** Characters of your series whose birthday it is. */
export function Birthdays() {
  const nav = useNavigate();
  const [all, setAll] = useState<Birthday[]>([]);
  const [open, setOpen] = useState<Birthday | null>(null);
  const inLibrary = useInLibrary();
  // nothing to show without AniList
  useEffect(() => void getBirthdays().then(setAll, () => {}), []);
  const mine = all.flatMap((b) => {
    const from = b.in.find((x) => inLibrary(x));
    return from ? [{ b, from: from.title }] : [];
  });
  if (!mine.length) return null;
  return (
    <>
      <div className="list-header muted">Birthdays today</div>
      <ul className="cast" aria-label="Birthdays today">
        {mine.map(({ b, from }) => (
          <li key={b.id}>
            <button type="button" className="cast-pictures" aria-label={`About ${b.name}`} onClick={() => setOpen(b)}>
              {b.image ? <img src={b.image} alt="" loading="lazy" /> : <span className="cast-none" />}
              <Icon name="cake" className="cast-cake" />
            </button>
            <b>{b.name}</b>
            <span className="small-text muted">{from}</span>
          </li>
        ))}
      </ul>
      {open && <CharacterDialog id={open.id} name={open.name} onClose={() => setOpen(null)} onGo={(to) => nav(to)} />}
    </>
  );
}

export default function Calendar() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const kind = (params.get('kind') as Kind) || 'all';
  const [all, setAll] = useState<Upcoming[] | null>(null);
  const [month, setMonth] = useState(0); // months from this one
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    loadUpcoming().then(setAll, () => setAll([]));
  }, []);

  const today = startOfDay(Date.now());
  const list = useMemo(() => (all ?? []).filter((u) => kind === 'all' || u.kind === kind), [all, kind]);
  const late = list.filter((u) => !u.exact && u.last + u.interval * DAY < today).sort((a, b) => a.last + a.interval * DAY - (b.last + b.interval * DAY));

  // the month shown: its days, and what's expected on each
  const first = monthStart(today, month);
  const next = monthStart(today, month + 1);
  const byDay = useMemo(() => {
    const m = new Map<number, Upcoming[]>();
    const from = Math.max(first, today);
    const to = Math.max(next - 1, today + LIST_DAYS * DAY);
    for (const u of list) for (const d of releaseDays(u, from, to)) m.set(d, [...(m.get(d) ?? []), u]);
    return m;
  }, [list, first, next, today]);
  const lead = (new Date(first).getDay() + 6) % 7; // Monday first
  const cells: (number | null)[] = [...Array(lead).fill(null)];
  for (let t = first; t < next; t = startOfDay(t + DAY * 1.5)) cells.push(t);

  const shownDays =
    picked !== null
      ? [picked]
      : Array.from({ length: LIST_DAYS }, (_, i) => startOfDay(today + i * DAY + DAY / 2)).filter((d) => byDay.has(d));
  const open = (u: Upcoming) => nav(u.kind === 'anime' ? animePath(u.id) : mangaPath(u.id));
  const hasAnime = (all ?? []).some((u) => u.kind === 'anime');
  const what = (u: Upcoming) => (u.kind === 'anime' ? 'Episode' : 'Chapter');
  const nextNumber = (u: Upcoming, k = 1) => (u.lastNumber >= 0 && Number.isFinite(u.lastNumber) ? ` ${chapterNumberText(Math.floor(u.lastNumber) + k)}` : '');

  const airs = (u: Upcoming, day: number) => u.exact?.find((x) => startOfDay(x.at) === day);

  /** The next four weeks, for the calendar app on a phone or computer. */
  const save = () => {
    const events = list.flatMap((u) =>
      releaseDays(u, today, today + 28 * DAY).map((d): CalendarEvent => {
        const x = airs(u, d);
        const from = u.exact?.[u.exact.length - 1];
        const n = x?.episode ?? (from ? from.episode + Math.round((d - startOfDay(from.at)) / (u.interval * DAY)) : u.lastNumber >= 0 ? Math.floor(u.lastNumber) + Math.max(1, Math.round((d - u.last) / (u.interval * DAY))) : null);
        return {
          id: `${u.kind}-${u.id}-${n ?? d}`,
          title: `${u.title}: ${what(u).toLowerCase()}${n === null ? '' : ` ${n}`}${x ? '' : ' (probably)'}`,
          at: x?.at ?? d,
          allDay: !x,
          note: x ? 'When it airs in Japan. Sources usually have it a little later.' : 'A guess from past release dates.',
        };
      }),
    );
    if (!events.length) return toast('Nothing expected in the next four weeks');
    downloadBlob(new Blob([toIcs(events)], { type: 'text/calendar' }), 'tachiyomi-web-releases.ics');
    toast(`${events.length} dates saved: open the file to add them to your calendar`, undefined, 6000);
  };

  const row = (u: Upcoming, sub: string, sure = false) => (
    <div key={`${u.kind}-${u.id}`} className="row" onClick={() => open(u)}>
      <Cover src={u.cover} className="thumb cover" />
      <div className="body">
        <div className="primary-text">{u.title}</div>
        <div className="secondary-text">{sub}</div>
      </div>
      {sure && <Icon name="schedule" style={{ color: 'var(--primary)' }} />}
      <Icon name={u.kind === 'anime' ? 'movie' : 'menu_book'} className="muted" />
    </div>
  );

  return (
    <div className="no-nav-page">
      <TopBar back backTo="/updates" title="Release calendar" subtitle="Exact times for anime, a guess for the rest" actions={list.length > 0 && <IconButton icon="event_available" label="Save for my calendar app" onClick={save} />} />
      {hasAnime && (
        <div className="chip-row">
          {(['all', 'manga', 'anime'] as Kind[]).map((k) => (
            <button key={k} className={`chip${k === kind ? ' selected' : ''}`} onClick={() => (setParams(k === 'all' ? {} : { kind: k }, { replace: true }), setPicked(null))}>
              {k === 'all' ? 'All' : k === 'manga' ? 'Manga' : 'Anime'}
            </button>
          ))}
        </div>
      )}
      {!all ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Empty message="Nothing to show yet">
          <p className="small-text muted" style={{ maxWidth: 360, textAlign: 'center' }}>
            Series that are still coming out show up here once they have a few dated releases. Finished series and ones on hiatus are left out.
          </p>
        </Empty>
      ) : (
        <div className="narrow">
          <div className="calendar">
            <div className="calendar-head">
              <IconButton icon="chevron_left" label="Previous month" disabled={month <= 0} onClick={() => (setMonth(month - 1), setPicked(null))} />
              <div className="calendar-title">{new Date(first).toLocaleDateString([], { month: 'long', year: 'numeric' })}</div>
              <IconButton icon="chevron_right" label="Next month" disabled={month >= 2} onClick={() => (setMonth(month + 1), setPicked(null))} />
            </div>
            <div className="calendar-grid">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                <div key={d} className="calendar-weekday">
                  {d}
                </div>
              ))}
              {cells.map((t, i) => {
                if (t === null) return <div key={`e${i}`} />;
                const n = byDay.get(t)?.length ?? 0;
                const cls = ['calendar-day', t === today && 'today', t < today && 'past', t === picked && 'picked', n > 0 && 'has'].filter(Boolean).join(' ');
                return (
                  <button key={t} className={cls} disabled={t < today} onClick={() => setPicked(t === picked ? null : t)} aria-label={`${formatDate(t)}: ${n} expected`}>
                    <span>{new Date(t).getDate()}</span>
                    {n > 0 && <span className="calendar-dots">{n > 3 ? `${n}` : '•'.repeat(n)}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {picked === null && <Birthdays />}
          {picked === null && late.length > 0 && (
            <>
              <div className="list-header muted">Late</div>
              {late.map((u) => row(u, `${what(u)}${nextNumber(u)} expected ${formatDate(u.last + u.interval * DAY)} · usually ${intervalText(u.interval)}`))}
            </>
          )}
          {shownDays.length === 0 && (
            <p className="section muted small-text">{picked !== null ? 'Nothing expected that day.' : `Nothing expected in the next ${LIST_DAYS} days.`}</p>
          )}
          {shownDays.map((d) => (
            <div key={d}>
              <div className="list-header muted">{d === today ? 'Today' : d === today + DAY || startOfDay(today + DAY * 1.5) === d ? 'Tomorrow' : new Date(d).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}</div>
              {/* what has a time first, in its order */}
              {[...(byDay.get(d) ?? [])].sort((a, b) => (airs(a, d)?.at ?? Infinity) - (airs(b, d)?.at ?? Infinity)).map((u) => {
                const x = airs(u, d);
                if (x) return row(u, `Episode ${x.episode} · ${x.at > Date.now() ? 'airs' : 'aired'} at ${new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, ${inText(x.at)}`, true);
                if (u.exact) return row(u, `Episode ${u.exact[u.exact.length - 1].episode + Math.round((d - startOfDay(u.exact[u.exact.length - 1].at)) / (u.interval * DAY))} · probably`);
                const k = Math.max(1, Math.round((d - u.last) / (u.interval * DAY)));
                return row(u, `${what(u)}${nextNumber(u, k)} · usually ${intervalText(u.interval)}, last ${formatDate(u.last)}`);
              })}
            </div>
          ))}
          <p className="section muted small-text">
            A clock marks anime whose time AniList knows (when it airs in Japan; sources usually have it a little later). The rest is a guess from past release dates ({list.length} series in all). Finished series, ones on hiatus and ones that haven't come out for a long time aren't shown.
          </p>
        </div>
      )}
    </div>
  );
}
