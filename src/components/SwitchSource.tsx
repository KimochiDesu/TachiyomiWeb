// "Find on another source": the same series on the other installed sources, each checked for the chapter or episode
// that didn't load; read or watch it there this once, or move the library entry there (src/lib/switchSource.ts).
import { useEffect, useRef, useState } from 'react';
import { Cover } from './manga';
import { Dialog, Icon, Spinner } from './ui';
import type { Anime, Manga } from '../db';
import { chapterNumberText } from '../lib/format';
import { errorMessage, toast } from '../lib/store';
import { checkAlternative, findAlternatives, titlesOf, type Alternative, type Kind, type SearchProgress } from '../lib/switchSource';

const CHECK_AT_ONCE = 2;

export function SwitchSourceDialog({
  kind,
  series,
  number,
  label,
  reason,
  onClose,
  onPick,
}: {
  kind: Kind;
  series: Manga | Anime;
  /** the chapter or episode number wanted (-1: unknown) */
  number: number;
  /** "Chapter 45", "Episode 3" */
  label: string;
  /** why: the error from the source */
  reason?: string;
  onClose: () => void;
  /** read/watch there; move: the library entry moves there for good */
  onPick: (alt: Alternative, move: boolean) => Promise<void>;
}) {
  const [progress, setProgress] = useState<SearchProgress>({ done: 0, total: 0, found: [] });
  const [checks, setChecks] = useState<Record<string, Pick<Alternative, 'has' | 'newest'>>>({});
  const [picked, setPicked] = useState<Alternative | null>(null);
  const [busy, setBusy] = useState(false);
  const checking = useRef(new Set<string>());
  const running = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    void findAlternatives(kind, titlesOf(kind, series), series.sourceId, setProgress, abort.signal);
    return () => abort.abort();
  }, [kind, series]);

  // check the matches for the chapter, a couple at a time, same titles first
  useEffect(() => {
    const next = () => {
      while (running.current < CHECK_AT_ONCE) {
        const alt = progress.found.find((a) => !checking.current.has(a.key));
        if (!alt) return;
        checking.current.add(alt.key);
        running.current++;
        setChecks((c) => ({ ...c, [alt.key]: { has: 'checking' } }));
        void checkAlternative(kind, alt, number).then((r) => {
          running.current--;
          setChecks((c) => ({ ...c, [alt.key]: r }));
          next();
        });
      }
    };
    next();
  }, [progress, kind, number]);

  const list = progress.found
    .map((a) => ({ ...a, ...checks[a.key] }))
    .sort((a, b) => rank(a) - rank(b) || Number(b.exact) - Number(a.exact) || a.sourceName.localeCompare(b.sourceName));
  const searching = progress.done < progress.total;
  const inLibrary = !!series.favorite;
  const what = kind === 'anime' ? 'episode' : 'chapter';

  const go = async (move: boolean) => {
    if (!picked) return;
    setBusy(true);
    try {
      await onPick(picked, move);
    } catch (e) {
      toast(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Find on another source"
      flush
      onClose={busy ? () => {} : onClose}
      actions={
        picked ? (
          <>
            <button className="btn text" disabled={busy} onClick={() => setPicked(null)}>
              Back
            </button>
            <button className="btn text" disabled={busy} onClick={() => go(false)}>
              {kind === 'anime' ? 'Watch there' : 'Read there'}
            </button>
            {inLibrary && (
              <button className="btn text" disabled={busy} onClick={() => go(true)}>
                Switch for good
              </button>
            )}
          </>
        ) : (
          <button className="btn text" onClick={onClose}>
            Close
          </button>
        )
      }
    >
      {picked ? (
        <div style={{ padding: '0 24px 8px' }}>
          <div className="row" style={{ cursor: 'default', padding: '8px 0' }}>
            <Cover src={picked.hit.thumbnailUrl} className="thumb cover" />
            <div className="body">
              <div className="primary-text wrap">{picked.hit.title}</div>
              <div className="secondary-text">{picked.sourceName}</div>
            </div>
          </div>
          {busy ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Spinner small /> Opening {label.toLowerCase()} on {picked.sourceName}…
            </div>
          ) : (
            <p className="small-text muted" style={{ margin: 0 }}>
              <b>{kind === 'anime' ? 'Watch there' : 'Read there'}</b> opens {label.toLowerCase()} on {picked.sourceName} this time; your library entry stays where it is.
              {inLibrary && (
                <>
                  {' '}
                  <b>Switch for good</b> moves the library entry to {picked.sourceName}, with what you {kind === 'anime' ? 'watched' : 'read'}, bookmarks and categories (as Migrate does).
                </>
              )}
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="small-text muted" style={{ padding: '0 24px', margin: '0 0 8px' }}>
            {reason ? `${label} didn't load: ${reason}. ` : ''}Looking for {series.title} on your other sources
            {number >= 0 ? `, and whether they have ${label.toLowerCase()}` : ''}.
          </p>
          {(searching || progress.total === 0) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 24px 8px' }}>
              <Spinner small />
              <span className="small-text">{progress.total ? `Searched ${progress.done} of ${progress.total} sources` : 'Starting…'}</span>
            </div>
          )}
          {!searching && progress.total > 0 && list.length === 0 && (
            <p style={{ padding: '0 24px' }}>None of your other sources have it. You can install more in Browse → Extensions.</p>
          )}
          {!searching && progress.total === 0 && <p style={{ padding: '0 24px' }}>There are no other {kind} sources installed.</p>}
          {list.map((a) => (
            <div key={a.key} className={`row${a.has === 'no' ? ' dim' : ''}`} onClick={() => setPicked(a)}>
              <Cover src={a.hit.thumbnailUrl} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{a.hit.title}</div>
                <div className="secondary-text wrap">
                  {a.sourceName}
                  {!a.exact && ' · similar title'}
                  {' · '}
                  {a.has === 'yes' ? (
                    <span style={{ color: 'var(--primary)' }}>{number >= 0 ? `has ${label.toLowerCase()}` : 'has ' + what + 's'}</span>
                  ) : a.has === 'no' ? (
                    a.newest === undefined ? (
                      `no ${what}s`
                    ) : a.newest > number ? (
                      `doesn't have ${label.toLowerCase()}`
                    ) : (
                      `up to ${what} ${chapterNumberText(a.newest)}`
                    )
                  ) : a.has === 'error' ? (
                    "couldn't check"
                  ) : (
                    'checking…'
                  )}
                </div>
              </div>
              <Icon name={a.has === 'yes' ? 'check_circle' : 'chevron_right'} className={a.has === 'yes' ? undefined : 'muted'} style={a.has === 'yes' ? { color: 'var(--primary)' } : undefined} />
            </div>
          ))}
        </>
      )}
    </Dialog>
  );
}

const rank = (a: Alternative) => (a.has === 'yes' ? 0 : a.has === 'checking' || a.has === undefined ? 1 : a.has === 'error' ? 2 : 3);
