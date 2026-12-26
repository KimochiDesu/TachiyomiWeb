// Page bookmarks: single pages saved from the reader, newest first under each series.
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { Empty, Icon, IconButton, Spinner, TopBar } from '../components/ui';
import { db, displayTitle, type PageMark } from '../db';
import { mangaPath, readerPath } from '../lib/routes';
import { toast } from '../lib/store';
import { shownNow } from '../lib/nsfw';

export default function PageMarks() {
  const nav = useNavigate();
  const groups = useLiveQuery(async () => {
    const shown = await shownNow();
    const marks = (await db.pageMarks.orderBy('added').reverse().toArray()).filter((m) => shown(m.mangaId));
    const ids = [...new Set(marks.map((m) => m.mangaId))];
    const manga = await db.manga.bulkGet(ids);
    return ids.map((id, i) => ({ id, title: manga[i] ? displayTitle(manga[i]!) : 'Unknown series', marks: marks.filter((m) => m.mangaId === id) }));
  }, []);
  const remove = async (m: PageMark) => {
    await db.pageMarks.delete(m.id);
    toast('Page bookmark removed', { label: 'Undo', run: () => void db.pageMarks.put(m) });
  };
  return (
    <div className="no-nav-page">
      <TopBar back title="Page bookmarks" />
      {!groups ? (
        <Spinner />
      ) : !groups.length ? (
        <Empty message="No page bookmarks yet. While reading, open the menu, choose This page, then Bookmark this page." />
      ) : (
        <div className="container" style={{ paddingBottom: 48 }}>
          {groups.map((g) => (
            <section key={g.id}>
              <button className="list-header source-link" style={{ display: 'block', textAlign: 'left' }} onClick={() => nav(mangaPath(g.id))}>
                {g.title}
              </button>
              <div className="page-marks">
                {g.marks.map((m) => (
                  <div key={m.id} className="page-mark">
                    <button className="page-mark-open" onClick={() => nav(`${readerPath(m.chapterId)}?page=${m.page + 1}`)}>
                      {m.thumb ? <img src={m.thumb} alt="" loading="lazy" /> : <Icon name="image" />}
                      <span className="ellipsis">{m.chapterName}</span>
                      <span className="muted small-text">Page {m.page + 1}</span>
                    </button>
                    <IconButton icon="delete" label={`Remove page ${m.page + 1} of ${m.chapterName}`} onClick={() => remove(m)} />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
