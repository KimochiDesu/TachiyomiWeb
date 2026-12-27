// Manhwa and webtoons open as one long strip, manga in pages: told by a series' tags, its source, or the shape of its
// pages. The app does the same (MangaType.kt, ReaderViewModel.pageSeen).
const TAGS = /manhwa|webtoon|long strip|манхва/i;
const SOURCES = /webtoon|manhwa|manwha|toonily|toomics|hiperdex|manytoon|mangatoon/i;

export const isStripSeries = (genres: string[], source = '') => genres.some((g) => TAGS.test(g)) || SOURCES.test(source);

/** Far taller than a book's page (about 1.4 times its width). */
export const isTallPage = (width: number, height: number) => width > 0 && height > width * 1.8;

/** From the pages seen so far: at least two tall ones, and more than half. A cover or credits page may be anything. */
export function looksLikeStrip(tall: boolean[]) {
  const n = tall.filter(Boolean).length;
  return n >= 2 && n * 2 > tall.length;
}
