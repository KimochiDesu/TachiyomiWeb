// At the end of a chapter: what people on this server said about it, covered for whoever hasn't read that far.
import { useState } from 'react';
import type { Chapter, Manga } from '../db';
import { seriesOf } from '../lib/social';
import { CommentsPanel, useComments } from './Comments';
import { Icon } from './ui';

export function ChapterTalk({ manga, chapter }: { manga: Manga; chapter: Chapter }) {
  const [open, setOpen] = useState(false);
  const { available, list } = useComments('manga', manga.title);
  if (!available) return null;
  const n = list?.filter((c) => c.chapter === chapter.chapterNumber && !c.deleted).length ?? 0;
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <button className="btn tonal small" onClick={() => setOpen(true)}>
        <Icon name="forum" /> {n ? `Talk about this chapter (${n})` : 'Talk about this chapter'}
      </button>
      {open && (
        <CommentsPanel kind="manga" title={manga.title} series={{ ...seriesOf(manga), title: manga.title, kind: 'manga' }} chapter={chapter.chapterNumber} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
