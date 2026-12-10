import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate, useParams } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, Spinner, TopBar } from '../components/ui';
import { db, displayTitle } from '../db';
import { coverRef } from '../lib/images';
import { sourceName } from '../sources';

export default function MigrateSource() {
  const { sourceId = '' } = useParams();
  const nav = useNavigate();
  const list = useLiveQuery(
    async () =>
      (await db.manga.where('sourceId').equals(sourceId).toArray())
        .filter((m) => m.favorite)
        .sort((a, b) => displayTitle(a).localeCompare(displayTitle(b))),
    [sourceId],
  );
  return (
    <div className="no-nav-page">
      <TopBar back title="Select entry" subtitle={sourceName(sourceId)} />
      {!list ? (
        <Spinner />
      ) : !list.length ? (
        <Empty message="Nothing to migrate from this source." />
      ) : (
        <div className="list narrow">
          {list.map((m) => (
            <div className="row" key={m.id} onClick={() => nav(`/migrate/${encodeURIComponent(m.id)}`)}>
              <Cover src={coverRef(m)} className="thumb cover" />
              <div className="body">
                <div className="primary-text">{displayTitle(m)}</div>
                <div className="secondary-text">{m.author}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
