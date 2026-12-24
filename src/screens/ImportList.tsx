// Import your AniList or MyAnimeList list (Settings → Tracking): choose what to bring, look everything up on one source,
// check what was found, then add it.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cover } from '../components/manga';
import { CheckRow, Empty, Icon, IconButton, Spinner, Tabs, TopBar } from '../components/ui';
import { addEntry, findEntry, libraryTitles, type Found } from '../lib/importList';
import { errorMessage, toast } from '../lib/store';
import { loadTrackers, trackerList, trackerStore, type TrackKind, type TrackListEntry, type TrackService, type TrackStatus } from '../lib/tracking';
import { getEnabledSources, sourceName } from '../sources';
import { animeSourceName, animeSources } from '../sources/anime';

const LABEL: Record<TrackStatus, (k: TrackKind) => string> = {
  current: (k) => (k === 'anime' ? 'Watching' : 'Reading'),
  planning: (k) => (k === 'anime' ? 'Plan to watch' : 'Plan to read'),
  paused: () => 'On hold',
  completed: () => 'Completed',
  dropped: () => 'Dropped',
};
const STATUSES = Object.keys(LABEL) as TrackStatus[];
/** state: waiting, looking, adding: under way; found, missing, failed: looked up; added: done */
type Row = { entry: TrackListEntry; state: 'waiting' | 'looking' | 'found' | 'missing' | 'failed' | 'adding' | 'added'; found?: Found; on: boolean; error?: string };

