// Social's Comments tab: the newest comments on every series of the server, or only on the series in your library.
// A comment opens its series at the comments. Kept current by the server's comment events.
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Cover } from './manga';
import { Empty, Icon, Spinner } from './ui';
import { PersonAvatar, RichText } from './SocialBits';
import { db } from '../db';
import { errorMessage } from '../lib/store';
import { commentChanges, loadCommentFeed, personById, personName, threadKeyOf, useSocial, type FeedComment } from '../lib/social';

function ago(at: number) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const LIBRARY_KEY = 'tw-comments-library-only';

export function CommentFeed() {
  const s = useSocial();
  const nav = useNavigate();
  const changes = commentChanges.use();
  const [list, setList] = useState<FeedComment[] | null>(null);
  const [error, setError] = useState('');
  const [libraryOnly, setLibraryOnly] = useState(() => localStorage.getItem(LIBRARY_KEY) === '1');
  const [shown, setShown] = useState<Set<string>>(new Set()); // spoilers opened

  // reload when comments change anywhere (a moment later, so a burst is one request)
  useEffect(() => {
    const t = setTimeout(() => loadCommentFeed().then(setList, (e) => setError(errorMessage(e))), list ? 400 : 0);
    return () => clearTimeout(t);
  }, [changes]); // eslint-disable-line react-hooks/exhaustive-deps

  // the thread keys of your library's series and anime
  const mine = useLiveQuery(async () => {
    const [manga, anime] = await Promise.all([db.manga.where('favorite').equals(1).toArray(), db.anime.where('favorite').equals(1).toArray()]);
    return new Set([...manga.map((m) => threadKeyOf('manga', m.title)), ...anime.map((a) => threadKeyOf('anime', a.title))]);
  }, []);

  const visible = useMemo(() => (list ?? []).filter((c) => !libraryOnly || mine?.has(c.key)), [list, libraryOnly, mine]);
  const setFilter = (only: boolean) => {
    setLibraryOnly(only);
    localStorage.setItem(LIBRARY_KEY, only ? '1' : '0');
  };

  if (error) return <Empty message={error} />;
  if (!list)
    return (
      <div className="center" style={{ padding: 48 }}>
        <Spinner />
      </div>
    );
  return (
    <div className="comment-feed container">
      <div className="comment-feed-filters">
        <button type="button" className={`chip${!libraryOnly ? ' selected' : ''}`} onClick={() => setFilter(false)}>
          Everything
        </button>
        <button type="button" className={`chip${libraryOnly ? ' selected' : ''}`} onClick={() => setFilter(true)}>
          In my library
        </button>
      </div>
      {!visible.length ? (
        <Empty
          message={
            libraryOnly
              ? 'No comments on the series in your library yet. Open one and press Comments to start.'
              : 'No comments yet. Every series and anime page has a Comments button: what you write there shows up here for everyone.'
          }
        />
      ) : (
        visible.map((c) => {
          const p = personById(c.comment.from);
          const hidden = c.comment.spoiler && c.comment.from !== s.me && !shown.has(c.comment.id);
          const parent = c.comment.parent ? list.find((x) => x.comment.id === c.comment.parent) : undefined;
          return (
            <div key={c.comment.id} className="feed-item" role="button" tabIndex={0} onClick={() => nav(c.link)} onKeyDown={(e) => e.key === 'Enter' && nav(c.link)}>
              <Cover src={c.thumbnailUrl ?? undefined} className="cover feed-cover" />
              <div className="feed-body">
                <div className="feed-series">
                  <Icon name={c.kind === 'anime' ? 'movie' : 'menu_book'} />
                  <span>{c.title}</span>
                </div>
                <div className="feed-head">
                  <PersonAvatar person={p} size={22} />
                  <b>{personName(p)}</b>
                  <span className="secondary-text">
                    {c.comment.parent ? `replied${parent ? ` to ${parent.comment.from === s.me ? 'you' : personName(personById(parent.comment.from))}` : ''} · ` : ''}
                    {ago(c.comment.at)}
                  </span>
                </div>
                {hidden ? (
                  <button
                    type="button"
                    className="comment-spoiler"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShown((x) => new Set(x).add(c.comment.id));
                    }}
                  >
                    <Icon name="visibility_off" /> Spoiler: tap to show
                  </button>
                ) : (
                  <div className={`feed-text${c.comment.mentions?.includes(s.me) ? ' mentions-me' : ''}`}>
                    {c.comment.spoiler && <span className="spoiler-tag">Spoiler</span>}
                    <RichText text={c.comment.text} me={s.me} mentions />
                  </div>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
