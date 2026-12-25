// Settings → Downloads → What takes the space: downloaded chapters by series, the largest first.
import { useEffect, useState } from 'react';
import { Cover } from '../components/manga';
import { ConfirmDialog, Empty, OverflowMenu, Spinner, TopBar } from '../components/ui';
import { db, displayTitle } from '../db';
import { deleteDownloads } from '../lib/downloads';
import { formatBytes } from '../lib/format';
import { coverRef } from '../lib/images';
import { toast } from '../lib/store';

interface Use {
  id: string;
  title: string;
  cover?: string;
  bytes: number;
  chapters: string[];
  read: { ids: string[]; bytes: number };
}

async function load(): Promise<Use[]> {
  const bytes = new Map<string, number>();
  await db.pages.each((p) => void bytes.set(p.chapterId, (bytes.get(p.chapterId) ?? 0) + p.blob.size));
  const out = new Map<string, Use>();
  for (const d of await db.downloads.where('status').equals('done').toArray()) {
    let u = out.get(d.mangaId);
    if (!u) {
      const m = await db.manga.get(d.mangaId);
      out.set(d.mangaId, (u = { id: d.mangaId, title: m ? displayTitle(m) : 'Unknown series', cover: m && coverRef(m), bytes: 0, chapters: [], read: { ids: [], bytes: 0 } }));
    }
    const n = bytes.get(d.chapterId) ?? 0;
    u.bytes += n;
    u.chapters.push(d.chapterId);
    if ((await db.chapters.get(d.chapterId))?.read) {
      u.read.ids.push(d.chapterId);
      u.read.bytes += n;
    }
  }
  return [...out.values()].sort((a, b) => b.bytes - a.bytes);
}

export default function StorageUse() {
  const [list, setList] = useState<Use[] | null>(null);
  const [ask, setAsk] = useState<{ ids: string[]; what: string; bytes: number } | null>(null);
  const refresh = () => load().then(setList, () => setList([]));
  useEffect(() => void refresh(), []);
  const total = (list ?? []).reduce((n, x) => n + x.bytes, 0);
  const read = (list ?? []).reduce((a, x) => ({ ids: [...a.ids, ...x.read.ids], bytes: a.bytes + x.read.bytes }), { ids: [] as string[], bytes: 0 });
  return (
    <div className="no-nav-page">
      <TopBar back title="What takes the space" subtitle={list?.length ? `${formatBytes(total)} of chapters on this device` : undefined} />
      <div className="narrow">
        {!list ? (
          <Spinner />
        ) : !list.length ? (
          <Empty message="No downloaded chapters on this device" />
        ) : (
          <>
            {read.ids.length > 0 && (
              <div style={{ padding: 16 }}>
                <button className="btn tonal" style={{ width: '100%' }} onClick={() => setAsk({ ...read, what: 'of every series that you have read' })}>
                  Delete what you've read ({formatBytes(read.bytes)})
                </button>
              </div>
            )}
            {list.map((x) => (
              <div key={x.id} className="use-row">
                <Cover src={x.cover} className="cover share-cover" />
                <div>
                  <div className="primary-text one-line">{x.title}</div>
                  <div className="progress-bar">
                    <div style={{ width: `${Math.max(1, (x.bytes / list[0].bytes) * 100)}%` }} />
                  </div>
                  <div className="muted small-text">
                    {formatBytes(x.bytes)} · {x.chapters.length} chapter{x.chapters.length === 1 ? '' : 's'}
                    {x.read.ids.length > 0 && `, ${x.read.ids.length} read`}
                  </div>
                </div>
                <OverflowMenu
                  label={`Delete downloads of ${x.title}`}
                  items={[
                    { label: `Delete what you've read (${formatBytes(x.read.bytes)})`, icon: 'done_all', hidden: !x.read.ids.length, onClick: () => setAsk({ ...x.read, what: `of ${x.title} that you have read` }) },
                    { label: `Delete all (${formatBytes(x.bytes)})`, icon: 'delete', onClick: () => setAsk({ ids: x.chapters, bytes: x.bytes, what: `of ${x.title}` }) },
                  ]}
                />
              </div>
            ))}
          </>
        )}
      </div>
      {ask && (
        <ConfirmDialog
          title="Delete downloads"
          message={`This deletes ${ask.ids.length} downloaded chapter${ask.ids.length === 1 ? '' : 's'} ${ask.what} from this device (${formatBytes(ask.bytes)}). You can download them again.`}
          confirmLabel="Delete"
          onClose={() => setAsk(null)}
          onConfirm={async () => {
            await deleteDownloads(ask.ids);
            toast(`Freed ${formatBytes(ask.bytes)}`);
            await refresh();
          }}
        />
      )}
    </div>
  );
}
