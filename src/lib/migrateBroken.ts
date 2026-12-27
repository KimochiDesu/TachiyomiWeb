import { isNovel } from './novels';
import { db, displayTitle, mangaId, type Manga } from '../db';
import { getEnabledSources, getSource, localSource } from '../sources';
import type { SManga, Source } from '../sources/types';
import { copyReadProgress, migrateManga, upsertNetworkManga, type MigrateOptions } from './library';
import { repoSource } from './repos';
import { errorMessage } from './store';

/*
 * "Migrate broken entries" (Browse → Migrate): library entries that can't be updated any more — their source isn't
 * installed, or their link on the source is dead (the site moved) — are moved to the same title on a working source,
 * found by its exact title. Entries without an exact match are only listed, to pick by hand.
 */

export type Finding =
  | { kind: 'match'; from: Manga; reason: string; source: Source; hit: SManga; chapters: number }
  | { kind: 'nomatch'; from: Manga; reason: string }
  | { kind: 'error'; from: Manga; reason: string };

export interface ScanProgress {
  done: number;
  total: number;
  findings: Finding[];
}

export const MIGRATE_OPTIONS: MigrateOptions = { chapters: true, categories: true, customInfo: true, deleteDownloads: false, removeOld: true };

export const norm = (t: string) =>
  t
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// at most two requests at a time to any one site, however many entries are checked at once
const busy = new Map<string, number>();
const waiting = new Map<string, (() => void)[]>();
async function perSite<T>(sourceId: string, fn: () => Promise<T>): Promise<T> {
  while ((busy.get(sourceId) ?? 0) >= 2) await new Promise<void>((r) => waiting.set(sourceId, [...(waiting.get(sourceId) ?? []), r]));
  busy.set(sourceId, (busy.get(sourceId) ?? 0) + 1);
  try {
    return await fn();
  } finally {
    busy.set(sourceId, busy.get(sourceId)! - 1);
    const next = waiting.get(sourceId)?.shift();
    next?.();
  }
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

/** The same title on these sources: every exact match, the one with the most chapters first. */
async function findTitle(m: Manga, sources: Source[], strict = false): Promise<{ source: Source; hit: SManga; chapters: number }[]> {
  const want = new Set([m.title, displayTitle(m)].map(norm));
  const found: { source: Source; hit: SManga }[] = [];
  await pool(sources, 6, async (source) => {
    try {
      const page = await perSite(source.id, () => source.search(1, displayTitle(m), {}));
      const hit = page.mangas.find((r) => want.has(norm(r.title)));
      if (hit) found.push({ source, hit });
    } catch (e) {
      // strict: the caller needs to know the site couldn't be searched; otherwise that source is skipped
      if (strict) throw e;
    }
  });
  const counted: { source: Source; hit: SManga; chapters: number }[] = [];
  await pool(found, 4, async ({ source, hit }) => {
    const chapters = await perSite(source.id, () => source.getChapterList(hit.url))
      .then((l) => l.length)
      .catch(() => -1);
    if (chapters > 0) counted.push({ source, hit, chapters });
  });
  return counted.sort((a, b) => b.chapters - a.chapters);
}

/** Checks every library entry; reports progress as it goes. */
export async function scanBroken(onProgress: (p: ScanProgress) => void, signal: AbortSignal): Promise<ScanProgress> {
  const library = (await db.manga.where('favorite').equals(1).toArray()).filter((m) => m.sourceId !== localSource.id);
  const p: ScanProgress = { done: 0, total: library.length, findings: [] };
  onProgress({ ...p });
  await pool(library, 12, async (m) => {
    if (signal.aborted) return void p.done++;
    try {
      const source = getSource(m.sourceId);
      const all = getEnabledSources(isNovel(m)).filter((s) => !s.isLocal);
      let reason: string;
      let order: Source[];
      if (!source) {
        reason = 'Source not installed';
        // sources in its language (when known)
        const lang = repoSource(m.sourceId)?.lang;
        order = lang ? all.filter((s) => s.lang === lang || s.lang === 'all') : all;
      } else {
        const alive = await perSite(source.id, () => source.getMangaDetails(m.url))
          .then(() => true)
          .catch(() => false);
        if (alive) return;
        reason = `Link doesn't work on ${source.name}`;
        // the same source first (the site moved), then the others
        order = all.filter((s) => s.id !== source.id && (s.lang === source.lang || s.lang === 'all'));
        // when the site can't be searched either, it's the site that's unreachable (down, Cloudflare), not the link:
        // nothing is proposed for it
        const same = await findTitle(m, [source], true).catch((e) => {
          p.findings.push({ kind: 'error', from: m, reason: `Couldn't reach ${source.name}: ${errorMessage(e)}` });
          return null;
        });
        if (!same) return;
        if (same[0]) {
          // found at the same link: it works after all (a passing error)
          if (mangaId(source.id, same[0].hit.url) === m.id) return;
          p.findings.push({ kind: 'match', from: m, reason, ...same[0] });
          return;
        }
      }
      if (m.merged?.length) {
        p.findings.push({ kind: 'nomatch', from: m, reason: `${reason}; merged entries are left to migrate by hand` });
        return;
      }
      const best = (await findTitle(m, order))[0];
      p.findings.push(best ? { kind: 'match', from: m, reason, ...best } : { kind: 'nomatch', from: m, reason });
    } catch (e) {
      p.findings.push({ kind: 'error', from: m, reason: errorMessage(e) });
    } finally {
      p.done++;
      onProgress({ ...p, findings: [...p.findings] });
    }
  });
  return p;
}

/** Migrates the found matches one at a time; returns the ones that failed. */
export async function migrateFound(
  matches: Extract<Finding, { kind: 'match' }>[],
  onProgress: (done: number) => void,
): Promise<{ from: Manga; error: string }[]> {
  const failed: { from: Manga; error: string }[] = [];
  let done = 0;
  for (const f of matches) {
    try {
      const to = await upsertNetworkManga(f.source.id, f.hit);
      if (to.id !== f.from.id) await migrateManga(f.from, to, MIGRATE_OPTIONS);
    } catch (e) {
      failed.push({ from: f.from, error: errorMessage(e) });
    }
    onProgress(++done);
  }
  return failed;
}

export interface LostProgress {
  from: Manga;
  to: Manga;
  oldRead: number;
}

/**
 * Migrated entries that came over with no chapter read while the entry they came from had some (before chapter
 * numbers were read from chapter names, sources without numbers got none). A migrated entry keeps the date the
 * old one was added to the library, which pairs them.
 */
export async function findLostProgress(): Promise<LostProgress[]> {
  const all = await db.manga.toArray();
  const old = new Map<number, Manga[]>();
  for (const m of all) if (m.favorite !== 1 && m.dateAdded > 0) old.set(m.dateAdded, [...(old.get(m.dateAdded) ?? []), m]);
  const readCount = (id: string) =>
    db.chapters
      .where('mangaId')
      .equals(id)
      .filter((c) => c.read)
      .count();
  const out: LostProgress[] = [];
  for (const to of all) {
    if (to.favorite !== 1) continue;
    const names = new Set([to.title, displayTitle(to)].map(norm));
    const candidates = (old.get(to.dateAdded) ?? []).filter((o) => o.id !== to.id && (names.has(norm(o.title)) || names.has(norm(displayTitle(o)))));
    if (!candidates.length || (await readCount(to.id)) > 0) continue;
    let best: LostProgress | undefined;
    for (const from of candidates) {
      const oldRead = await readCount(from.id);
      if (oldRead > 0 && (!best || oldRead > best.oldRead)) best = { from, to, oldRead };
    }
    if (best) out.push(best);
  }
  return out;
}

/** Copies the read progress for these; returns how many chapters were marked for each. */
export async function restoreProgress(list: LostProgress[]): Promise<number[]> {
  const done: number[] = [];
  for (const l of list) done.push(await copyReadProgress(l.from, l.to));
  return done;
}
