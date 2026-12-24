import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Chapter, type Episode } from '../db';
import { countLeft, paceOf, timeLeftText } from '../lib/timeLeft';

/** " · about 6 hours to finish", from the time your last chapters took; nothing before you've read any. */
export function ReadingTimeLeft({ chapters }: { chapters: Chapter[] }) {
  const pace = useLiveQuery(async () => {
    const ids = new Map(chapters.map((c) => [c.id, c.read]));
    // under 20 seconds: only opened
    const recent = (await db.history.orderBy('lastRead').reverse().limit(300).toArray()).filter((h) => h.timeRead > 20_000);
    const read = await db.chapters.bulkGet(recent.map((h) => h.chapterId));
    const all = recent.filter((_, i) => read[i]?.read);
    return paceOf(all.filter((h) => ids.has(h.chapterId)).map((h) => h.timeRead), all.map((h) => h.timeRead));
  }, [chapters]);
  return <Left ms={(pace ?? 0) * countLeft(chapters.map((c) => ({ number: c.chapterNumber, done: c.read })))} />;
}

/** The same for an anime, from how long its episodes are. */
export function WatchingTimeLeft({ episodes }: { episodes: Episode[] }) {
  const known = episodes.filter((e) => e.totalSeconds > 0).map((e) => e.totalSeconds);
  return <Left ms={paceOf([], known) * 1000 * countLeft(episodes.map((e) => ({ number: e.episodeNumber, done: e.seen })))} />;
}

function Left({ ms }: { ms: number }) {
  const text = timeLeftText(ms);
  return text ? <span className="muted small-text"> · {text}</span> : null;
}
