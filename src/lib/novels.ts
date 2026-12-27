// Light novels (LNReader's plugins, run by server/novels.mjs) are kept like manga: same tables, library, updates and
// history. What tells them apart is their source's id, a negative number; Tachiyomi's are never negative.
import type { Chapter, Manga } from '../db';
import { createStore } from './store';

export const isNovelSource = (sourceId: string) => sourceId.startsWith('-');
export const isNovel = (m: Pick<Manga, 'sourceId'>) => isNovelSource(m.sourceId);

/** What the Library shows: the button beside its title and a tap on Library in the menu switch it, as in the app. */
export const librarySide = createStore<'manga' | 'novel'>(sessionStorage.getItem('library-side') === 'novel' ? 'novel' : 'manga');
export function switchLibrarySide() {
  librarySide.set((s) => (s === 'manga' ? 'novel' : 'manga'));
  sessionStorage.setItem('library-side', librarySide.get());
  window.scrollTo(0, 0);
}

/** Whether a chapter is text: a novel's, or one of a book (EPUB) from this device (sources/local.ts). */
export const isTextChapter = (chapterId: string) => isNovelSource(chapterId) || (chapterId.startsWith('0::') && chapterId.includes('/text~'));

/** Where you are in a chapter: text has no pages, its lastPageRead is how many percent of it were read. */
export const placeText = (c: Pick<Chapter, 'id' | 'lastPageRead'>) => (isTextChapter(c.id) ? `${c.lastPageRead}% read` : `Page ${c.lastPageRead + 1}`);

// ---------- a chapter's text ----------
const KEEP = new Set(
  'P BR HR DIV SECTION ARTICLE H1 H2 H3 H4 H5 H6 BLOCKQUOTE PRE CODE UL OL LI DL DT DD TABLE THEAD TBODY TFOOT TR TD TH CAPTION FIGURE FIGCAPTION B STRONG I EM U S DEL INS SUB SUP SMALL MARK SPAN RUBY RT RP Q CITE'.split(' '),
);
/** gone with everything in them; other tags only lose the tag */
const DROP = new Set('SCRIPT STYLE NOSCRIPT TEMPLATE IFRAME OBJECT EMBED SVG MATH FORM INPUT BUTTON SELECT TEXTAREA AUDIO VIDEO CANVAS HEAD TITLE LINK META'.split(' '));

/**
 * The text a source sent, made of new elements: only plain text tags without their attributes, and pictures through
 * the server. Nothing in it can run or load on its own, whatever the site put there.
 */
export function cleanChapter(html: string, sourceId: string, webUrl: string | null | undefined): DocumentFragment {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = document.createDocumentFragment();
  const copy = (from: Node, to: Node) => {
    for (const n of from.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) to.appendChild(document.createTextNode(n.textContent ?? ''));
      if (!(n instanceof Element)) continue;
      const tag = n.tagName.toUpperCase();
      if (DROP.has(tag) || /display\s*:\s*none/i.test(n.getAttribute('style') ?? '')) continue;
      if (tag === 'IMG') {
        const src = pictureUrl(n.getAttribute('src') || n.getAttribute('data-src'), sourceId, webUrl);
        if (src) to.appendChild(Object.assign(document.createElement('img'), { alt: n.getAttribute('alt') ?? '', src }));
        continue;
      }
      if (!KEEP.has(tag)) {
        copy(n, to);
        continue;
      }
      const el = document.createElement(tag);
      for (const a of ['colspan', 'rowspan', 'dir', 'lang']) if (n.hasAttribute(a)) el.setAttribute(a, n.getAttribute(a)!);
      copy(n, el);
      to.appendChild(el);
    }
  };
  copy(doc.body, out);
  return out;
}

function pictureUrl(src: string | null, sourceId: string, webUrl: string | null | undefined) {
  if (!src) return null;
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(src)) return src;
  try {
    const url = new URL(src, webUrl || undefined);
    return /^https?:$/.test(url.protocol) ? `/ext/sources/${sourceId}/image?url=${encodeURIComponent(url.href)}` : null;
  } catch {
    return null;
  }
}
