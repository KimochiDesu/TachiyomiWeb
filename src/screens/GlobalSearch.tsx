import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SourceCarousel } from '../components/SourceResults';
import { Icon, IconButton, TopBar } from '../components/ui';
import { mangaPath, sourcePath } from '../lib/routes';
import { useSettings } from '../settings';
import { getEnabledSources, sourceName } from '../sources';
import type { Source } from '../sources/types';

export default function GlobalSearch() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const st = useSettings();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [onlyResults, setOnlyResults] = useState(false);
  const sources = useMemo(
    () => getEnabledSources().filter((s) => !pinnedOnly || st.pinnedSources.includes(s.id)),
    [pinnedOnly, st.pinnedSources, st.installedExtensions, st.enabledLanguages],
  );

  return (
    <div className="no-nav-page">
      <TopBar back>
        <input
          className="search-field"
          value={input}
          autoFocus={!q}
          placeholder="Search all sources…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && input.trim() && setParams({ q: input.trim() })}
        />
        <IconButton icon="search" label="Search" onClick={() => input.trim() && setParams({ q: input.trim() })} />
      </TopBar>
      <div className="chip-row">
        <button className={`chip${pinnedOnly ? ' selected' : ''}`} onClick={() => setPinnedOnly(!pinnedOnly)}>
          <Icon name="push_pin" /> Pinned sources
        </button>
        <button className={`chip${onlyResults ? ' selected' : ''}`} onClick={() => setOnlyResults(!onlyResults)}>
          <Icon name="filter_alt" /> Has results
        </button>
      </div>
      {q &&
        sources.map((s) => (
          <SourceSearch key={`${s.id}:${q}`} source={s} q={q} hideEmpty={onlyResults} onPick={(id) => nav(mangaPath(id))} onMore={() => nav(sourcePath(s.id, { q }))} />
        ))}
    </div>
  );
}

function SourceSearch({ source, q, hideEmpty, onPick, onMore }: { source: Source; q: string; hideEmpty: boolean; onPick: (id: string) => void; onMore: () => void }) {
  const load = useCallback(() => source.search(1, q, {}), [source, q]);
  return <SourceCarousel title={sourceName(source.id)} load={load} sourceId={source.id} hideEmpty={hideEmpty} onPick={(_, id) => onPick(id)} onMore={onMore} />;
}
