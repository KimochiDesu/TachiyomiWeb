import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RecentSearches } from '../components/RecentSearches';
import { SourceCarousel } from '../components/SourceResults';
import { Icon, IconButton, TopBar } from '../components/ui';
import { searched } from '../lib/recentSearches';
import { mangaPath, sourcePath } from '../lib/routes';
import { useSettings } from '../settings';
import { getEnabledSources, sourceName } from '../sources';
import { runnerStore } from '../sources/runner';
import type { Source } from '../sources/types';

export default function GlobalSearch() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const st = useSettings();
  const q = params.get('q') ?? '';
  const novels = params.get('kind') === 'novel';
  const [input, setInput] = useState(q);
  const search = (text: string) => {
    if (!text.trim()) return;
    searched(text);
    setInput(text.trim());
    setParams({ q: text.trim(), ...(novels && { kind: 'novel' }) });
  };
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [onlyResults, setOnlyResults] = useState(false);
  // sources with results first, then those still searching, then those without (as they come in)
  const [counts, setCounts] = useState<Record<string, number>>({});
  const order = (id: string) => (counts[`${q}\u0000${id}`] === undefined ? 1 : counts[`${q}\u0000${id}`] > 0 ? 0 : 2);
  const onLoaded = useCallback((id: string, n: number) => setCounts((c) => ({ ...c, [`${q}\u0000${id}`]: n })), [q]);
  // the sources come in after the page when it's opened by its address
  const { extensions } = runnerStore.use();
  const sources = useMemo(
    () => getEnabledSources(novels).filter((s) => !pinnedOnly || st.pinnedSources.includes(s.id)),
    [extensions, novels, pinnedOnly, st.pinnedSources, st.installedExtensions, st.enabledLanguages],
  );

  return (
    <div className="no-nav-page">
      <TopBar back>
        <input
          className="search-field"
          value={input}
          autoFocus={!q}
          placeholder={novels ? 'Search all novel sources…' : 'Search all sources…'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search(input)}
        />
        <IconButton icon="search" label="Search" onClick={() => search(input)} />
      </TopBar>
      <div className="chip-row">
        <button className={`chip${pinnedOnly ? ' selected' : ''}`} onClick={() => setPinnedOnly(!pinnedOnly)}>
          <Icon name="push_pin" /> Pinned sources
        </button>
        <button className={`chip${onlyResults ? ' selected' : ''}`} onClick={() => setOnlyResults(!onlyResults)}>
          <Icon name="filter_alt" /> Has results
        </button>
      </div>
      {!q && <RecentSearches onPick={search} />}
      {q && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {sources.map((s) => (
            <div key={`${s.id}:${q}`} style={{ order: order(s.id) }}>
              <SourceSearch source={s} q={q} hideEmpty={onlyResults} onPick={(id) => nav(mangaPath(id))} onMore={() => nav(sourcePath(s.id, { q }))} onLoaded={onLoaded} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SourceSearch({ source, q, hideEmpty, onPick, onMore, onLoaded }: { source: Source; q: string; hideEmpty: boolean; onPick: (id: string) => void; onMore: () => void; onLoaded: (id: string, n: number) => void }) {
  const load = useCallback(() => source.search(1, q, {}), [source, q]);
  return (
    <SourceCarousel
      title={sourceName(source.id)}
      load={load}
      sourceId={source.id}
      hideEmpty={hideEmpty}
      onPick={(_, id) => onPick(id)}
      onMore={onMore}
      onLoaded={(n) => onLoaded(source.id, n)}
    />
  );
}
