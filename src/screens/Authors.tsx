// More → Authors you follow: their works, the new ones first.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FollowButton } from '../components/FollowButton';
import { EntryRow, useInLibrary } from '../components/SeriesExtras';
import { Empty, Spinner, TopBar } from '../components/ui';
import { FORMAT } from '../lib/anilist';
import { followStore, loadFollows } from '../lib/follows';
import { errorMessage } from '../lib/store';

const FRESH = 60 * 864e5;

export default function Authors() {
  const nav = useNavigate();
  const list = followStore.use();
  const inLibrary = useInLibrary();
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string[]>([]);
  useEffect(() => void loadFollows().catch((e) => setError(errorMessage(e))), []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Authors you follow" />
      <div className="narrow">
        {!list ? (
          error ? <Empty message={error} /> : <Spinner />
        ) : !list.length ? (
          <Empty message="You don't follow anyone yet">
            <p className="muted center" style={{ maxWidth: 380 }}>
              Tap an author's name on a series' page, then Follow. You're told when something new of theirs comes out.
            </p>
          </Empty>
        ) : (
          list.map((a) => {
            const works = [...a.works].sort((x, y) => y.fresh - x.fresh);
            const shown = open.includes(a.name) ? works : works.slice(0, 3);
            return (
              <section key={a.name}>
                <div className="list-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  {a.name}
                  <FollowButton name={a.name} title={a.title} />
                </div>
                {!works.length && <p className="muted small-text" style={{ padding: '0 16px' }}>AniList is being asked. Their works show up here in a moment.</p>}
                {shown.map((w) => (
                  <EntryRow
                    key={w.id}
                    entry={w}
                    lead={Date.now() - w.fresh < FRESH ? <span className="new-mark">New</span> : undefined}
                    sub={[FORMAT[w.format ?? ''], w.year ?? 'No date yet'].filter(Boolean).join(' · ')}
                    path={inLibrary(w)}
                    onGo={nav}
                  />
                ))}
                {works.length > 3 && !open.includes(a.name) && (
                  <button className="btn text" onClick={() => setOpen([...open, a.name])}>
                    All {works.length}
                  </button>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
