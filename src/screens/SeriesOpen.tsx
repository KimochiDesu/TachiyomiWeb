// /series/open?kind=&source=&url=&title=&thumb=  opens a series from its source and address (a notification about its
// comments links here): adds it to this device's database if needed, then shows its page, keeping the #hash.
import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Empty, Spinner, TopBar } from '../components/ui';
import { animePath, upsertAnime } from '../lib/anime';
import { upsertNetworkManga } from '../lib/library';
import { mangaPath } from '../lib/routes';
import { errorMessage } from '../lib/store';

export default function SeriesOpen() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const nav = useNavigate();
  const [error, setError] = useState('');
  useEffect(() => {
    const source = params.get('source');
    const url = params.get('url');
    const title = params.get('title');
    if (!source || !url || !title) return setError('This link is missing the series');
    const info = { url, title, thumbnailUrl: params.get('thumb') ?? undefined } as any;
    (params.get('kind') === 'anime' ? upsertAnime(source, info).then((a) => animePath(a.id)) : upsertNetworkManga(source, info).then((m) => mangaPath(m.id)))
      .then((path) => nav(path + hash, { replace: true }))
      .catch((e) => setError(errorMessage(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="no-nav-page">
      <TopBar back title={params.get('title') ?? 'Series'} />
      {error ? <Empty message={error} /> : <div className="center" style={{ padding: 32 }}><Spinner /></div>}
    </div>
  );
}
