// Trackers on the website: linking a series or anime to AniList / MyAnimeList, and their settings.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, toast } from '../lib/store';
import {
  finishTracker,
  getTrackLinks,
  linkTracker,
  loadTrackers,
  searchTracker,
  setTrackerClients,
  signInTracker,
  signOutTracker,
  trackerStore,
  unlinkTracker,
  updateTrack,
  type TrackKind,
  type TrackLink,
  type TrackLinks,
  type TrackResult,
  type TrackService,
  type TrackStatus,
} from '../lib/tracking';
import { Dialog, Icon, IconButton, Spinner } from './ui';

const SERVICES: TrackService[] = ['anilist', 'mal'];
const STATUS: Record<TrackKind, Record<TrackStatus, string>> = {
  manga: { current: 'Reading', completed: 'Completed', paused: 'On hold', dropped: 'Dropped', planning: 'Plan to read' },
  anime: { current: 'Watching', completed: 'Completed', paused: 'On hold', dropped: 'Dropped', planning: 'Plan to watch' },
};

export function TrackingDialog({ kind, id, title, onClose }: { kind: TrackKind; id: string; title: string; onClose: () => void }) {
  const nav = useNavigate();
  const state = trackerStore.use();
  const [links, setLinks] = useState<TrackLinks | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([loadTrackers(), getTrackLinks(kind, id)]).then(
      ([, l]) => setLinks(l),
      (e) => setError(errorMessage(e)),
    );
  }, [kind, id]);
  const usable = state ? SERVICES.filter((s) => state.services[s].user) : [];
  return (
    <Dialog title="Tracking" flush onClose={onClose} actions={<button className="btn text" onClick={onClose}>Done</button>}>
      {error ? (
        <p className="error-text" style={{ padding: '0 24px' }}>{error}</p>
      ) : !state || !links ? (
        <div className="center" style={{ padding: 24 }}>
          <Spinner />
        </div>
      ) : usable.length ? (
        usable.map((s) => <TrackerSection key={s} service={s} name={state.services[s].name} problem={state.services[s].error} kind={kind} id={id} title={title} link={links[s]} onLinks={setLinks} />)
      ) : (
        <div style={{ padding: '0 24px 8px' }}>
          <p className="muted">Sign in to AniList or MyAnimeList once. After that, what you {kind === 'anime' ? 'watch' : 'read'} here updates your list there.</p>
          <button className="btn tonal" onClick={() => nav('/more/settings/tracking')}>
            Set up tracking
          </button>
        </div>
      )}
    </Dialog>
  );
}

