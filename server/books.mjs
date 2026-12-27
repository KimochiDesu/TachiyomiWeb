// Books (EPUB, PDF) people add on the website, kept so their app and other browsers get them too (src/lib/books.ts,
// TwBooks in the app). Each person sees only their own.
//   GET    /__account/books                     { books: [{ id, name, title, size, at }], used, limit, maxSize } (bytes)
//   PUT    /__account/books?name=…&title=…&size=…  the file itself → { book }; title: the entry it belongs to
//   GET    /__account/books/<id>                the file
//   DELETE /__account/books/<id>                devices that have it keep their copy
//   POST   /__admin/books { limitMb }           the space each person has; 0: none (server/admin.mjs)
//
//   BOOKS_DIR      where they go (default: books/ next to users.json, so data/books)
//   BOOK_MAX_MB    the largest file (default 95: Cloudflare takes no more than 100 MB)
// Someone can share theirs in Social (server/social.mjs): whoever adds it gets a book of their own, in their own space.
// The nightly backups leave them out: they'd be copied again every night.
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { emit } from './social.mjs';
import { USERS_FILE, UserError } from './users.mjs';

export const BOOKS_DIR = resolve(process.env.BOOKS_DIR ?? join(dirname(USERS_FILE), 'books'));
const SETTINGS = join(dirname(USERS_FILE), 'books.json');
const MAX = (Number(process.env.BOOK_MAX_MB) || 95) * 1024 * 1024;
const MB = 1024 * 1024;
const MOST_MB = 10_000_000;

const readJson = (file, otherwise) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return otherwise;
    throw e; // a damaged list must not be taken for an empty one and written over
  }
};
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value));
  renameSync(`${file}.tmp`, file);
}

export const booksStatus = () => ({ limitMb: readJson(SETTINGS, { limitMb: 500 }).limitMb, dir: BOOKS_DIR, maxSize: MAX });
export function setBooks({ limitMb }) {
  if (!Number.isSafeInteger(limitMb) || limitMb < 0 || limitMb > MOST_MB) throw new UserError(`Choose a number of MB from 0 to ${MOST_MB}`);
  writeJson(SETTINGS, { limitMb });
  return booksStatus();
}

const folder = (user) => join(BOOKS_DIR, user);
const list = (user) => readJson(join(folder(user), 'index.json'), []);
const usedBy = (user) => list(user).reduce((n, b) => n + b.size, 0);
export const removeBooksOf = (user) => user && rmSync(folder(user), { recursive: true, force: true });

/** Books of someone's as Social shares them; throws when one isn't theirs (anymore). */
export function sharedBooks(user, ids) {
  const wanted = Array.isArray(ids) ? [...new Set(ids)].slice(0, 50) : [];
  const books = list(user).filter((b) => wanted.includes(b.id));
  if (!books.length || books.length !== wanted.length) throw new UserError("This book isn't on the server");
  // a source nobody has: an app from before this looks for the title instead
  return { kind: 'book', sourceId: '-1', url: `book:${books.map((b) => b.id).sort().join(',')}`, title: books[0].title, sourceName: books[0].name.split('.').pop().toUpperCase(), books: books.map((b) => b.id), size: books.reduce((n, b) => n + b.size, 0) };
}

/** Gives someone's books to another person, who keeps them whatever the first does with theirs. */
export function giveBooks(from, to, ids) {
  const mine = list(to);
  const books = list(from).filter((b) => ids.includes(b.id) && !mine.some((m) => m.id === b.id));
  if (ids.some((id) => ![...mine, ...books].some((b) => b.id === id))) throw new UserError("This book isn't on the server anymore: ask for it again");
  if (!books.length) return;
  checkRoom(to, books.reduce((n, b) => n + b.size, 0));
  mkdirSync(folder(to), { recursive: true });
  for (const b of books) {
    const [theirs, copy] = [join(folder(from), b.id), join(folder(to), b.id)];
    rmSync(copy, { force: true });
    try {
      linkSync(theirs, copy); // the same file on the disk, until the last one deletes theirs
    } catch {
      copyFileSync(theirs, copy); // a disk that can't
    }
  }
  writeJson(join(folder(to), 'index.json'), [...mine, ...books.map((b) => ({ ...b, at: Date.now() }))]);
  emit(to, { type: 'books' });
}

