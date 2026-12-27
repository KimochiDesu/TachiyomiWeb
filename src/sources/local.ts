import JSZip from 'jszip';
import { chapterId, db, mangaId, MangaStatus, pageId, type LocalSeries } from '../db';
import { readEpub } from '../lib/epub';
import { drawPdfPage, openPdf, pdfFileId } from '../lib/pdf';
import type { MangasPage, SChapter, SManga, Source } from './types';

export const LOCAL_SOURCE_ID = '0';
const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp|jxl)$/i;
const ARCHIVE = /\.(cbz|zip)$/i;
const EPUB = /\.epub$/i;
const PDF = /\.pdf$/i;
/** the ending of the files that can be imported, for file pickers */
export const IMPORT_TYPES = '.epub,.pdf,.cbz,.zip,image/*';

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
    const pdf = chapterUrl.includes('/pdf~') && (await db.localSeries.get(slug))?.chapters.find((c) => c.url === chapterUrl);
    if (pdf) return Array.from({ length: pdf.pages }, (_, i) => `pdf-page:${chId}#${i}`);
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
  /** what its address starts with: 'text~' for a book's text (lib/novels.ts), 'pdf~' for a PDF, kept as one file */
  kind?: 'text~' | 'pdf~';
  pages?: number;
  number?: number;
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

/**
 * Imports files picked by the user (books, cbz/zip archives, images or whole folders) as a local series, kept in this
 * browser. lib/books.ts sends the books to the server too; the rest of the local source isn't synced (lib/sync.ts).
 */
export async function importLocalSeries(
  files: File[],
  title: string,
  onProgress: (p: ImportProgress) => void,
): Promise<string> {
  const chapters: PendingChapter[] = [];
  const loose = new Map<string, PendingChapter>();
  let info: Awaited<ReturnType<typeof readComicInfo>>;
  let cover: Blob | undefined;
  const books = files.filter((f) => EPUB.test(f.name)).length;

  const sorted = [...files].sort((a, b) =>
    collator.compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name),
  );
  let i = 0;
  for (const file of sorted) {
    onProgress({ message: `Reading ${file.name}`, done: i++, total: sorted.length });
    if (EPUB.test(file.name)) {
      const book = await readEpub(file);
      const name = book.title ?? file.name.replace(EPUB, '');
      info ??= { series: name, writer: book.author, summary: book.description, title: undefined, number: undefined, penciller: undefined, genre: undefined };
      cover ??= book.cover;
      for (const p of book.parts) {
        const text = new Blob([JSON.stringify({ html: p.html, webUrl: null })], { type: 'application/json' });
        chapters.push({ name: books > 1 ? `${name}: ${p.name}` : p.name, kind: 'text~', number: chapters.length + 1, images: [{ name: p.name, blob: async () => text }] });
      }
      if (!book.parts.length && book.pictures.length) chapters.push({ name, images: book.pictures });
    } else if (PDF.test(file.name)) {
      const doc = await openPdf(file);
      cover ??= await drawPdfPage(doc, 0);
      chapters.push({ name: file.name.replace(PDF, ''), kind: 'pdf~', pages: doc.numPages, images: [{ name: file.name, blob: async () => file }] });
      await doc.loadingTask.destroy();
    } else if (ARCHIVE.test(file.name)) {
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
  if (!chapters.length) throw new Error('No books (EPUB, PDF), .cbz/.zip archives or images found in the selection');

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
  // a book's chapters count on from those already there
  const before = Math.max(0, ...series.chapters.filter((c) => c.url.includes('/text~')).map((c) => c.number));
  for (const ch of chapters) {
    let chSlug = (ch.kind ?? '') + slugify(ch.name);
    while (series.chapters.some((c) => c.url === `${slug}/${chSlug}`)) chSlug += '-1';
    const chUrl = `${slug}/${chSlug}`;
    const chId = chapterId(mId, chUrl);
    for (let p = 0; p < ch.images.length; p++) {
      onProgress({ message: `Saving ${ch.name}`, done: done++, total });
      // the PDF itself isn't a page of the chapter: its pages are drawn from it
      const id = ch.kind === 'pdf~' ? pdfFileId(chId) : pageId(chId, p);
      await db.pages.put({ id, chapterId: ch.kind === 'pdf~' ? id : chId, index: p, blob: await ch.images[p].blob() });
    }
    series.chapters.push({
      url: chUrl,
      name: ch.name,
      number: ch.number ? before + ch.number : parseChapterNumber(ch.name),
      pages: ch.pages ?? ch.images.length,
      date: Date.now(),
    });
  }
  if (!existing) {
    cover ??= (await db.pages.get(pageId(chapterId(mId, series.chapters[0].url), 0)))?.blob;
    if (cover?.type.startsWith('image/')) await db.covers.put({ id: mId, blob: cover });
  }
  await db.localSeries.put(series);
  onProgress({ message: 'Done', done: total, total });
  // ask the browser not to clear it when space runs low
  void navigator.storage?.persist?.().catch(() => {});
  return slug;
}

export async function deleteLocalSeries(slug: string) {
  const s = await db.localSeries.get(slug);
  if (!s) return;
  const mId = mangaId(LOCAL_SOURCE_ID, slug);
  await db.transaction('rw', [db.pages, db.localSeries, db.covers], async () => {
    const ids = s.chapters.map((c) => chapterId(mId, c.url));
    await db.pages.where('chapterId').anyOf([...ids, ...ids.map(pdfFileId)]).delete();
    await db.localSeries.delete(slug);
    await db.covers.delete(mId);
  });
}
