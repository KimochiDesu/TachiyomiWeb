// More → Up next: what you want to read and watch next, in your order.
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { Cover } from '../components/manga';
import { Empty, IconButton, Spinner, TopBar } from '../components/ui';
import { toast } from '../lib/store';
import { loadUpNext, setPlace, type UpNext } from '../lib/upNext';

export default function UpNextScreen() {
  const list = useLiveQuery(loadUpNext, []);
  const swap = async (a: UpNext, b: UpNext) => {
    // two added at the same moment have the same place
    const place = a.place === b.place ? a.place - 1 : b.place;
    await setPlace(a.kind, a.id, place);
    if (a.place !== b.place) await setPlace(b.kind, b.id, a.place);
  };
  const remove = async (x: UpNext) => {
    await setPlace(x.kind, x.id, 0);
    toast('Taken off Up next', { label: 'Undo', run: () => void setPlace(x.kind, x.id, x.place) });
  };
  return (
    <div className="no-nav-page">
      <TopBar back title="Up next" subtitle={list?.length ? `${list.length} series` : undefined} />
      <div className="narrow">
        {!list ? (
          <Spinner />
        ) : !list.length ? (
          <Empty message="Nothing here yet. On a series of your library, open the menu and choose Add to Up next." />
        ) : (
          list.map((x, i) => (
            <div key={`${x.kind}-${x.id}`} className="next-row">
              <b className="next-place">{i + 1}</b>
              <Link to={x.to} className="row share-row entry-row">
                <Cover src={x.cover} className="cover share-cover" />
                <span className="body">
                  <span className="primary-text">{x.title}</span>
                  <span className="secondary-text small-text">{x.kind === 'anime' ? 'Anime' : 'Manga'}</span>
                </span>
              </Link>
              <IconButton icon="arrow_upward" label={`Move ${x.title} up`} disabled={i === 0} onClick={() => swap(x, list[i - 1])} />
              <IconButton icon="arrow_downward" label={`Move ${x.title} down`} disabled={i === list.length - 1} onClick={() => swap(list[i + 1], x)} />
              <IconButton icon="close" label={`Take ${x.title} off the list`} onClick={() => remove(x)} />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