/** the size of the uploads under way, by person: it counts towards the limit too */
const coming = new Map();
function checkRoom(user, size) {
  const { limitMb } = booksStatus();
  if (!limitMb) throw new UserError('This server keeps no books');
  const used = usedBy(user) + (coming.get(user) ?? 0);
  if (used + size > limitMb * MB) throw new UserError(`There's no room for it: your books can take up to ${limitMb} MB on the server, and ${(used / MB).toFixed(1)} MB is used`);
}

async function take(req, user, url) {
  const text = (k) => (url.searchParams.get(k) ?? '').trim().slice(0, 200);
  const name = text('name');
  const ext = /\.(epub|pdf)$/i.exec(name)?.[1].toLowerCase();
  if (!ext) throw new UserError('Only EPUB and PDF books can be kept on the server');
  // said beforehand, so one that doesn't fit is refused before it's sent
  const size = Number(url.searchParams.get('size'));
  if (!Number.isSafeInteger(size) || size < 1) throw new UserError('How large is the book?');
  if (size > MAX) throw new UserError(`The server takes books of up to ${Math.round(MAX / MB)} MB`);
  checkRoom(user, size);

  coming.set(user, (coming.get(user) ?? 0) + size);
  const tmp = join(folder(user), `${randomUUID()}.tmp`);
  try {
    mkdirSync(folder(user), { recursive: true });
    const hash = createHash('sha256');
    let got = 0;
    let head = Buffer.alloc(0);
    const check = new Transform({
      transform(chunk, _enc, done) {
        if ((got += chunk.length) > size) return done(new UserError('The book is larger than it said'));
        if (head.length < 1024) head = Buffer.concat([head, chunk]).subarray(0, 1024);
        hash.update(chunk);
        done(null, chunk);
      },
    });
    await pipeline(req, check, createWriteStream(tmp));
    if (got !== size) throw new UserError('Not all of the book arrived: try again');
    if (ext === 'pdf' ? !head.includes('%PDF-') : head.toString('latin1', 0, 4) !== 'PK\x03\x04') throw new UserError(`This isn't ${ext === 'pdf' ? 'a PDF' : 'an EPUB'} file`);
    const id = hash.digest('hex').slice(0, 32);
    const had = list(user);
    const same = had.find((b) => b.id === id);
    if (same) return same;
    const book = { id, name, title: text('title') || name.replace(/\.\w+$/, ''), size, at: Date.now() };
    renameSync(tmp, join(folder(user), id));
    writeJson(join(folder(user), 'index.json'), [...had, book]);
    emit(user, { type: 'books' });
    return book;
  } finally {
    rmSync(tmp, { force: true });
    coming.set(user, coming.get(user) - size);
  }
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

/** /__account/books and what's under it: answers the request. */
export async function handleBooks(req, res) {
  try {
    const user = req.user?.id ?? 'local';
    const url = new URL(req.url, 'http://localhost');
    const id = /^\/__account\/books\/([a-f0-9]{32})$/.exec(url.pathname)?.[1];
    if (!id) {
      if (url.pathname !== '/__account/books') return send(res, 404, { error: 'Not found' });
      if (req.method === 'PUT') return send(res, 200, { book: await take(req, user, url) });
      if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
      const { limitMb, maxSize } = booksStatus();
      return send(res, 200, { books: list(user), used: usedBy(user), limit: limitMb * MB, maxSize });
    }
    const book = list(user).find((b) => b.id === id);
    if (req.method === 'DELETE') {
      if (book) {
        writeJson(join(folder(user), 'index.json'), list(user).filter((b) => b.id !== id));
        rmSync(join(folder(user), id), { force: true });
      }
      return send(res, 200, {});
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    if (!book) return send(res, 404, { error: 'This book is no longer on the server' });
    // never opened as a page of this site, whatever is in it
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': book.size, 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    createReadStream(join(folder(user), id)).on('error', () => res.destroy()).pipe(res);
  } catch (e) {
    if (res.headersSent || res.destroyed) return void res.destroy();
    req.resume();
    if (!(e instanceof UserError)) console.error('books:', e);
    send(res, e instanceof UserError ? 400 : 500, { error: e instanceof UserError ? e.message : e.code === 'ENOSPC' ? 'The server has no room left' : 'The book couldn’t be saved on the server' });
  }
}
