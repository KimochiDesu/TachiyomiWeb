// Statistics → "Your year": a year of reading and watching, and a picture of it to save or send in Social.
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
import { busiestMonth, countText, loadWrapped, MONTHS, wrappedPicture, wrappedYears, type TopSeries, type Wrapped as Data } from '../lib/wrapped';

export default function Wrapped() {
  useLoadSocial();
  const social = useSocial();
  const [params, setParams] = useSearchParams();
  const [years, setYears] = useState<number[]>([]);
  const year = Number(params.get('year')) || new Date().getFullYear();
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
    loadWrapped(year).then(
      (d) => live && setData(d),
      (e) => live && setError(errorMessage(e)),
    );
    return () => {
      live = false;
    };
  }, [year]);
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
  const month = data && busiestMonth(data);

  return (
    <div className="no-nav-page">
      <TopBar back title={`Your ${year}`} />
      <div className="narrow wrapped">
        {years.length > 1 && (
          <div className="wrapped-years">
            {years.map((y) => (
              <button key={y} className={`chip${y === year ? ' selected' : ''}`} aria-pressed={y === year} onClick={() => setParams({ year: String(y) }, { replace: true })}>
                {y}
              </button>
            ))}
          </div>
        )}
        {error ? (
          <Empty message={error} />
        ) : !data ? (
          <Spinner />
        ) : empty ? (
          <Empty message={`Nothing read or watched in ${year} yet`} />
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
            <Months months={data.months} />
            <p className="muted small-text wrapped-line">
              {month !== null && <>Your busiest month was {new Date(year, month, 1).toLocaleDateString([], { month: 'long' })}. </>}
              {data.genres.length > 0 && <>Your top genres: {data.genres.join(', ')}.</>}
            </p>
            <Top title="Top manga" list={data.manga} hidden={hidden} toggle={toggle} />
            <Top title="Top anime" list={data.anime} hidden={hidden} toggle={toggle} />
            <div className="list-header">Share it</div>
            <div className="wrapped-share">
              {picture ? (
                <img src={picture.url} alt={`Your ${year} as a picture`} />
              ) : (
                <div className="wrapped-wait">
                  <Spinner />
                </div>
              )}
              <div>
                <p className="muted small-text">Whoever gets this picture sees the series in it. Tap the eye next to a series above to leave it out.</p>
                <div className="wrapped-actions">
                  {picture && (
                    <a className="btn tonal" href={picture.url} download={`my-${year}.png`}>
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
            <p className="muted small-text wrapped-line">From the history on this device. Each chapter or episode counts once, in the year you last opened it.</p>
          </>
        )}
      </div>
      {sharing && picture && (
        <ShareDialog
          items={[]}
          onClose={() => setSharing(false)}
          invite={{
            title: `Send your ${year}`,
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

function Months({ months }: { months: number[] }) {
  const max = Math.max(1, ...months);
  return (
    <div className="wrapped-months" role="img" aria-label={`Chapters and episodes per month: ${months.map((n, i) => `${MONTHS[i]} ${n}`).join(', ')}`}>
      {months.map((n, i) => (
        <div key={i} title={`${MONTHS[i]}: ${n}`}>
          <span className="bar-box">
            <span className={`bar${n ? '' : ' none'}`} style={n ? { height: `${Math.max(4, (n / max) * 100)}%` } : undefined} />
          </span>
          <span className="month">{MONTHS[i]}</span>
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
