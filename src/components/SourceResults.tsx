import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ReactNode } from 'react';
import { db, mangaId } from '../db';
import { upsertNetworkManga } from '../lib/library';
import { originRepoStore, repoStore } from '../lib/repos';
import { errorMessage } from '../lib/store';
import type { MangasPage, SManga, Source } from '../sources/types';
import { MangaCard } from './manga';
import { Icon, IconButton, Spinner } from './ui';
import { extensionIconUrl, runnerStore } from '../sources/runner';

export function SourceIcon({ source }: { source: Pick<Source, 'extensionId' | 'name'> }) {
  repoStore.use();
  originRepoStore.use();
  runnerStore.use();
  const icon = source.extensionId.startsWith('runner:') ? extensionIconUrl(source.extensionId.slice(7)) : undefined;
  // an icon that doesn't load: the initials instead of a broken image
  const [broken, setBroken] = useState<string>();
  if (source.extensionId === 'local')
    return (
      <div className="source-icon" style={{ background: 'var(--secondary-container)', color: 'var(--on-secondary-container)' }}>
        <Icon name="folder" />
      </div>
    );
  if (icon && broken !== icon)
    return <img src={icon} alt="" width={40} height={40} loading="lazy" style={{ borderRadius: 10, flexShrink: 0 }} onError={() => setBroken(icon)} />;
  const colors: Record<string, string> = {};
  return (
    <div className="source-icon" style={{ background: colors[source.extensionId] ?? '#607D8B' }}>
      {source.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

/** Horizontal results row used by global search, feed and migration search. */
export function SourceCarousel({
  title,
  subtitle,
  load,
  sourceId,
  onPick,
  onMore,
  hideEmpty,
  extra,
  onLoaded,
}: {
  title: ReactNode;
  subtitle?: string;
  load: () => Promise<MangasPage>;
  sourceId: string;
  onPick: (m: SManga, id: string) => void;
  onMore?: () => void;
  hideEmpty?: boolean;
  extra?: ReactNode;
  /** told how many results came back (0 also for an error) */
  onLoaded?: (count: number) => void;
}) {
  const [state, setState] = useState<{ loading: boolean; error?: string; items: SManga[] }>({ loading: true, items: [] });
  useEffect(() => {
    let alive = true;
    setState({ loading: true, items: [] });
    load()
      .then((r) => {
        if (!alive) return;
        setState({ loading: false, items: r.mangas });
        onLoaded?.(r.mangas.length);
      })
      .catch((e) => {
        if (!alive) return;
        setState({ loading: false, items: [], error: errorMessage(e) });
        onLoaded?.(0);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  const ids = state.items.map((m) => mangaId(sourceId, m.url));
  const inLib = useLiveQuery(async () => new Set((await db.manga.bulkGet(ids)).filter((m) => m?.favorite).map((m) => m!.id)), [ids.join('|')]);

  if (hideEmpty && !state.loading && !state.items.length) return null;
  return (
    <section style={{ marginBottom: 8 }}>
      <div className="row" style={{ cursor: onMore ? 'pointer' : 'default' }} onClick={onMore}>
        <div className="body">
          <div className="primary-text" style={{ fontWeight: 500 }}>
            {title}
          </div>
          {subtitle && <div className="secondary-text">{subtitle}</div>}
        </div>
        {extra}
        {onMore && <IconButton icon="arrow_forward" label="Open" />}
      </div>
      <div style={{ display: 'flex', gap: 4, overflowX: 'auto', padding: '0 12px 8px', minHeight: 60 }}>
        {state.loading && <Spinner small />}
        {state.error && <div className="muted small-text error-text" style={{ padding: '8px 4px' }}>{state.error}</div>}
        {!state.loading && !state.error && !state.items.length && <div className="muted small-text" style={{ padding: '8px 4px' }}>No results found</div>}
        {state.items.map((m, i) => (
          <div key={m.url} style={{ width: 120, flexShrink: 0 }}>
            <MangaCard
              title={m.title}
              cover={m.thumbnailUrl}
              mode="comfortable"
              dim={inLib?.has(ids[i])}
              badges={inLib?.has(ids[i]) ? [{ kind: 'lib', text: 'In library' }] : []}
              onClick={async () => {
                const saved = await upsertNetworkManga(sourceId, m);
                onPick(m, saved.id);
              }}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
