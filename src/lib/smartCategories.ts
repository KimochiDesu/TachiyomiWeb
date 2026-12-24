// Categories that fill themselves: a category's rule (genres, status) decides which series of the library are in it.
// The result is written into each series' categories, so everything that uses those (library, updates, the app) just
// works. Every device comes to the same answer, so it doesn't matter which one does it.
import { liveQuery } from 'dexie';
import { db, type Anime, type Manga } from '../db';
import { hasRule, sorted } from './categoryRules';

async function wrong(kind: 'manga' | 'anime') {
  const smart = (await (kind === 'manga' ? db.categories : db.animeCategories).toArray()).filter((c) => hasRule(c.rule));
  if (!smart.length) return [];
  const table = kind === 'manga' ? db.manga : db.anime;
  // one whose details aren't loaded yet has no genres to go by
  const list = (await table.where('favorite').equals(1).toArray()) as (Manga | Anime)[];
  return list.filter((s) => s.initialized && sorted(s as Manga, smart)).map((s) => ({ id: s.id, smart }));
}

/** Keeps them filled: looks again whenever a rule or a series of the library changes. */
export function startSmartCategories() {
  for (const kind of ['manga', 'anime'] as const) {
    liveQuery(() => wrong(kind)).subscribe({
      next: async (list) => {
        if (!list.length) return;
        const table = kind === 'manga' ? db.manga : db.anime;
        await db.transaction('rw', table, async () => {
          for (const { id, smart } of list) {
            // as it is now: it may have changed since
            const s = (await table.get(id)) as Manga | undefined;
            const categories = s?.favorite === 1 ? sorted(s, smart) : null;
            if (categories) await table.update(id, { categories });
          }
        }).catch((e) => console.warn('smart categories:', e));
      },
      error: (e) => console.warn('smart categories:', e),
    });
  }
}
