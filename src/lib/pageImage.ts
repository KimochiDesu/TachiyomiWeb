// What the reader does with a page's picture: its blank borders, saving and sharing it, and page bookmarks.
import { db, pageId, type Chapter, type Manga } from '../db';
import { storedBlob } from './images';
import { proxied } from './net';

/** Parts of the picture to leave out on each side (0..1), or null when there's no border worth cutting. */
export type Crop = { top: number; right: number; bottom: number; left: number };

/** Finds plain white or black borders around a page. */
export function findBorders(img: HTMLImageElement): Crop | null {
  const scale = Math.min(1, 400 / img.naturalWidth, 3000 / img.naturalHeight);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  if (w < 20 || h < 20) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  let px: Uint8ClampedArray;
  try {
    px = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null; // a picture from another site that the browser won't let a page look into
  }
  return bordersOf(px, w, h);
}

export function bordersOf(px: Uint8ClampedArray, w: number, h: number): Crop | null {
  const light = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  };
  /** the line is one colour, white or black, but for a few specks */
  const blank = (n: number, at: (i: number) => number) => {
    let white = 0;
    let black = 0;
    for (let i = 0; i < n; i++) {
      const v = at(i);
      if (v > 232) white++;
      else if (v < 24) black++;
    }
    return Math.max(white, black) >= n * 0.995;
  };
  const count = (max: number, line: (i: number) => boolean) => {
    let n = 0;
    while (n < max && line(n)) n++;
    return n;
  };
  const top = count(h, (y) => blank(w, (x) => light(x, y)));
  if (top === h) return null; // an empty page
  const bottom = count(h - top, (y) => blank(w, (x) => light(x, h - 1 - y)));
  // the sides between them: a page number under the picture doesn't count
  const inner = h - top - bottom;
  const left = count(w, (x) => blank(inner, (y) => light(x, top + y)));
  const right = count(w - left, (x) => blank(inner, (y) => light(w - 1 - x, top + y)));
  // a pixel of the border stays, and more than 40% is a mostly empty page, not a border
  const side = (n: number, of: number) => Math.min(0.4, Math.max(0, n - 1) / of);
  const c = { top: side(top, h), right: side(right, w), bottom: side(bottom, h), left: side(left, w) };
  return c.top + c.bottom > 0.01 || c.left + c.right > 0.01 ? c : null;
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const VIEW_BOX = typeof CSS !== 'undefined' && CSS.supports('object-view-box', 'inset(1%)');
/** The CSS that shows the picture without its borders, where the browser can. */
export const cropCss = (c: Crop) => (VIEW_BOX ? `inset(${pct(c.top)} ${pct(c.right)} ${pct(c.bottom)} ${pct(c.left)})` : null);
/** Elsewhere (Firefox, Safari): a cut copy of the picture, as its address. */
export async function cropCopy(img: HTMLImageElement, c: Crop): Promise<string | null> {
  const x = Math.round(c.left * img.naturalWidth);
  const y = Math.round(c.top * img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth - x - Math.round(c.right * img.naturalWidth);
  canvas.height = img.naturalHeight - y - Math.round(c.bottom * img.naturalHeight);
  canvas.getContext('2d')?.drawImage(img, -x, -y);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  return blob && URL.createObjectURL(blob);
}

/** A page's own picture file, from the site or from a download. */
export async function pageBlob(ref: string): Promise<Blob> {
  if (/^(idb|pdf)-page:/.test(ref)) {
    const blob = await storedBlob(ref);
    if (!blob) throw new Error('This page isn’t downloaded any more');
    return blob;
  }
  const res = await fetch(proxied(ref)!);
  if (!res.ok) throw new Error(`The picture didn’t load (HTTP ${res.status})`);
  return res.blob();
}

/** The same as something chats and phones take (AVIF and the like become JPEG). */
export async function shareableBlob(ref: string): Promise<Blob> {
  const blob = await pageBlob(ref);
  if (/^image\/(jpeg|png|webp|gif)$/.test(blob.type)) return blob;
  const bmp = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('This picture can’t be shared'))), 'image/jpeg', 0.92));
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
export function pageFileName(title: string, chapter: string, index: number, type: string) {
  const clean = `${title} - ${chapter} - ${String(index + 1).padStart(3, '0')}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 150);
  return `${clean}.${EXT[type] ?? 'jpg'}`;
}

/** A small copy for the Page bookmarks screen, which then needn't ask the site for whole chapters. */
async function thumbnail(blob: Blob): Promise<string | undefined> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 240 / bmp.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    // of a long strip, the top part
    canvas.height = Math.min(Math.round(bmp.height * scale), 400);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, Math.round(bmp.height * scale));
    bmp.close();
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

export async function addPageMark(manga: Manga, chapter: Chapter, index: number, ref: string) {
  const thumb = await pageBlob(ref).then(thumbnail).catch(() => undefined);
  await db.pageMarks.put({ id: pageId(chapter.id, index), mangaId: manga.id, chapterId: chapter.id, page: index, chapterName: chapter.name, added: Date.now(), thumb });
}
