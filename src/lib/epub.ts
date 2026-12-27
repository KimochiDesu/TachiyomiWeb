// EPUB books picked on this device, read in the browser. The app reads them the same way (EpubFile.kt).
import JSZip from 'jszip';

export interface Epub {
  title?: string;
  author?: string;
  description?: string;
  cover?: Blob;
  /** its chapters as HTML, pictures inside; none for a book of pictures (a comic) */
  parts: { name: string; html: string }[];
  /** the pictures of its pages, in order */
  pictures: { name: string; blob: () => Promise<Blob> }[];
}

/** fewer letters than this: a comic, whose pages are pictures */
const TEXT_BOOK = 3000;
const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
// XHTML, where any tag can close itself; read as HTML, <title/> would swallow the rest
const CLOSED = /<(?!(?:area|base|br|col|embed|hr|image|img|input|link|meta|param|source|track|wbr)\b)([A-Za-z][\w:-]*)([^<>]*)\/>/g;

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** Where a link in the file `from` leads, without the place on that page. */
const pathOf = (from: string, link: string) => {
  const out = from.split('/').slice(0, -1);
  for (const p of decode(link.split('#')[0]).split('/')) p === '..' ? out.pop() : p && p !== '.' && out.push(p);
  return out.join('/');
};
const tags = (el: Document | Element, name: string) => [...el.getElementsByTagNameNS('*', name)];
const words = (el: Element | undefined | null) => el?.textContent?.replace(/\s+/g, ' ').trim() || undefined;

export async function readEpub(file: File): Promise<Epub> {
  const zip = await JSZip.loadAsync(file).catch(() => {
    throw new Error(`${file.name} can't be read: the file may be damaged`);
  });
  const text = async (path: string) => (await zip.file(path)?.async('text'))?.replace(/^\uFEFF/, '');
  const xml = async (path: string) => new DOMParser().parseFromString((await text(path)) ?? '<none/>', 'text/xml');
  const page = async (path: string) => new DOMParser().parseFromString(((await text(path)) ?? '').replace(CLOSED, '<$1$2></$1>'), 'text/html');
  const picture = (path: string) => {
    const f = zip.file(path);
    const type = TYPES[path.split('.').pop()!.toLowerCase()];
    return f && type ? { name: path, type, blob: async () => new Blob([await f.async('arraybuffer')], { type }), data: async () => `data:${type};base64,${await f.async('base64')}` } : null;
  };

  const root = tags(await xml('META-INF/container.xml'), 'rootfile')[0]?.getAttribute('full-path') ?? 'OEBPS/content.opf';
  const opf = await xml(root);
  const items = tags(opf, 'item').map((i) => ({ id: i.getAttribute('id'), path: pathOf(root, i.getAttribute('href') ?? ''), type: i.getAttribute('media-type') ?? '', props: (i.getAttribute('properties') ?? '').split(' ') }));
  const spine = tags(opf, 'itemref').flatMap((r) => items.find((i) => i.id === r.getAttribute('idref') && i.type === 'application/xhtml+xml')?.path ?? []);
  if (!spine.length) throw new Error(`${file.name} has no pages to read. A book locked by its shop can't be opened here.`);

  // every page, with its pictures' paths
  const docs: { path: string; doc: Document; pictures: string[] }[] = [];
  for (const path of spine) {
    const doc = await page(path);
    for (const svg of doc.querySelectorAll('svg')) {
      const inside = svg.querySelector('image');
      if (inside) svg.replaceWith(Object.assign(doc.createElement('img'), { src: inside.getAttribute('xlink:href') ?? inside.getAttribute('href') ?? '' }));
    }
    docs.push({ path, doc, pictures: [...doc.querySelectorAll('img')].map((i) => pathOf(path, i.getAttribute('src') ?? '')) });
  }

  const pictures = docs.flatMap((d) => d.pictures).flatMap((p) => picture(p) ?? []);
  const named = tags(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const cover = items.find((i) => i.props.includes('cover-image')) ?? items.find((i) => i.id === named && i.type.startsWith('image/'));
  const about = {
    title: words(tags(opf, 'title')[0]),
    author: words(tags(opf, 'creator')[0]),
    // often HTML inside the text
    description: words(new DOMParser().parseFromString(tags(opf, 'description')[0]?.textContent ?? '', 'text/html').body),
    cover: await ((cover && picture(cover.path)) ?? pictures[0])?.blob(),
    pictures,
  };
  if (docs.reduce((n, d) => n + (d.doc.body.textContent?.trim().length ?? 0), 0) < TEXT_BOOK) return { ...about, parts: [] };

  // the names in its table of contents; a page's first name is the chapter's, later ones are places in it
  const names = new Map<string, string>();
  const name = (path: string, n: string | undefined) => n && !names.has(path) && names.set(path, n);
  const nav = items.find((i) => i.props.includes('nav'))?.path;
  if (nav) {
    const all = [...(await page(nav)).querySelectorAll('nav')];
    const toc = all.find((n) => n.getAttribute('epub:type') === 'toc') ?? all[0];
    toc?.querySelectorAll('a[href]').forEach((a) => name(pathOf(nav, a.getAttribute('href')!), words(a)));
  }
  const ncx = items.find((i) => i.type === 'application/x-dtbncx+xml')?.path;
  if (!names.size && ncx) for (const p of tags(await xml(ncx), 'navPoint')) name(pathOf(ncx, tags(p, 'content')[0]?.getAttribute('src') ?? ''), words(tags(p, 'navLabel')[0]));

  // shortcut: chapters that share one page of the book count as one, split at their anchors if such books turn up
  const whole = docs.filter((d) => names.has(d.path)).length < 2;
  const parts: Epub['parts'] = [];
  for (const [i, { path, doc, pictures }] of docs.entries()) {
    const imgs = [...doc.querySelectorAll('img')];
    for (const [n, img] of imgs.entries()) {
      const data = await picture(pictures[n])?.data();
      data ? img.setAttribute('src', data) : img.remove();
    }
    const html = doc.body.innerHTML;
    const n = whole ? (words(doc.querySelector('h1, h2, h3'))?.slice(0, 120) ?? `Part ${i + 1}`) : (names.get(path) ?? (parts.length ? undefined : 'Beginning'));
    if (n) parts.push({ name: n, html });
    else parts[parts.length - 1].html += `\n${html}`;
  }
  return { ...about, parts };
}