function TrackerSection({
  service,
  name,
  problem,
  kind,
  id,
  title,
  link,
  onLinks,
}: {
  service: TrackService;
  name: string;
  problem: string | null;
  kind: TrackKind;
  id: string;
  title: string;
  link?: TrackLink;
  onLinks: (l: TrackLinks) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(title);
  const [results, setResults] = useState<TrackResult[] | null>(null);
  const run = async (work: Promise<TrackLinks>) => {
    setBusy(true);
    try {
      onLinks(await work);
      setResults(null);
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const search = async () => {
    setBusy(true);
    try {
      setResults(await searchTracker(service, kind, q.trim()));
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const unit = kind === 'anime' ? 'Episode' : 'Chapter';
  return (
    <section aria-label={name}>
      <div className="list-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1 }}>{name}</span>
        {busy && <Spinner small />}
      </div>
      {(link?.error ?? problem) && (
        <p className="error-text" style={{ margin: 0, padding: '0 24px 8px' }}>
          {link?.error ?? problem}
        </p>
      )}
      {link ? (
        <>
          <div className="row" style={{ cursor: 'default' }}>
            <div className="body">
              <a className="primary-text source-link" style={{ whiteSpace: 'normal' }} href={link.url} target="_blank" rel="noopener">
                {link.title}
              </a>
            </div>
            <IconButton icon="link_off" label={`Stop tracking on ${name}`} disabled={busy} onClick={() => run(unlinkTracker(service, kind, id))} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '0 24px 12px' }}>
            <select className="chip" aria-label="Status" disabled={busy} value={link.status} onChange={(e) => run(updateTrack(service, kind, id, { status: e.target.value as TrackStatus }))}>
              {(Object.keys(STATUS[kind]) as TrackStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS[kind][s]}
                </option>
              ))}
            </select>
            <label className="chip" style={{ gap: 6 }}>
              {unit}
              <input
                key={link.progress}
                type="number"
                min={0}
                aria-label={`${unit}s done`}
                disabled={busy}
                defaultValue={link.progress}
                style={{ width: 56, background: 'transparent', border: 0, color: 'inherit', font: 'inherit' }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={(e) => {
                  const n = Math.floor(Number(e.target.value));
                  if (e.target.value !== '' && n >= 0 && n !== link.progress) run(updateTrack(service, kind, id, { progress: n }));
                }}
              />
              {link.total ? `of ${link.total}` : ''}
            </label>
            <select className="chip" aria-label="Score" disabled={busy} value={link.score} onChange={(e) => run(updateTrack(service, kind, id, { score: Number(e.target.value) }))}>
              <option value={0}>No score</option>
              {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  ★ {n}
                </option>
              ))}
            </select>
          </div>
        </>
      ) : (
        <>
          <form
            style={{ display: 'flex', gap: 8, padding: '0 24px 8px' }}
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <input className="textfield" style={{ flex: 1, minWidth: 0 }} aria-label={`Search ${name}`} value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn tonal" disabled={busy || !q.trim()}>
              Search
            </button>
          </form>
          {results?.length === 0 && <p className="muted" style={{ padding: '0 24px' }}>Nothing found. Try another title.</p>}
          {results?.map((r) => (
            <div key={r.id} className="row" onClick={() => !busy && run(linkTracker(service, kind, id, r.id))}>
              {r.cover ? <img src={r.cover} alt="" loading="lazy" referrerPolicy="no-referrer" style={{ width: 40, height: 56, objectFit: 'cover', borderRadius: 6 }} /> : <Icon name="image" className="lead" />}
              <div className="body">
                <div className="primary-text" style={{ whiteSpace: 'normal' }}>
                  {r.title}
                </div>
                <div className="secondary-text">{[r.format, r.year, r.total ? `${r.total} ${unit.toLowerCase()}s` : ''].filter(Boolean).join(' · ')}</div>
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

const SETUP: Record<TrackService, { page: string; steps: string }> = {
  anilist: { page: 'https://anilist.co/settings/developer', steps: 'Choose “Create New Client”, give it any name and paste the redirect address below. Then copy its ID (a number) here.' },
  mal: { page: 'https://myanimelist.net/apiconfig', steps: 'Choose “Create ID”, set App Type to “other” (with “web” signing in fails) and paste the redirect address below. Then copy its Client ID here.' },
};

/** Settings → Tracking. */
export function TrackingSettings() {
  const state = trackerStore.use();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<TrackService | null>(null);
  const [setup, setSetup] = useState<TrackService | null>(null);
  const nav = useNavigate();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // a sign-in can be finished only once
    started.current = true;
    const back = finishTracker();
    if (!back) return void loadTrackers().catch((e) => setError(errorMessage(e)));
    back.then(
      () => toast('Signed in'),
      (e) => {
        toast(errorMessage(e), undefined, 8000);
        loadTrackers().catch((x) => setError(errorMessage(x)));
      },
    );
  }, []);
  if (error) return <p className="section error-text">{error}</p>;
  if (!state) return <Spinner />;
  return (
    <>
      <p className="section muted" style={{ lineHeight: 1.5 }}>
        Sign in, then open a series or anime and choose Tracking to link it. From then on, chapters you read and episodes you watch update your list, from this website and from the app. Progress there only goes
        up by itself.
      </p>
      {SERVICES.map((s) => {
        const t = state.services[s];
        return (
          <div key={s} className="row" style={{ cursor: 'default' }}>
            <Icon name={t.user ? 'check_circle' : 'sync'} className="lead" style={{ color: 'var(--primary)' }} />
            <div className="body">
              <div className="primary-text">{t.name}</div>
              <div className={`secondary-text wrap${t.error ? ' error-text' : ''}`}>
                {t.error ?? (t.user ? `Signed in as ${t.user}` : t.configured ? 'Not signed in' : state.admin ? 'Needs setting up once for this server' : 'An admin has to set this up first')}
              </div>
            </div>
            {state.admin && <IconButton icon="tune" label={`Set up ${t.name}`} onClick={() => setSetup(s)} />}
            {t.configured && (!t.user || t.error) && (
              <button
                className="btn small tonal"
                disabled={!!busy}
                onClick={() => {
                  setBusy(s);
                  signInTracker(s).catch((e) => (setBusy(null), toast(errorMessage(e))));
                }}
              >
                Sign in
              </button>
            )}
            {t.user && (
              <button className="btn small text" onClick={() => signOutTracker(s).then(() => toast(`Signed out of ${t.name}`), (e) => toast(errorMessage(e)))}>
                Sign out
              </button>
            )}
          </div>
        );
      })}
      {SERVICES.some((s) => state.services[s].user) && (
        <button className="row" onClick={() => nav('/more/import-list')}>
          <Icon name="playlist_add" className="lead" />
          <div className="body">
            <div className="primary-text">Import your list</div>
            <div className="secondary-text wrap">Adds the series on it to your library, with what you've read or watched, and links them</div>
          </div>
        </button>
      )}
      {setup && <SetupDialog service={setup} name={state.services[setup].name} current={state.services[setup].clientId ?? ''} redirect={location.origin + state.callback} onClose={() => setSetup(null)} />}
    </>
  );
}

function SetupDialog({ service, name, current, redirect, onClose }: { service: TrackService; name: string; current: string; redirect: string; onClose: () => void }) {
  const [id, setId] = useState(current);
  const [error, setError] = useState('');
  const save = () =>
    setTrackerClients({ [service]: id }).then(
      () => (toast(id.trim() ? `${name} is ready: everyone here can sign in` : `${name} turned off`), onClose()),
      (e) => setError(errorMessage(e)),
    );
  return (
    <Dialog
      title={`Set up ${name}`}
      onClose={onClose}
      actions={
        <>
          <button className="btn text" onClick={onClose}>
            Cancel
          </button>
          <button className="btn text" disabled={id.trim() === current} onClick={save}>
            Save
          </button>
        </>
      }
    >
      <p style={{ lineHeight: 1.5 }}>
        Open{' '}
        <a href={SETUP[service].page} target="_blank" rel="noopener">
          {name}’s developer page
        </a>{' '}
        with your own account. {SETUP[service].steps}
      </p>
      <div className="field-label">Redirect address</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 12 }}>
        <code style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', userSelect: 'all' }}>{redirect}</code>
        <IconButton icon="content_copy" label="Copy address" onClick={() => navigator.clipboard.writeText(redirect).then(() => toast('Copied'), () => {})} />
      </div>
      <label className="field-label" htmlFor="track-client">
        Client ID
      </label>
      <input id="track-client" className="textfield" style={{ width: '100%' }} autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} />
      {error && <div className="error-text">{error}</div>}
      <p className="muted small-text">It isn’t a secret: no password or client secret is needed.</p>
    </Dialog>
  );
}
