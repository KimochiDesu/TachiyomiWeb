import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { Icon, Spinner, TopBar } from '../components/ui';
import { db, MangaStatus } from '../db';
import { formatBytes, formatDuration } from '../lib/format';

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ margin: '8px 16px 16px' }}>
      <div className="list-header" style={{ padding: '8px 0' }}>
        {title}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, background: 'var(--surface-container)', borderRadius: 16, padding: 16 }}>
        {children}
      </div>
    </section>
  );
}

function Stat({ icon, value, label }: { icon: string; value: ReactNode; label: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 8, textAlign: 'center' }}>
      <Icon name={icon} style={{ color: 'var(--primary)' }} />
      <div style={{ fontSize: 20, fontWeight: 500 }}>{value}</div>
      <div className="muted small-text">{label}</div>
    </div>
  );
}

export default function Stats() {
  const data = useLiveQuery(async () => {
    const favs = await db.manga.where('favorite').equals(1).toArray();
    const ids = favs.map((m) => m.id);
    const chapters = await db.chapters.where('mangaId').anyOf(ids).toArray();
    const history = await db.history.toArray();
    const downloads = await db.downloads.where('status').equals('done').count();
    const localChapters = chapters.filter((c) => c.mangaId.startsWith('0::')).length;
    const readTime = history.reduce((n, h) => n + h.timeRead, 0);
    const started = new Set(chapters.filter((c) => c.read).map((c) => c.mangaId));
    const completed = favs.filter((m) => (m.custom?.status ?? m.status) === MangaStatus.Completed).length;
    const sources = new Set(favs.map((m) => m.sourceId)).size;
    const est = await navigator.storage?.estimate?.();
    return {
      library: favs.length,
      completed,
      started: started.size,
      sources,
      total: chapters.length,
      read: chapters.filter((c) => c.read).length,
      bookmarked: chapters.filter((c) => c.bookmark).length,
      downloaded: downloads + localChapters,
      readTime,
      storage: est?.usage ?? 0,
    };
  }, []);
  return (
    <div className="no-nav-page">
      <TopBar back title="Statistics" />
      {!data ? (
        <Spinner />
      ) : (
        <div className="narrow">
          <Card title="Overview">
            <Stat icon="collections_bookmark" value={data.library} label="In library" />
            <Stat icon="schedule" value={formatDuration(data.readTime)} label="Read duration" />
            <Stat icon="storage" value={formatBytes(data.storage)} label="Storage used" />
          </Card>
          <Card title="Titles">
            <Stat icon="local_library" value={data.started} label="Started" />
            <Stat icon="done_all" value={data.completed} label="Completed" />
            <Stat icon="extension" value={data.sources} label="Sources" />
          </Card>
          <Card title="Chapters">
            <Stat icon="menu_book" value={data.total} label="Total" />
            <Stat icon="check" value={data.read} label="Read" />
            <Stat icon="bookmark" value={data.bookmarked} label="Bookmarked" />
            <Stat icon="download_done" value={data.downloaded} label="Downloaded" />
          </Card>
        </div>
      )}
    </div>
  );
}
