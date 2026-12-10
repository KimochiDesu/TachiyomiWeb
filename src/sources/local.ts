import JSZip from 'jszip';
import { chapterId, db, mangaId, MangaStatus, pageId, type LocalSeries } from '../db';
import type { MangasPage, SChapter, SManga, Source } from './types';

export const LOCAL_SOURCE_ID = '0';
const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp|jxl)$/i;
const ARCHIVE = /\.(cbz|zip)$/i;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function toSManga(s: LocalSeries): SManga {
  return {
    url: s.url,
    title: s.title,
    author: s.author,
    artist: s.artist,
    description: s.description,
    genres: s.genres,
    status: s.status,
    thumbnailUrl: `idb-cover:${mangaId(LOCAL_SOURCE_ID, s.url)}`,
  };
}

async function listSeries(sort: 'title' | 'date', query = ''): Promise<MangasPage> {
  let all = await db.localSeries.toArray();
  const q = query.trim().toLowerCase();
  if (q) all = all.filter((s) => s.title.toLowerCase().includes(q));
  all.sort((a, b) => (sort === 'title' ? collator.compare(a.title, b.title) : b.dateAdded - a.dateAdded));
  return { mangas: all.map(toSManga), hasNextPage: false };
}

export const localSource: Source = {
  id: LOCAL_SOURCE_ID,
  name: 'Local source',
  lang: 'other',
  extensionId: 'local',
  supportsLatest: true,
  isLocal: true,
  getPopular: () => listSeries('title'),
  getLatest: () => listSeries('date'),
  search: (_page, query) => listSeries('title', query),
  async getMangaDetails(url) {
    const s = await db.localSeries.get(url);
    if (!s) throw new Error('This entry is no longer in the local source');
    return toSManga(s);
  },
  async getChapterList(url): Promise<SChapter[]> {
    const s = await db.localSeries.get(url);
    if (!s) throw new Error('This entry is no longer in the local source');
    return [...s.chapters]
      .sort((a, b) => b.number - a.number || collator.compare(b.name, a.name))
      .map((c) => ({ url: c.url, name: c.name, chapterNumber: c.number, dateUpload: c.date }));
  },
  async getPageList(chapterUrl) {
    // chapterUrl is `${seriesSlug}/${chapterSlug}`
    const slug = chapterUrl.split('/')[0];
    const chId = chapterId(mangaId(LOCAL_SOURCE_ID, slug), chapterUrl);
    const count = await db.pages.where('chapterId').equals(chId).count();
    return Array.from({ length: count }, (_, i) => `idb-page:${pageId(chId, i)}`);
  },
};

// ---------- Import ----------

export interface ImportProgress {
  message: string;
  done: number;
  total: number;
}

function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || `series-${Date.now()}`
  );
}

