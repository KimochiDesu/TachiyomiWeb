// Your own books (sources/local.ts), kept on the server too so that the app and your other browsers have them:
// server/books.mjs. The admins set how much space each person has; a book that isn't taken stays in this browser only.
import { db } from '../db';
import { importLocalSeries, LOCAL_SOURCE_ID, localSource, type ImportProgress } from '../sources/local';
import { waitsForWifi } from './downloads';
import { refreshManga, setFavorite, upsertNetworkManga } from './library';
import { errorMessage, toast } from './store';

interface ServerBook {
  id: string;
  name: string;
  title: string;
  size: number;
}
export interface ServerBooks {
  books: ServerBook[];
  /** bytes: what they take, and the space each person has (0: the server keeps none) */
  used: number;
  limit: number;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/__account/books${path}`, { credentials: 'same-origin', ...init });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error ?? 'Your server didn’t answer');
  return body;
}
export const serverBooks = () => call<ServerBooks>('');

// one at a time, also between tabs (without a secure address there are no locks: then only in this tab)
let last: Promise<unknown> = Promise.resolve();
function alone<T>(run: () => Promise<T>): Promise<T> {
  const next = last.catch(() => {}).then(() => (navigator.locks ? (navigator.locks.request('tw-books', run) as Promise<T>) : run()));
  last = next;
  return next;
}

async function intoLibrary(files: File[], title: string, onProgress: (p: ImportProgress) => void) {
  const slug = await importLocalSeries(files, title, onProgress);
  const manga = await upsertNetworkManga(LOCAL_SOURCE_ID, await localSource.getMangaDetails(slug));
  if (!manga.favorite) await setFavorite(manga, true);
  await refreshManga(manga); // a book added to a series that's there already
  return slug;
}

const isHere = (slug: string, id: string) =>
  db.localSeries.where('url').equals(slug).modify((s) => {
    s.books = [...new Set([...(s.books ?? []), id])];
  });

/** Files picked in this browser: into the library, then the books among them to the server. */
export function addBooks(files: File[], title: string, onProgress: (p: ImportProgress) => void) {
  // one from another device may be on its way in
  onProgress({ message: 'Getting ready', done: 0, total: 0 });
  return alone(async () => {
    const slug = await intoLibrary(files, title, onProgress);
    const books = files.filter((f) => /\.(epub|pdf)$/i.test(f.name));
    const name = (await db.localSeries.get(slug))?.title ?? '';
    let sent = 0;
    try {
      if (books.length && !(await serverBooks()).limit) return toast('Added to your library, on this device only'), slug;
      for (const f of books) {
        onProgress({ message: `Sending ${f.name} to your server`, done: sent, total: books.length });
        const { book } = await call<{ book: ServerBook }>(`?${new URLSearchParams({ name: f.name, title: name, size: String(f.size) })}`, { method: 'PUT', body: f });
        await isHere(slug, book.id);
        sent++;
      }
      toast(sent ? 'Added to your library, on your other devices too' : 'Added to your library, on this device only');
    } catch (e) {
      toast(`Added to your library, but ${sent ? 'not all of it is' : 'it isn’t'} on your other devices: ${errorMessage(e)}`, undefined, 8000);
    }
    return slug;
  });
}

/** Books you added on another device that this browser doesn't have yet. */
export const fetchBooks = () =>
  alone(async () => {
    const { books } = await serverBooks();
    const have = new Set((await db.localSeries.toArray()).flatMap((s) => s.books ?? []));
    let added = 0;
    for (const b of books) {
      if (have.has(b.id) || waitsForWifi()) continue;
      try {
        const res = await fetch(`/__account/books/${b.id}`, { credentials: 'same-origin' });
        if (!res.ok) continue;
        await isHere(await intoLibrary([new File([await res.blob()], b.name)], b.title, () => {}), b.id);
        added++;
      } catch (e) {
        console.warn('book', b.name, e);
        if ((e as Error).name === 'QuotaExceededError') break;
      }
    }
    if (added) toast(added === 1 ? 'A book from your other devices was added to your library' : `${added} books from your other devices were added to your library`);
  });

/** Takes an entry's books off the server, so they don't come back here. */
export async function forgetBooks(slug: string) {
  for (const id of (await db.localSeries.get(slug))?.books ?? []) await call(`/${id}`, { method: 'DELETE' });
}
