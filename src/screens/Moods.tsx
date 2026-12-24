// Browse → Find by mood: pick what you're in the mood for, get series that have all of it (AniList's genres and tags).
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { MangaCard, MangaGrid } from '../components/manga';
import { useInLibrary } from '../components/SeriesExtras';
import { ShowDialog } from '../components/ShowDialog';
import { Empty, Icon, Spinner, TopBar } from '../components/ui';
import { findShows, FORMAT, type Show } from '../lib/anilist';
import { errorMessage } from '../lib/store';
import { useSettings } from '../settings';

/** [as AniList calls it, as shown when that's clearer] */
const MOODS: [string, [string, string?][]][] = [
  ['Feels like', [['Comedy'], ['Romance'], ['Iyashikei', 'Calm and healing'], ['Slice of Life', 'Everyday life'], ['Mystery'], ['Thriller'], ['Horror'], ['Psychological'], ['Tragedy', 'A good cry'], ['Coming of Age', 'Growing up']]],
  ['What happens', [['Time Manipulation', 'Time travel'], ['Time Loop'], ['Reincarnation'], ['Revenge'], ['Survival'], ['Death Game'], ['Conspiracy'], ['Super Power', 'Superpowers'], ['Travel', 'A journey'], ['Love Triangle']]],
  ['Who it follows', [['Found Family'], ['Anti-Hero'], ['Villainess'], ['Female Protagonist', 'A heroine'], ['Primarily Adult Cast', 'Adults'], ['Detective', 'Detectives'], ['Ninja'], ['Samurai'], ['Vampire', 'Vampires'], ['Dragons'], ['Robots']]],
  ['Where and when', [['Isekai', 'Another world'], ['Urban Fantasy', 'Magic in the city'], ['Medieval'], ['Historical'], ['School'], ['Office'], ['Space'], ['Cyberpunk'], ['Dystopian'], ['Post-Apocalyptic', 'After the end'], ['Rural', 'Countryside']]],
  ['With lots of', [['Food'], ['Magic'], ['Martial Arts'], ['Swordplay'], ['Sports'], ['Band', 'Music'], ['Animals'], ['Mythology'], ['Gambling'], ['Video Games'], ['Philosophy', 'Big questions']]],
];
const LABEL = new Map(MOODS.flatMap(([, list]) => list.map(([tag, label]) => [tag, label ?? tag] as const)));
const MOST = 5;

export default function Moods() {
  const nav = useNavigate();
  const st = useSettings();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') === 'anime' ? 'anime' : 'manga';
  const tags = (params.get('tags') ?? '').split(',').filter((t) => LABEL.has(t));
  const key = `${kind}:${tags}`;
  const [loaded, setLoaded] = useState<{ key: string; items?: Show[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState<Show | null>(null);
  const inLibrary = useInLibrary();
  const pathOf = (x: Show) => inLibrary({ kind, names: x.names });
  const set = (k: string, t: string[]) => setParams({ kind: k, ...(t.length && { tags: t.join(',') }) }, { replace: true });
  useEffect(() => {
    if (!tags.length) return;
    let live = true;
    // a few picked one after the other ask once
    const t = setTimeout(() => {
      findShows(kind, tags).then(
        (items) => live && setLoaded({ key, items }),
        (e) => live && setLoaded({ key, error: errorMessage(e) }),
      );
    }, 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = loaded?.key === key ? loaded : undefined;
  return (
    <div className="no-nav-page">
      <TopBar back backTo="/browse" title="Find by mood" />
      <div className="chip-row">
        {(['manga', 'anime'] as const).map((k) => (
          <button key={k} className={`chip${k === kind ? ' selected' : ''}`} aria-pressed={k === kind} onClick={() => set(k, tags)}>
            {k === 'manga' ? 'Manga' : 'Anime'}
          </button>
        ))}
      </div>
      <div className="container moods">
        {MOODS.map(([group, list]) => (
          <div key={group} role="group" aria-label={group}>
            <span className="muted small-text">{group}</span>
            <div className="chips">
              {list.map(([tag, label]) => {
                const on = tags.includes(tag);
                return (
                  <button key={tag} className={`chip${on ? ' selected' : ''}`} aria-pressed={on} disabled={!on && tags.length >= MOST} onClick={() => set(kind, on ? tags.filter((t) => t !== tag) : [...tags, tag])}>
                    {label ?? tag}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {!tags.length ? (
        <Empty message="Pick one to five things: only series that have all of them show up" />
      ) : !cur ? (
        <Spinner />
      ) : cur.error ? (
        <Empty message={cur.error}>
          <button className="btn tonal" onClick={() => (setLoaded(undefined), setRetry(retry + 1))}>
            <Icon name="refresh" /> Retry
          </button>
        </Empty>
      ) : !cur.items!.length ? (
        <Empty message="Nothing has all of that. Take one away." />
      ) : (
        <>
          <div className="list-header">
            {tags.map((t) => LABEL.get(t)).join(' + ')} · {cur.items!.length}
            {cur.items!.length >= 40 ? ' best known' : ''}
          </div>
          <MangaGrid mode={st.displayMode} columns={st.columns}>
            {cur.items!.map((x) => (
              <MangaCard
                key={x.id}
                title={x.title}
                cover={x.cover ?? undefined}
                mode={st.displayMode}
                subtitle={[FORMAT[x.format ?? ''], x.score && `${x.score}%`].filter(Boolean).join(' · ')}
                badges={pathOf(x) ? [{ text: 'In library', kind: 'lib' }] : []}
                onClick={() => setOpen(x)}
              />
            ))}
          </MangaGrid>
        </>
      )}
      {open && <ShowDialog show={open} kind={kind} path={pathOf(open)} onClose={() => setOpen(null)} onGo={(to) => nav(to)} />}
    </div>
  );
}