function parseChapterNumber(name: string): number {
  const m = name.match(/(?:ch(?:apter)?\.?\s*|#|^|\s)(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : -1;
}

interface PendingChapter {
  name: string;
  images: { name: string; blob: () => Promise<Blob> }[];
}

function mimeFor(name: string) {
  const ext = name.split('.').pop()!.toLowerCase();
  return ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
}

async function readComicInfo(zip: JSZip) {
  const file = Object.values(zip.files).find((f) => /(^|\/)ComicInfo\.xml$/i.test(f.name));
  if (!file) return undefined;
  const xml = new DOMParser().parseFromString(await file.async('text'), 'text/xml');
  const get = (tag: string) => xml.getElementsByTagName(tag)[0]?.textContent?.trim() || undefined;
  return {
    series: get('Series'),
    title: get('Title'),
    number: get('Number'),
    writer: get('Writer'),
    penciller: get('Penciller'),
    summary: get('Summary'),
    genre: get('Genre'),
  };
}

/** Import files picked by the user (cbz/zip archives, images or whole folders) as a local series. */
export async function importLocalSeries(
  files: File[],
  title: string,
  onProgress: (p: ImportProgress) => void,
): Promise<string> {
  const chapters: PendingChapter[] = [];
  const loose = new Map<string, PendingChapter>();
  let info: Awaited<ReturnType<typeof readComicInfo>>;

  const sorted = [...files].sort((a, b) =>
    collator.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name),
  );
  let i = 0;
  for (const file of sorted) {
    onProgress({ message: `Reading ${file.name}`, done: i++, total: sorted.length });
    if (ARCHIVE.test(file.name)) {
      const zip = await JSZip.loadAsync(file);
      info ??= await readComicInfo(zip);
      const images = Object.values(zip.files)
        .filter((f) => !f.dir && IMAGE.test(f.name) && !f.name.startsWith('__MACOSX'))
        .sort((a, b) => collator.compare(a.name, b.name))
        .map((f) => ({ name: f.name, blob: async () => new Blob([await f.async('arraybuffer')], { type: mimeFor(f.name) }) }));
      if (images.length) chapters.push({ name: file.name.replace(ARCHIVE, ''), images });
    } else if (IMAGE.test(file.name)) {
      const parts = (file.webkitRelativePath || file.name).split('/');
      // Images inside a subfolder become one chapter per folder; loose images become one chapter.
      const folder = parts.length > 2 ? parts[parts.length - 2] : parts.length === 2 ? parts[0] : 'Chapter 1';
      if (!loose.has(folder)) loose.set(folder, { name: folder, images: [] });
      loose.get(folder)!.images.push({ name: file.name, blob: async () => file });
    }
  }
  chapters.push(...loose.values());
  if (!chapters.length) throw new Error('No images or .cbz/.zip archives found in the selection');

  const seriesTitle = title.trim() || info?.series || chapters[0].name;
  let slug = slugify(seriesTitle);
  const existing = await db.localSeries.get(slug);
  const mId = mangaId(LOCAL_SOURCE_ID, slug);
  const series: LocalSeries = existing ?? {
    url: slug,
    title: seriesTitle,
    author: info?.writer,
    artist: info?.penciller,
    description: info?.summary,
    genres: info?.genre ? info.genre.split(',').map((g) => g.trim()).filter(Boolean) : [],
    status: MangaStatus.Unknown,
    dateAdded: Date.now(),
    chapters: [],
  };

  let total = chapters.reduce((n, c) => n + c.images.length, 0);
  let done = 0;
  for (const ch of chapters) {
    let chSlug = slugify(ch.name);
    while (series.chapters.some((c) => c.url === `${slug}/${chSlug}`)) chSlug += '-1';
    const chUrl = `${slug}/${chSlug}`;
    const chId = chapterId(mId, chUrl);
    for (let p = 0; p < ch.images.length; p++) {
      onProgress({ message: `Saving ${ch.name}`, done: done++, total });
      await db.pages.put({ id: pageId(chId, p), chapterId: chId, index: p, blob: await ch.images[p].blob() });
    }
    series.chapters.push({
      url: chUrl,
      name: ch.name,
      number: parseChapterNumber(ch.name),
      pages: ch.images.length,
      date: Date.now(),
    });
  }
  if (!existing) {
    const first = await db.pages.get(pageId(chapterId(mId, series.chapters[0].url), 0));
    if (first) await db.covers.put({ id: mId, blob: first.blob });
  }
  await db.localSeries.put(series);
  onProgress({ message: 'Done', done: total, total });
  return slug;
}

export async function deleteLocalSeries(slug: string) {
  const s = await db.localSeries.get(slug);
  if (!s) return;
  const mId = mangaId(LOCAL_SOURCE_ID, slug);
  await db.transaction('rw', [db.pages, db.localSeries, db.covers], async () => {
    for (const c of s.chapters) await db.pages.where('chapterId').equals(chapterId(mId, c.url)).delete();
    await db.localSeries.delete(slug);
    await db.covers.delete(mId);
  });
}
