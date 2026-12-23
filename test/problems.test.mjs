// npm test: problem reports, kept for the admins without passwords and keys.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-problems-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users: { ann: { id: 'a1', admin: true }, bo: { id: 'b1' } } }));
const names = [...readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8').matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
const fakes = { runnerInfo: "{ status: 'running', restarts: 0 }", sourceNames: "Promise.resolve(new Map([['5', 'Site']]))", recentFailures: "[{ at: 1, sourceId: '5', kind: 'manga', op: 'pages', status: 500, error: 'HTTP 403' }]" };
registerHooks({ resolve: (spec, ctx, next) => (spec === './runner.mjs' ? { url: `data:text/javascript,${encodeURIComponent(names.map((n) => `export const ${n} = () => (${fakes[n] ?? 'undefined'});`).join('\n'))}`, shortCircuit: true } : next(spec, ctx)) });

const { redact, handleProblem, adminProblems, listProblems } = await import('../server/problems.mjs');
const srv = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  req.user = { name: 'bo', id: 'b1' };
  void (path === '/__problem' ? handleProblem(req, res) : adminProblems(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => { srv.closeAllConnections(); srv.close(); rmSync(dir, { recursive: true, force: true }); });
const url = (p) => `http://127.0.0.1:${srv.address().port}${p}`;
const report = (b) => fetch(url('/__problem'), { method: 'POST', body: JSON.stringify(b) });

test('redact takes out keys, sign-ins and addresses, and leaves what helps', () => {
  const out = redact('Authorization: Bearer abcdefghij\nX-API-Token: k3y-value\nGET https://me:pw@host/x?token=s3cret&page=2 {"password":"hunter2","title":"One"} mail a.b@c.org at 192.168.1.20 Chrome/143.0.0.0 v1.6.1');
  for (const gone of ['abcdefghij', 'k3y-value', 'me:pw', 's3cret', 'hunter2', 'a.b@c.org', '192.168.1.20']) assert.ok(!out.includes(gone), gone);
  for (const kept of ['page=2', '"title":"One"', 'Chrome/143.0.0.0', 'v1.6.1']) assert.ok(out.includes(kept), kept);
});

test('a report is kept with the server side, listed, read and deleted', async () => {
  assert.equal((await report({ text: '  ' })).status, 400);
  console.warn('something odd token=abc123');
  assert.equal((await report({ app: 'android', text: 'Pages stay black', report: 'password=hunter2\nline two' })).status, 200);
  const [p] = listProblems();
  assert.deepEqual([p.name, p.app, p.text, p.report, p.server], ['bo', 'Android app', 'Pages stay black', undefined, undefined]);
  const text = await (await fetch(url(`/__admin/problems/${p.id}`))).text();
  for (const has of ['Pages stay black', 'line two', 'Site (manga) pages: 500 HTTP 403', 'something odd']) assert.ok(text.includes(has), has);
  for (const no of ['hunter2', 'abc123']) assert.ok(!text.includes(no), no);
  assert.equal((await fetch(url('/__admin/problems/..%2F..%2Fusers'))).status, 404);
  assert.equal((await fetch(url(`/__admin/problems/${p.id}`), { method: 'DELETE' })).status, 200);
  assert.equal(listProblems().length, 0);
});

test('at most ten a day from one account', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await report({ text: `n${i}` });
  assert.equal(last.status, 429);
});