export default function ImportList() {
  const nav = useNavigate();
  const trackers = trackerStore.use();
  const [service, setService] = useState<TrackService | null>(null);
  const [kind, setKind] = useState<TrackKind>('manga');
  const [statuses, setStatuses] = useState<TrackStatus[]>(['current', 'planning', 'paused']);
  const [sourceId, setSourceId] = useState('');
  const [list, setList] = useState<TrackListEntry[] | null>(null);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [working, setWorking] = useState(false);
  // a new number stops the work under way
  const run = useRef(0);
  useEffect(() => () => void run.current++, []);
  useEffect(() => void (trackerStore.get() ?? loadTrackers().catch((e) => setError(errorMessage(e)))), []);

  const signedIn = trackers ? (Object.keys(trackers.services) as TrackService[]).filter((s) => trackers.services[s].user) : [];
  const from = service ?? signedIn[0];
  const sources = kind === 'anime' ? animeSources() : getEnabledSources().filter((s) => !s.isLocal);
  const source = sources.some((s) => s.id === sourceId) ? sourceId : (sources[0]?.id ?? '');
  const nameOf = (id: string) => (kind === 'anime' ? animeSourceName(id) : sourceName(id));

  useEffect(() => {
    if (!from) return;
    let live = true;
    setList(null);
    setError('');
    trackerList(from, kind).then((l) => live && setList(l), (e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [from, kind]);

  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...p } : r)));
  /** Does `work` for each index, two at a time: a source shouldn't get more at once. */
  const each = async (indexes: number[], work: (i: number) => Promise<void>) => {
    const me = ++run.current;
    const queue = [...indexes];
    setWorking(true);
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined && run.current === me; i = queue.shift()) await work(i);
    };
    await Promise.all([worker(), worker()]);
    if (run.current === me) setWorking(false);
  };
  const stop = () => {
    run.current++;
    setWorking(false);
  };

  const lookUp = async () => {
    const wanted = list!.filter((e) => statuses.includes(e.status)).map((entry): Row => ({ entry, state: 'waiting', on: false }));
    setRows(wanted);
    const library = await libraryTitles(kind);
    await each(wanted.map((_, i) => i), async (i) => {
      patch(i, { state: 'looking' });
      try {
        const found = await findEntry(kind, source, wanted[i].entry, library);
        patch(i, { state: found ? 'found' : 'missing', found, on: !!found });
      } catch (e) {
        patch(i, { state: 'failed', error: errorMessage(e) });
      }
    });
  };
  const add = async () => {
    const now = rows!;
    await each(now.flatMap((r, i) => (r.on && r.state === 'found' ? [i] : [])), async (i) => {
      patch(i, { state: 'adding' });
      try {
        await addEntry(from!, kind, source, now[i].entry, now[i].found!);
        patch(i, { state: 'added', on: false });
      } catch (e) {
        patch(i, { state: 'found', error: errorMessage(e) });
      }
    });
  };

  const counts = (s: TrackStatus) => list?.filter((e) => e.status === s).length ?? 0;
  const chosen = rows?.filter((r) => r.on && r.state === 'found').length ?? 0;
  const looked = rows?.filter((r) => r.state !== 'waiting' && r.state !== 'looking').length ?? 0;
  const added = rows?.filter((r) => r.state === 'added').length ?? 0;

  const note = (r: Row) => {
    const at = r.entry.progress ? `${kind === 'anime' ? 'episode' : 'chapter'} ${r.entry.progress}` : '';
    const what = {
      waiting: 'Waiting',
      looking: 'Looking it up…',
      missing: `Not on ${nameOf(source)} under that name`,
      failed: "Couldn't look it up",
      adding: 'Adding…',
      added: 'Added',
      found: r.found && 'existing' in r.found ? "In your library already: it's only linked" : `Found on ${nameOf(source)}`,
    }[r.state];
    return [what, LABEL[r.entry.status](kind), at, r.error].filter(Boolean).join(' · ');
  };

  return (
    <div className="no-nav-page">
      <TopBar back title="Import your list" />
      {!trackers ? (
        error ? <Empty message={error} /> : <Spinner />
      ) : !from ? (
        <Empty message="Sign in to AniList or MyAnimeList first, under Settings → Tracking." />
      ) : !rows ? (
        <div className="narrow" style={{ paddingBottom: 48 }}>
          {signedIn.length > 1 && <Tabs tabs={signedIn.map((s) => ({ value: s, label: trackers.services[s].name }))} value={from} onChange={setService} />}
          <Tabs tabs={[{ value: 'manga' as TrackKind, label: 'Manga' }, { value: 'anime' as TrackKind, label: 'Anime' }]} value={kind} onChange={setKind} />
          {error ? (
            <p className="section error-text">{error}</p>
          ) : !list ? (
            <Spinner />
          ) : !list.length ? (
            <Empty message={`Your ${trackers.services[from].name} ${kind} list is empty.`} />
          ) : (
            <>
              <div className="list-header">What to import</div>
              {STATUSES.map((s) => (
                <CheckRow key={s} label={`${LABEL[s](kind)} (${counts(s)})`} checked={statuses.includes(s)} onChange={(v) => setStatuses((x) => (v ? [...x, s] : x.filter((y) => y !== s)))} />
              ))}
              <div className="list-header">Source to add them from</div>
              <div style={{ padding: '0 16px' }}>
                {sources.length ? (
                  <select className="textfield" style={{ width: '100%' }} aria-label="Source" value={source} onChange={(e) => setSourceId(e.target.value)}>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {nameOf(s.id)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="muted">No {kind} sources installed yet.</p>
                )}
                <p className="muted small-text">
                  Nothing is added yet: first everything is looked up there by name, and you choose. You can do it again with another source for what's missing. Your list on{' '}
                  {trackers.services[from].name} isn't changed.
                </p>
                <button className="btn filled" disabled={!source || !statuses.some(counts)} onClick={() => void lookUp()}>
                  Look up {statuses.reduce((n, s) => n + counts(s), 0)}
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="narrow" style={{ paddingBottom: 48 }}>
          <div className="section" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ flex: 1 }}>
              {added ? `${added} added` : `${looked} of ${rows.length} looked up`}
              {chosen > 0 && ` · ${chosen} to add`}
            </span>
            {working && <Spinner small />}
            {working ? (
              <button className="btn text" onClick={stop}>
                Stop
              </button>
            ) : (
              <button className="btn text" onClick={() => setRows(null)}>
                Start again
              </button>
            )}
            <button className="btn filled" disabled={working || !chosen} onClick={() => void add()}>
              Add {chosen}
            </button>
          </div>
          <p className="section muted small-text">Keep this page open while it works.</p>
          {rows.map((r, i) => (
            <div key={r.entry.id} className="row" style={{ cursor: 'default' }}>
              <Cover src={r.entry.cover ?? undefined} className="thumb cover" />
              <div className="body">
                <div className="primary-text" style={{ whiteSpace: 'normal' }}>
                  {r.entry.title}
                </div>
                <div className={`secondary-text wrap${r.error ? ' error-text' : ''}`}>{note(r)}</div>
              </div>
              {r.state === 'found' && <input type="checkbox" aria-label={`Add ${r.entry.title}`} checked={r.on} disabled={working} onChange={(e) => patch(i, { on: e.target.checked })} />}
              {r.state === 'added' && <Icon name="check_circle" />}
              {(r.state === 'missing' || r.state === 'failed') && (
                <IconButton
                  icon="search"
                  label={`Search every source for ${r.entry.title}`}
                  onClick={() => {
                    // in a new tab: leaving would lose this list
                    window.open(`${kind === 'anime' ? '/anime/search' : '/browse/global'}?${new URLSearchParams({ q: r.entry.title })}`, '_blank', 'noopener');
                  }}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
