// Which episodes of a show aren't in the manga, and which only tell what was before.
import { useEffect, useState } from 'react';
import type { Episode } from '../db';
import { getMarks, getShow, type Marks } from './anilist';

const known = new Map<string, Promise<Marks>>();

/** Says "Filler" or "Recap" for an episode, or ''. */
export function useMarks(title: string | undefined) {
  const [marks, setMarks] = useState<Marks | null>(null);
  useEffect(() => {
    if (!title) return;
    let live = true;
    setMarks(null);
    if (!known.has(title)) known.set(title, getShow('anime', title).then((s) => (s ? getMarks(s.id) : { filler: [], recap: [] })));
    known.get(title)!.then(
      (m) => live && setMarks(m),
      // asked again the next time
      () => known.delete(title),
    );
    return () => {
      live = false;
    };
  }, [title]);
  return (e: Pick<Episode, 'episodeNumber' | 'fillermark'>) => (e.fillermark || marks?.filler.includes(e.episodeNumber) ? 'Filler' : marks?.recap.includes(e.episodeNumber) ? 'Recap' : '');
}
