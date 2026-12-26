import { useLiveQuery } from 'dexie-react-hooks';
import { Empty, Icon, IconButton, OverflowMenu, TopBar } from '../components/ui';
import { db, displayTitle } from '../db';
import { cancelDownload, clearQueue, downloadAnyway, downloaderState, enqueueDownloads, pauseDownloads, reorderQueue } from '../lib/downloads';
import { shownNow } from '../lib/nsfw';

export default function Downloads() {
  const state = downloaderState.use();
  const items = useLiveQuery(async () => {
    const shown = await shownNow();
    const list = (await db.downloads.where('status').anyOf('queued', 'downloading', 'error', 'paused').sortBy('queuedAt')).filter((d) => shown(d.mangaId));
    const chapters = await db.chapters.bulkGet(list.map((d) => d.chapterId));
    const manga = await db.manga.bulkGet(list.map((d) => d.mangaId));
    return list.map((d, i) => ({ d, chapter: chapters[i], manga: manga[i] }));
  }, []);

  const groups = new Map<string, NonNullable<typeof items>>();
  for (const it of items ?? []) {
    const k = it.d.mangaId;
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  const ids = (items ?? []).map((i) => i.d.chapterId);

  return (
    <div className="no-nav-page">
      <TopBar
        back
        title={
          <>
            Download queue {items && items.length > 0 && <span className="count">{items.length}</span>}
          </>
        }
        actions={
          <OverflowMenu
            items={[
              { label: 'Sort by upload date (oldest first)', icon: 'sort', onClick: () => sortBy('asc') },
              { label: 'Sort by upload date (newest first)', icon: 'sort', onClick: () => sortBy('desc') },
              { label: 'Retry failed', icon: 'refresh', onClick: () => enqueueDownloads((items ?? []).filter((i) => i.d.status === 'error' && i.chapter).map((i) => i.chapter!)) },
              { label: 'Cancel all', icon: 'clear_all', onClick: () => clearQueue() },
            ]}
          />
        }
      />
      {state.waiting && !!items?.length && (
        <div className="row" style={{ cursor: 'default' }}>
          <Icon name="wifi_off" className="lead" />
          <div className="body">Waiting for Wi-Fi</div>
          <button className="btn tonal small" onClick={downloadAnyway}>
            Download now
          </button>
        </div>
      )}
      {!items?.length ? (
        <Empty message="No downloads" />
      ) : (
        <div className="list narrow" style={{ paddingBottom: 96 }}>
          {[...groups.entries()].map(([mId, list]) => (
            <div key={mId}>
              <div className="list-header">
                {list[0].manga ? displayTitle(list[0].manga) : mId} ({list.length})
              </div>
              {list.map(({ d, chapter }) => (
                <div className="row" key={d.chapterId} style={{ cursor: 'default' }}>
                  <Icon name="drag_indicator" className="lead" />
                  <div className="body">
                    <div className="primary-text">{chapter?.name ?? d.chapterId}</div>
                    {d.status === 'error' ? (
                      <div className="secondary-text error-text">{d.error}</div>
                    ) : (
                      <>
                        <div className="secondary-text">{d.total ? `${d.progress}/${d.total}` : d.status === 'downloading' ? 'Fetching pages…' : 'Queued'}</div>
                        <div className={`progress-bar${d.status === 'downloading' && !d.total ? ' indeterminate' : ''}`} style={{ marginTop: 6 }}>
                          <div style={{ width: d.total ? `${(d.progress / d.total) * 100}%` : d.status === 'downloading' ? undefined : '0%' }} />
                        </div>
                      </>
                    )}
                  </div>
                  <IconButton
                    icon="vertical_align_top"
                    label="Move to top"
                    onClick={() => reorderQueue([d.chapterId, ...ids.filter((x) => x !== d.chapterId)])}
                  />
                  <IconButton icon="close" label="Cancel" onClick={() => cancelDownload(d.chapterId)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {!!items?.length && (
        <button className="fab no-nav" onClick={() => pauseDownloads(!state.paused)}>
          <Icon name={state.paused ? 'play_arrow' : 'pause'} filled />
          {state.paused ? 'Resume' : 'Pause'}
        </button>
      )}
    </div>
  );

  async function sortBy(dir: 'asc' | 'desc') {
    const list = [...(items ?? [])].sort((a, b) => ((a.chapter?.dateUpload ?? 0) - (b.chapter?.dateUpload ?? 0)) * (dir === 'asc' ? 1 : -1));
    await reorderQueue(list.map((i) => i.d.chapterId));
  }
}
