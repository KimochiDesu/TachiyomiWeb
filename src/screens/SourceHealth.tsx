import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SourceIcon } from '../components/SourceResults';
import { Icon, IconButton, Spinner, TopBar } from '../components/ui';
import { db } from '../db';
import { errorMessage } from '../lib/store';
import { sourcePath } from '../lib/routes';
import { getEnabledSources, sourceName } from '../sources';
import type { Source } from '../sources/types';

type Result = { state: 'checking' } | { state: 'ok' | 'slow'; ms: number; count: number } | { state: 'failed'; ms: number; error: string };

const SLOW_MS = 8000;
const AT_ONCE = 3;

/** Opens each source's first Popular page (Latest when it has one, which sources cache less) and times it. */
async function check(source: Source): Promise<Result> {
  const t0 = performance.now();
  try {
    const page = await (source.supportsLatest ? source.getLatest(1) : source.getPopular(1));
    const ms = Math.round(performance.now() - t0);
    if (!page.mangas.length) return { state: 'failed', ms, error: 'Answered, but listed nothing (often Cloudflare or a changed site)' };
    return { state: ms > SLOW_MS ? 'slow' : 'ok', ms, count: page.mangas.length };
  } catch (e) {
    return { state: 'failed', ms: Math.round(performance.now() - t0), error: errorMessage(e) };
  }
}

const RANK = { failed: 0, slow: 1, checking: 2, ok: 3 } as const;

export default function SourceHealth() {
  const nav = useNavigate();
  const sources = getEnabledSources().filter((s) => !s.isLocal);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [round, setRound] = useState(0);
  const alive = useRef(true);
  const inLibrary = useLiveQuery(async () => {
    const m = new Map<string, number>();
    await db.manga.where('favorite').equals(1).each((f) => void m.set(f.sourceId, (m.get(f.sourceId) ?? 0) + 1));
    return m;
  }, []);

  useEffect(() => {
    alive.current = true;
    setResults(Object.fromEntries(sources.map((s) => [s.id, { state: 'checking' } as Result])));
    const queue = [...sources];
    const worker = async () => {
      for (let s = queue.shift(); s && alive.current; s = queue.shift()) {
        const r = await check(s);
        if (alive.current) setResults((prev) => ({ ...prev, [s!.id]: r }));
      }
    };
    void Promise.all(Array.from({ length: AT_ONCE }, worker));
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  const sorted = [...sources].sort(
    (a, b) =>
      RANK[results[a.id]?.state ?? 'checking'] - RANK[results[b.id]?.state ?? 'checking'] ||
      (inLibrary?.get(b.id) ?? 0) - (inLibrary?.get(a.id) ?? 0) ||
      sourceName(a.id).localeCompare(sourceName(b.id)),
  );
  const failed = sources.filter((s) => results[s.id]?.state === 'failed').length;
  const pending = sources.filter((s) => results[s.id]?.state === 'checking').length;

  return (
    <div className="no-nav-page">
      <TopBar
        back
        title="Source health"
        subtitle={pending ? `Checking ${sources.length - pending} of ${sources.length}…` : `${failed} of ${sources.length} not working`}
        actions={<IconButton icon="refresh" label="Check again" onClick={() => setRound((r) => r + 1)} disabled={pending > 0} />}
      />
      <p className="secondary-text" style={{ padding: '0 16px' }}>
        Each source's first page, opened now through your server. A source that fails here can't update your library
        either: its entries can be moved with Migrate.
      </p>
      <div className="list">
        {sorted.map((s) => {
          const r = results[s.id] ?? { state: 'checking' };
          const n = inLibrary?.get(s.id) ?? 0;
          return (
            <div className="row" key={s.id} onClick={() => nav(r.state === 'failed' && n ? `/browse/migrate/${encodeURIComponent(s.id)}` : sourcePath(s.id))}>
              <SourceIcon source={s} />
              <div className="body">
                <div className="primary-text">
                  {sourceName(s.id)} <span className="secondary-text">{s.lang.toUpperCase()}</span>
                </div>
                <div className={`secondary-text${r.state === 'failed' ? ' error-text' : ''}`}>
                  {r.state === 'checking' && 'Checking…'}
                  {r.state === 'ok' && `Working · ${(r.ms / 1000).toFixed(1)} s`}
                  {r.state === 'slow' && `Slow · ${(r.ms / 1000).toFixed(1)} s`}
                  {r.state === 'failed' && r.error}
                  {n > 0 && ` · ${n} in your library${r.state === 'failed' ? ' (tap to migrate them)' : ''}`}
                </div>
              </div>
              {r.state === 'checking' ? (
                <Spinner small />
              ) : (
                <Icon
                  name={r.state === 'ok' ? 'check_circle' : r.state === 'slow' ? 'schedule' : 'error'}
                  style={{ color: r.state === 'ok' ? 'var(--primary)' : r.state === 'slow' ? 'var(--on-surface-variant)' : 'var(--error)' }}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
