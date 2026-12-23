// npm test: the daily source check, with a made-up extension runner in place of server/runner.mjs.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-check-'));
after(() => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
delete process.env.SOURCE_CHECKS;
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users: { ann: { id: 'a1', admin: true } } }));

// every name the real module exports, doing nothing, but for the two the check uses
const names = [...readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8').matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]);
const fake = names
  .map((n) => (n === 'runnerCall' ? 'export const runnerCall = (p, b) => globalThis.runner.call(p, b);' : n === 'sourceNames' ? 'export const sourceNames = async () => globalThis.runner.names;' : `export const ${n} = () => {};`))
  .join('\n');
registerHooks({ resolve: (spec, ctx, next) => (spec === './runner.mjs' ? { url: `data:text/javascript,${encodeURIComponent(fake)}`, shortCircuit: true } : next(spec, ctx)) });

const site = { empty: false, noEpisodes: false };
const asked = [];
globalThis.runner = {
  names: new Map([['1', 'Good'], ['2', 'Changing'], ['3', 'Shows']]),
  call: async (path, body) => {
    asked.push(path);
    if (path.endsWith('/manga')) return { chapters: [{ url: '/new', name: 'locked' }, { url: '/mid', name: 'b' }, { url: '/old', name: 'c' }] };
    if (path === '/sources/2/pages' && site.empty) return [];
    if (path.endsWith('/pages')) return [{ index: 0 }];
    if (path.endsWith('/anime')) return { episodes: site.noEpisodes ? [] : [{ url: '/e1' }] };
    if (path.endsWith('/videos')) return [{ name: 'Server' }];
    throw new Error(`unexpected ${path}`);
  },
};
const { storeFor, commitChanges } = await import('../server/sync.mjs');
const { runSourceChecks, sourceChecksStatus, setSourceChecks } = await import('../server/sourcecheck.mjs');
const add = (t, sourceId, url, more) => ({ t, id: `${sourceId}::${url}`, op: 'put', ts: Date.now(), full: true, fields: { id: `${sourceId}::${url}`, sourceId, url, title: url, favorite: 1, ...more } });
commitChanges(storeFor('ann'), [add('manga', '1', '/a'), add('manga', '2', '/b'), add('manga', '2', '/b2'), add('anime', '3', '/s'), add('manga', '0', '/local'), add('manga', '9', '/not-installed'), add('manga', '1', '/dropped', { favorite: 0 })]);

const state = (id) => sourceChecksStatus().sources.find((s) => s.sourceId === id);
const check = async () => { runSourceChecks(); while (sourceChecksStatus().running) await new Promise((r) => setTimeout(r, 5)); };

test('each installed source someone reads from is tried, others are not', async () => {
  await check();
  assert.deepEqual(sourceChecksStatus().sources.map((s) => [s.sourceId, s.ok, s.count]).sort(), [['1', true, 1], ['2', true, 2], ['3', true, 1]]);
  assert.ok(sourceChecksStatus().lastRun > 0);
});

test('chapters that come back empty count as broken, told only the second time, once', async () => {
  site.empty = true;
  await check();
  assert.equal(state('2').ok, false);
  assert.match(state('2').error, /without pages/);
  assert.equal(state('2').told, false);
  await check();
  assert.equal(state('2').told, true);
  const since = state('2').since;
  await check();
  assert.equal(state('2').since, since);
  assert.equal(sourceChecksStatus().sources[0].sourceId, '2', 'broken ones come first');
  assert.equal(state('1').ok, true);
  site.empty = false;
  await check();
  assert.deepEqual([state('2').ok, state('2').told, state('2').fails], [true, false, 0]);
});

test('an anime source without episodes, a runner that is not up, and switching it off', async () => {
  site.noEpisodes = true;
  await check();
  assert.match(state('3').error, /no episodes/);
  const before = state('3');
  const kept = globalThis.runner.names;
  globalThis.runner.names = new Map();
  await check();
  assert.deepEqual(state('3'), before, 'a stopped runner says nothing about the sources');
  globalThis.runner.names = kept;
  assert.equal(setSourceChecks({ enabled: false }).enabled, false);
});
