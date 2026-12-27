// npm test: books kept on the server for a person's other devices, up to the space the admins set.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-books-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), BOOKS_DIR: join(dir, 'elsewhere'), BOOK_MAX_MB: '1' });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users: { ann: { id: 'a1', admin: true }, bo: { id: 'b1' }, cy: { id: 'c1' }, dee: { id: 'd1', circle: 'other' } }, circles: { other: 'Other' } }));
const { handleBooks, setBooks, booksStatus, removeBooksOf } = await import('../server/books.mjs');
const { handleSocial } = await import('../server/social.mjs');
const srv = http.createServer((req, res) => {
  req.user = { id: req.headers['x-me'] ?? 'b1' };
  if (req.url.startsWith('/__social')) return void handleSocial(req, res, req.url);
  void handleBooks(req, res);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => { srv.closeAllConnections(); srv.close(); rmSync(dir, { recursive: true, force: true }); });

const url = (p = '') => `http://127.0.0.1:${srv.address().port}/__account/books${p}`;
const put = async (body, name = 'a.epub', me = 'b1', size = Buffer.byteLength(body)) => {
  const r = await fetch(url(`?name=${encodeURIComponent(name)}&title=T&size=${size}`), { method: 'PUT', body, headers: { 'x-me': me } });
  return { status: r.status, ...(await r.json()) };
};
const list = async (me = 'b1') => (await fetch(url(), { headers: { 'x-me': me } })).json();
const epub = (s) => `PK\x03\x04${s}`;

test('a book is kept once, read back by its owner only, and deleted', async () => {
  const { book } = await put(epub('one'), 'Mein Büch.epub');
  assert.deepEqual([book.name, book.title, book.size], ['Mein Büch.epub', 'T', 7]);
  assert.equal((await put(epub('one'))).book.id, book.id);
  assert.equal((await list()).books.length, 1);
  assert.equal(await (await fetch(url(`/${book.id}`))).text(), epub('one'));
  assert.equal((await fetch(url(`/${book.id}`), { headers: { 'x-me': 'a1' } })).status, 404);
  await fetch(url(`/${book.id}`), { method: 'DELETE', headers: { 'x-me': 'a1' } });
  assert.equal((await list()).books.length, 1);
  assert.equal((await fetch(url('/..%2F..%2Fusers.json'))).status, 404);
  await fetch(url(`/${book.id}`), { method: 'DELETE' });
  assert.equal((await list()).books.length, 0);
  assert.deepEqual(readdirSync(join(dir, 'elsewhere', 'b1')), ['index.json']);
});

test('only real books, and none too large; nothing is left of what was refused', async () => {
  assert.equal((await put('hello')).status, 400);
  assert.equal((await put(epub('x'), 'a.html')).status, 400);
  assert.equal((await put(epub('x'), 'a.pdf')).status, 400);
  assert.match((await put(epub('short'), 'a.epub', 'b1', 99)).error, /Not all/);
  assert.match((await put(epub('x'.repeat(1024 * 1024)))).error, /up to 1 MB/);
  assert.equal((await put('%PDF-1.7', 'a.pdf', 'a1')).status, 200);
  assert.deepEqual(readdirSync(join(dir, 'elsewhere', 'b1')), ['index.json']);
});

const social = async (me, path, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.address().port}/__social${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-me': me, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
test('a shared book is the other person’s own once they add it', async () => {
  const { book } = await put(epub('shared'), 'Shared.epub');
  const items = [{ kind: 'book', books: [book.id], title: 'made up' }];
  assert.equal((await social('a1', '/share', { to: ['c1'], items })).status, 400); // not theirs to give
  assert.equal((await social('b1', '/share', { to: ['d1'], items })).status, 400); // another group
  assert.equal((await social('b1', '/share', { to: ['c1'], items })).status, 200);
  const [share] = (await social('c1', '/state')).shares;
  assert.deepEqual([share.series.title, share.series.size, share.series.kind], ['T', 10, 'book']);
  assert.equal((await list('c1')).books.length, 0); // nothing before they say so
  assert.equal((await social('d1', `/shares/${share.id}/react`, { reaction: 'added' })).status, 404);
  setBooks({ limitMb: 0 });
  assert.match((await social('c1', `/shares/${share.id}/react`, { reaction: 'added' })).error, /keeps no books/);
  assert.ok(!(await social('c1', '/state')).shares[0].reaction);
  setBooks({ limitMb: 500 });
  for (let i = 0; i < 2; i++) assert.equal((await social('c1', `/shares/${share.id}/react`, { reaction: 'added' })).status, 200);
  const theirs = await list('c1');
  assert.deepEqual([theirs.books.length, theirs.used], [1, 10]);
  assert.equal(statSync(join(dir, 'elsewhere', 'c1', book.id)).nlink, 2); // one file on the disk
  await fetch(url(`/${book.id}`), { method: 'DELETE' });
  assert.equal(await (await fetch(url(`/${book.id}`), { headers: { 'x-me': 'c1' } })).text(), epub('shared'));
  // gone everywhere before the other one took it
  await social('c1', '/share', { to: ['b1'], items });
  await fetch(url(`/${book.id}`), { method: 'DELETE', headers: { 'x-me': 'c1' } });
  const back = (await social('b1', '/state')).shares[0];
  assert.match((await social('b1', `/shares/${back.id}/react`, { reaction: 'added' })).error, /ask for it again/);
});

test('no more space than the admins allow, also when several come at once', async () => {
  assert.throws(() => setBooks({ limitMb: -1 }));
  assert.throws(() => setBooks({ limitMb: '5' }));
  setBooks({ limitMb: 1 });
  const big = (n) => epub(String(n).repeat(400 * 1024));
  const all = await Promise.all([1, 2, 3, 4].map((n) => put(big(n))));
  assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 400, 400]);
  assert.match(all.find((r) => r.error).error, /up to 1 MB/);
  // what was refused gave its space back
  assert.equal((await put(big(5))).status, 400);
  const now = await list();
  assert.deepEqual([now.books.length, now.used, now.limit], [2, 2 * (400 * 1024 + 4), 1024 * 1024]);
  assert.equal((await put(epub('small'))).status, 200);
  assert.equal(readdirSync(join(dir, 'elsewhere', 'b1')).length, 4);
  setBooks({ limitMb: 0 });
  assert.equal(booksStatus().limitMb, 0);
  assert.match((await put(epub('z'), 'z.epub', 'a1')).error, /keeps no books/);
  assert.equal((await list()).books.length, 3);
  removeBooksOf('b1');
  assert.ok(!existsSync(join(dir, 'elsewhere', 'b1')));
});
