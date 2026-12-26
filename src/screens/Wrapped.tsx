// Statistics → "Your year" and "Your week" (?week=0, 1 the one before): a year or a week of reading and watching, and a picture of it to save or send in Social.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { ShareDialog } from '../components/ShareDialog';
import { Empty, Icon, IconButton, Spinner, TopBar } from '../components/ui';
import { animePath } from '../lib/anime';
import { formatDuration } from '../lib/format';
import { mangaPath } from '../lib/routes';
import { sendMessage, uploadImage, useLoadSocial, useSocial } from '../lib/social';
import { errorMessage, toast } from '../lib/store';
import { busiest, countText, loadWrapped, MONTHS, WEEKDAYS, wrappedPicture, wrappedYears, type TopSeries, type Wrapped as Data } from '../lib/wrapped';

export default function Wrapped() {
  useLoadSocial();
  const social = useSocial();
  const [params, setParams] = useSearchParams();
  const [years, setYears] = useState<number[]>([]);
  const week = params.has('week') ? Math.min(51, Math.max(0, Math.floor(Number(params.get('week')) || 0))) : null;
  const year = Number(params.get('year')) || new Date().getFullYear();
  const name = week === null ? String(year) : 'week';
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  // series left out of the picture (others see it)
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [picture, setPicture] = useState<{ blob: Blob; url: string } | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    wrappedYears().then(setYears, () => {});
  }, []);
  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    loadWrapped(week === null ? { year } : { week }).then(
      (d) => live && setData(d),
      (e) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [year, week]);
  const empty = !!data && !data.chapters && !data.episodes;
  useEffect(() => {
    if (!data || empty) return;
    let live = true;
    let url = '';
    wrappedPicture(data, hidden).then(
      (blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setPicture({ blob, url });
      },
      (e) => live && toast(errorMessage(e)),
    );
    // never the old picture while a series is being taken out of it
    return () => {
      live = false;
      setPicture(null);
      if (url) URL.revokeObjectURL(url);
    };
  }, [data, empty, hidden]);

  const toggle = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const most = data && busiest(data);
  const chips: [string, boolean, Record<string, string>][] =
    week === null ? years.map((y) => [String(y), y === year, { year: String(y) }]) : ['This week', 'Last week', '2 weeks ago', '3 weeks ago'].map((t, i) => [t, i === week, { week: String(i) }]);

  return (
    <div className="no-nav-page">
      <TopBar back title={`Your ${name}`} subtitle={week !== null && data ? `${date(data.from)} to ${date(data.from + 6.5 * 864e5)}` : undefined} />
      <div className="narrow wrapped">
        {chips.length > 1 && (
          <div className="wrapped-years">
            {chips.map(([t, on, to]) => (
              <button key={t} className={`chip${on ? ' selected' : ''}`} aria-pressed={on} onClick={() => setParams(to, { replace: true })}>
                {t}
              </button>
            ))}
          </div>
        )}
        {error ? (
          <Empty message={error} />
        ) : !data ? (
          <Spinner />
        ) : empty ? (
          <Empty message={week === null ? `Nothing read or watched in ${year} yet` : 'Nothing read or watched that week'} />
        ) : (
          <>
            <div className="wrapped-stats">
              <Big value={data.chapters.toLocaleString()} label={data.chapters === 1 ? 'chapter read' : 'chapters read'} />
              <Big value={data.episodes.toLocaleString()} label={data.episodes === 1 ? 'episode watched' : 'episodes watched'} />
              <Big value={formatDuration(data.readMs)} label="reading" />
              <Big value={formatDuration(data.watchMs)} label="watching" />
              <Big value={data.days.toLocaleString()} label={data.days === 1 ? 'day you read or watched' : 'days you read or watched'} />
              <Big value={data.streak.toLocaleString()} label={data.streak === 1 ? 'day, your longest streak' : 'days, your longest streak'} />
            </div>
            <Bars bars={data.bars} names={week === null ? MONTHS : WEEKDAYS} />
            <p className="muted small-text wrapped-line">
              {most !== null &&
                (week === null ? (
                  <>Your busiest month was {new Date(year, most, 1).toLocaleDateString([], { month: 'long' })}. </>
                ) : (
                  <>Your busiest day was {new Date(2024, 0, 1 + most).toLocaleDateString([], { weekday: 'long' })}. </>
                ))}
              {data.genres.length > 0 && <>Your top genres: {data.genres.join(', ')}.</>}
            </p>
            <Top title="Top manga" list={data.manga} hidden={hidden} toggle={toggle} />
            <Top title="Top anime" list={data.anime} hidden={hidden} toggle={toggle} />
            <div className="list-header">Share it</div>
            <div className="wrapped-share">
              {picture ? (
                <img src={picture.url} alt={`Your ${name} as a picture`} />
              ) : (
                <div className="wrapped-wait">
                  <Spinner />
                </div>
              )}
              <div>
                <p className="muted small-text">Whoever gets this picture sees the series in it. Tap the eye next to a series above to leave it out.</p>
                <div className="wrapped-actions">
                  {picture && (
                    <a className="btn tonal" href={picture.url} download={`my-${name}.png`}>
                      <Icon name="download" /> Save
                    </a>
                  )}
                  {social.available && (
                    <button className="btn filled" disabled={!picture} onClick={() => setSharing(true)}>
                      <Icon name="send" /> Send in Social
                    </button>
                  )}
                </div>
              </div>
            </div>
            <p className="muted small-text wrapped-line">From the history on this device. Each chapter or episode counts once, in the {week === null ? 'year' : 'week'} you last opened it.</p>
          </>
        )}
      </div>
      {sharing && picture && (
        <ShareDialog
          items={[]}
          onClose={() => setSharing(false)}
          invite={{
            title: `Send your ${name}`,
            action: 'Send',
            everyone: true,
            placeholder: 'Add a message (optional)',
            send: async (to, note) => {
              // a picture belongs to one conversation, so each gets its own
              for (const id of to) await sendMessage(id, note, await uploadImage(picture.blob));
              toast('Sent: it’s in your chat');
            },
          }}
        />
      )}
    </div>
  );
}

