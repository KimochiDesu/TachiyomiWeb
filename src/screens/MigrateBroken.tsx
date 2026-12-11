import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Cover } from '../components/manga';
import { TopBar } from '../components/ui';
import { displayTitle, mangaId } from '../db';
import { coverRef } from '../lib/images';
import { findLostProgress, migrateFound, restoreProgress, scanBroken, type Finding, type LostProgress, type ScanProgress } from '../lib/migrateBroken';
import { mangaPath } from '../lib/routes';
import { sourceName } from '../sources';

type Match = Extract<Finding, { kind: 'match' }>;

/** Browse → Migrate → Migrate broken entries. */
export default function MigrateBroken() {
  const nav = useNavigate();
  const [stage, setStage] = useState<'start' | 'scanning' | 'review' | 'migrating' | 'done'>('start');
  const [scan, setScan] = useState<ScanProgress>({ done: 0, total: 0, findings: [] });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [migrated, setMigrated] = useState(0);
  const [failed, setFailed] = useState<{ title: string; error: string }[]>([]);
  const abort = useRef<AbortController | null>(null);
  const [lost, setLost] = useState<LostProgress[] | null>(null);
  const [restored, setRestored] = useState<number[] | null>(null);
  useEffect(() => {
    if (stage === 'start' || stage === 'done') findLostProgress().then(setLost);
  }, [stage]);

  const matches = scan.findings.filter((f): f is Match => f.kind === 'match');
  const chosen = matches.filter((f) => !skip.has(f.from.id));
  const left = scan.findings.filter((f) => f.kind === 'nomatch');
  const unreachable = scan.findings.filter((f) => f.kind === 'error');

  const start = async () => {
    abort.current = new AbortController();
    setStage('scanning');
    setSkip(new Set());
    const result = await scanBroken(setScan, abort.current.signal);
    setScan(result);
    setStage('review');
  };
  const migrate = async () => {
    setStage('migrating');
    setMigrated(0);
    const errors = await migrateFound(chosen, setMigrated);
    setFailed(errors.map((e) => ({ title: displayTitle(e.from), error: e.error })));
    setStage('done');
  };

  const pct = scan.total ? Math.round((scan.done / scan.total) * 100) : 0;
  return (
    <div className="no-nav-page">
      <TopBar back title="Migrate broken entries" />
      <div className="migrate-broken">
        {stage === 'start' && (
          <>
            <p>
              Finds library entries that can't be updated any more — their source isn't installed, or their link no
              longer works on the source — and moves each to the same title on a working source, found by its exact
              title. Read progress, bookmarks and categories move with it, as with Migrate.
            </p>
            <p className="secondary-text">Nothing changes until you've seen what was found. Checking the whole library takes a few minutes.</p>
            <button className="btn filled" onClick={start}>
              Check library
            </button>
          </>
        )}
        {(stage === 'start' || stage === 'done') && lost && lost.length > 0 && !restored && (
          <>
            <p>
              {lost.length} migrated {lost.length === 1 ? 'entry' : 'entries'} came over with no chapters read, though the
              entry they came from had some (their new source gives no chapter numbers).
            </p>
            <button
              className="btn tonal"
              onClick={async () => {
                setRestored(await restoreProgress(lost));
              }}
            >
              Copy read progress to {lost.length === 1 ? 'it' : 'them'}
            </button>
          </>
        )}
        {restored && lost && (
          <p>
            Read progress copied: {restored.filter((n) => n > 0).length} of {lost.length} entries, {restored.reduce((a, b) => a + b, 0)} chapters
            marked read.
          </p>
        )}

        {stage === 'scanning' && (
          <>
            <p>
              Checking {scan.done} of {scan.total} entries… found {scan.findings.length} that can't be updated.
            </p>
            <div className="progress-bar">
              <div style={{ width: `${pct}%` }} />
            </div>
            <button className="btn text" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </>
        )}

        {stage === 'migrating' && (
          <>
            <p>
              Migrating {migrated} of {chosen.length}…
            </p>
            <div className="progress-bar">
              <div style={{ width: `${chosen.length ? Math.round((migrated / chosen.length) * 100) : 0}%` }} />
            </div>
          </>
        )}

        {stage === 'review' && (
          <>
            <p>
              {scan.findings.length === 0
                ? 'Every entry in your library can be updated.'
                : `${matches.length} can be migrated; ${left.length} have no exact match${unreachable.length ? `; ${unreachable.length} couldn't be checked` : ''}.`}
            </p>
            {matches.length > 0 && (
              <button className="btn filled" disabled={!chosen.length} onClick={migrate}>
                Migrate {chosen.length} {chosen.length === 1 ? 'entry' : 'entries'}
              </button>
            )}
          </>
        )}

        {stage === 'done' && (
          <>
            <p>
              Migrated {chosen.length - failed.length} {chosen.length - failed.length === 1 ? 'entry' : 'entries'}.
              {failed.length > 0 && ` ${failed.length} failed.`}
            </p>
            {failed.length > 0 && (
              <div className="list">
                <div className="list-header">Failed</div>
                {failed.map((f) => (
                  <div className="row" key={f.title} style={{ cursor: 'default' }}>
                    <div className="body">
                      <div className="primary-text">{f.title}</div>
                      <div className="secondary-text">{f.error}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {(stage === 'start' || stage === 'done') && lost && lost.length > 0 && (
        <div className="list">
          <div className="list-header">Read progress {restored ? 'copied' : 'to copy'}</div>
          {lost.map((l, i) => (
            <div className="row" key={l.to.id} onClick={() => nav(mangaPath(l.to.id))}>
              <Cover src={coverRef(l.to)} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{displayTitle(l.to)}</div>
                <div className="secondary-text">
                  {l.oldRead} read on {sourceName(l.from.sourceId).replace(/ · not installed$/, '')} → {sourceName(l.to.sourceId)}
                  {restored && ` · ${restored[i]} marked read`}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {(stage === 'review' || stage === 'scanning') && matches.length > 0 && (
        <div className="list">
          <div className="list-header">Will be migrated ({chosen.length})</div>
          {matches.map((f) => (
            <label className="row" key={f.from.id}>
              <input
                type="checkbox"
                disabled={stage !== 'review'}
                checked={!skip.has(f.from.id)}
                onChange={(e) => {
                  const next = new Set(skip);
                  if (e.target.checked) next.delete(f.from.id);
                  else next.add(f.from.id);
                  setSkip(next);
                }}
              />
              <Cover src={coverRef(f.from)} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{displayTitle(f.from)}</div>
                <div className="secondary-text">
                  {sourceName(f.from.sourceId).replace(/ · not installed$/, '')} → {f.source.name} ({f.source.lang.toUpperCase()}) · {f.chapters}{' '}
                  chapters
                </div>
                <div className="secondary-text">{f.reason}</div>
              </div>
            </label>
          ))}
        </div>
      )}

      {(stage === 'review' || stage === 'done') && left.length > 0 && (
        <div className="list">
          <div className="list-header">No exact match: migrate these by hand ({left.length})</div>
          {left.map((f) => (
            <div className="row" key={f.from.id} onClick={() => nav(`/migrate/${encodeURIComponent(f.from.id)}`)}>
              <Cover src={coverRef(f.from)} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{displayTitle(f.from)}</div>
                <div className="secondary-text">
                  {sourceName(f.from.sourceId)} · {f.reason}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {(stage === 'review' || stage === 'done') && unreachable.length > 0 && (
        <div className="list">
          <div className="list-header">Couldn't be checked: the site didn't answer; try again later ({unreachable.length})</div>
          {unreachable.map((f) => (
            <div className="row" key={f.from.id} onClick={() => nav(mangaPath(f.from.id))}>
              <Cover src={coverRef(f.from)} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{displayTitle(f.from)}</div>
                <div className="secondary-text">{f.reason}</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {stage === 'done' && chosen.length > 0 && (
        <div className="list">
          <div className="list-header">Migrated</div>
          {chosen
            .filter((f) => !failed.some((x) => x.title === displayTitle(f.from)))
            .map((f) => (
              <div className="row" key={f.from.id} onClick={() => nav(mangaPath(mangaId(f.source.id, f.hit.url)))}>
                <div className="body">
                  <div className="primary-text">{displayTitle(f.from)}</div>
                  <div className="secondary-text">now on {f.source.name}</div>
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
