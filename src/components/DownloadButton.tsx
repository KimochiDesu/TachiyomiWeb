import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db, type Chapter } from '../db';
import { cancelDownload, deleteDownloads, enqueueDownloads } from '../lib/downloads';
import { Icon, Menu } from './ui';

/** Chapter download indicator/button (not downloaded → queued → progress → downloaded). */
export function DownloadButton({ chapter }: { chapter: Chapter }) {
  const d = useLiveQuery(() => db.downloads.get(chapter.id), [chapter.id]);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  if (chapter.mangaId.startsWith('0::')) return null;
  const status = d?.status;
  const pct = d && d.total ? Math.round((d.progress / d.total) * 100) : 0;
  let content;
  if (!d) content = <Icon name="arrow_circle_down" />;
  else if (status === 'done') content = <Icon name="check_circle" filled style={{ color: 'var(--on-surface-variant)' }} />;
  else if (status === 'error') content = <Icon name="error" style={{ color: '#f2786e' }} />;
  else if (status === 'downloading' && d.total)
    content = (
      <svg width="24" height="24" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" fill="none" stroke="var(--secondary-container)" strokeWidth="3" />
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="var(--primary)"
          strokeWidth="3"
          strokeDasharray={`${(pct / 100) * 56.5} 56.5`}
          transform="rotate(-90 12 12)"
          strokeLinecap="round"
        />
      </svg>
    );
  else content = <div className="spinner small" style={{ borderTopColor: 'var(--on-surface-variant)', opacity: 0.7 }} />;

  return (
    <>
      <button
        className="icon-btn"
        title={!d ? 'Download' : status === 'done' ? 'Downloaded' : status === 'error' ? `Error: ${d.error}` : `Downloading ${pct}%`}
        onClick={(e) => {
          e.stopPropagation();
          if (!d) enqueueDownloads([chapter]);
          else setMenu(e.currentTarget.getBoundingClientRect());
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        {content}
      </button>
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={
            status === 'done'
              ? [{ label: 'Delete', icon: 'delete', onClick: () => deleteDownloads([chapter.id]) }]
              : status === 'error'
                ? [
                    { label: 'Retry', icon: 'refresh', onClick: () => enqueueDownloads([chapter]) },
                    { label: 'Cancel', icon: 'close', onClick: () => cancelDownload(chapter.id) },
                  ]
                : [{ label: 'Cancel', icon: 'close', onClick: () => cancelDownload(chapter.id) }]
          }
        />
      )}
    </>
  );
}