function Big({ value, label }: { value: string; label: string }) {
  return (
    <div className="wrapped-stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

const date = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long' });

function Bars({ bars, names }: { bars: number[]; names: string[] }) {
  const max = Math.max(1, ...bars);
  return (
    <div className="wrapped-months" role="img" aria-label={`Chapters and episodes: ${bars.map((n, i) => `${names[i]} ${n}`).join(', ')}`}>
      {bars.map((n, i) => (
        <div key={i} title={`${names[i]}: ${n}`}>
          <span className="bar-box">
            <span className={`bar${n ? '' : ' none'}`} style={n ? { height: `${Math.max(4, (n / max) * 100)}%` } : undefined} />
          </span>
          <span className="month">{names[i]}</span>
        </div>
      ))}
    </div>
  );
}

function Top({ title, list, hidden, toggle }: { title: string; list: TopSeries[]; hidden: Set<string>; toggle: (id: string) => void }) {
  const nav = useNavigate();
  if (!list.length) return null;
  return (
    <div className="list">
      <div className="list-header">{title}</div>
      {list.map((s, i) => {
        const off = hidden.has(s.id);
        return (
          <div key={s.id} className="row" onClick={() => nav(s.kind === 'anime' ? animePath(s.id) : mangaPath(s.id))}>
            <span className="wrapped-rank">{i + 1}</span>
            <Cover src={s.cover} className="thumb cover" />
            <div className="body">
              <div className="primary-text">{s.title}</div>
              <div className="secondary-text">
                {countText(s)}
                {s.ms >= 60_000 && ` · ${formatDuration(s.ms)}`}
              </div>
            </div>
            <span onClick={(e) => e.stopPropagation()}>
              <IconButton
                icon={off ? 'visibility_off' : 'visibility'}
                label={off ? `Put ${s.title} back in the picture` : `Leave ${s.title} out of the picture`}
                onClick={() => toggle(s.id)}
              />
            </span>
          </div>
        );
      })}
    </div>
  );
}
