// Extension updates on the server: every few hours the repositories the installed extensions came from are read, and
// an extension with a newer build there is updated (the same install the website's Update button does: the repo's
// signing key is checked). The server's admins hear what changed by a notification, and the admin page lists it.
//
// Kept in RUNNER_DATA/auto-update.json: { enabled, hours, lastRun, lastResult, log: [...] }.
//   GET  /__admin/extension-updates        { enabled, hours, lastRun, lastResult, running, log, pending }
//   POST /__admin/extension-updates        { enabled?, hours? }
//   POST /__admin/extension-updates/run    check now
// EXT_AUTO_UPDATE=0 turns it off for the whole server.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { runnerCall, serverExtensions } from './runner.mjs';
import { updateNovelPlugins } from './novels.mjs';
import { pushToAccount } from './updater.mjs';
import { listUsers } from './users.mjs';

const OFF = process.env.EXT_AUTO_UPDATE === '0';
const DATA = resolve(process.env.RUNNER_DATA ?? 'data/runner');
const FILE = () => join(DATA, 'auto-update.json');
const HOURS = [3, 6, 12, 24, 48];
const DEFAULTS = { enabled: true, hours: 12, lastRun: 0, lastResult: null, log: [] };
const KEEP_LOG = 100;

let running = null;
/** what the last check found that couldn't be updated by itself (no build the server can run), for the admin page */
let pending = [];

function read() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(FILE(), 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}
function write(s) {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(s, null, 1));
  renameSync(`${FILE()}.tmp`, FILE());
}

// ---------- repository index (as src/lib/repos.ts reads it) ----------
function decode(b) {
  const out = new Map();
  let p = 0;
  const varint = () => {
    let r = 0n;
    let s = 0n;
    for (;;) {
      const x = b[p++];
      if (x === undefined) throw new Error('Truncated repo index');
      r |= BigInt(x & 127) << s;
      if (!(x & 128)) return r;
      s += 7n;
    }
  };
  while (p < b.length) {
    const key = Number(varint());
    const f = key >>> 3;
    const w = key & 7;
    let v;
    if (w === 0) v = varint();
    else if (w === 2) {
      const l = Number(varint());
      v = b.subarray(p, p + l);
      p += l;
    } else if (w === 1) (v = b.subarray(p, p + 8)), (p += 8);
    else if (w === 5) (v = b.subarray(p, p + 4)), (p += 4);
    else throw new Error(`Unsupported wire type ${w}`);
    if (!out.has(f)) out.set(f, []);
    out.get(f).push(v);
  }
  return out;
}
const td = new TextDecoder();
const str = (m, f) => {
  const v = m.get(f)?.[0];
  return v instanceof Uint8Array ? td.decode(v) : undefined;
};
const num = (m, f) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? Number(v) : 0;
};
const msgs = (m, f) => (m.get(f) ?? []).filter((v) => v instanceof Uint8Array).map(decode);

export async function readRepo(url) {
  const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = new Uint8Array(gunzipSync(bytes));
  const first = bytes.find((b) => b > 32);
  const extensions = new Map();
  if (first === 0x5b) {
    const base = url.replace(/\/[^/]*$/, '');
    for (const e of JSON.parse(td.decode(bytes))) {
      extensions.set(e.pkg, { pkg: e.pkg, name: String(e.name ?? e.pkg).replace(/^(Tachiyomi|Aniyomi): /, ''), version: e.version ?? '', versionCode: e.code ?? 0, apkUrl: e.apk ? `${base}/apk/${e.apk}` : undefined });
    }
    return { fingerprint: undefined, extensions };
  }
  const root = decode(bytes);
  for (const list of msgs(root, 101)) {
    for (const e of msgs(list, 1)) {
      const urls = msgs(e, 3)[0];
      const pkg = str(e, 2) ?? '';
      extensions.set(pkg, { pkg, name: str(e, 1) ?? pkg, version: str(e, 6) ?? '', versionCode: num(e, 5), apkUrl: urls && str(urls, 1), jarUrl: urls && str(urls, 501) });
    }
  }
  return { fingerprint: str(root, 3), extensions };
}

// ---------- the check ----------
function tellAdmins(updated) {
  if (!updated.length) return;
  const names = updated.map((u) => `${u.name} ${u.to}`);
  const message = {
    title: updated.length === 1 ? `${updated[0].name} was updated` : `${updated.length} extensions were updated`,
    body: names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', '),
    url: '/more/admin',
    tag: 'extension-updates',
  };
  for (const u of listUsers().filter((x) => x.admin)) pushToAccount(u.name, message).catch((e) => console.warn('push:', e.message));
}

async function check() {
  const installed = await serverExtensions();
  const byRepo = new Map();
  for (const e of installed) if (e.repoUrl) byRepo.set(e.repoUrl, [...(byRepo.get(e.repoUrl) ?? []), e]);
  const result = { checked: installed.length, unknownRepo: installed.filter((e) => !e.repoUrl).length, updated: 0, failed: 0, repoErrors: 0 };
  const updated = [];
  const log = [];
  const waiting = [];
  for (const [repoUrl, exts] of byRepo) {
    let repo;
    try {
      repo = await readRepo(repoUrl);
    } catch (e) {
      result.repoErrors++;
      console.warn(`extension updates: ${repoUrl}: ${e.message}`);
      continue;
    }
    for (const e of exts) {
      const listing = repo.extensions.get(e.pkg);
      if (!listing || listing.versionCode <= e.versionCode) continue;
      const file = listing.jarUrl ? { jarUrl: listing.jarUrl } : listing.apkUrl ? { apkUrl: listing.apkUrl } : null;
      if (!file) {
        waiting.push({ pkg: e.pkg, name: e.name, from: e.versionName, to: listing.version });
        continue;
      }
      const entry = { at: Date.now(), pkg: e.pkg, name: e.name, from: e.versionName, to: listing.version };
      try {
        await runnerCall('/extensions/install', { pkg: e.pkg, ...file, fingerprint: repo.fingerprint, repoUrl });
        result.updated++;
        updated.push(entry);
        log.push({ ...entry, ok: true });
        console.log(`extension updates: ${e.name} ${e.versionName} -> ${listing.version}`);
      } catch (err) {
        result.failed++;
        log.push({ ...entry, ok: false, error: String(err.message).slice(0, 300) });
        console.warn(`extension updates: ${e.name}: ${err.message}`);
      }
    }
  }
  await updateNovelPlugins((entry) => {
    log.push(entry);
    if (entry.ok) updated.push(entry);
    result[entry.ok ? 'updated' : 'failed']++;
  });
  pending = waiting;
  const s = read();
  write({ ...s, lastRun: Date.now(), lastResult: result, log: [...log.reverse(), ...s.log].slice(0, KEEP_LOG) });
  tellAdmins(updated);
  return result;
}

export function runExtensionUpdates() {
  running ??= check()
    .catch((e) => {
      console.warn('extension updates:', e.message);
      const s = read();
      write({ ...s, lastRun: Date.now(), lastResult: { error: e.message } });
      return { error: e.message };
    })
    .finally(() => (running = null));
  return running;
}

export function extensionUpdatesStatus() {
  const s = read();
  return { ...s, off: OFF, running: !!running, pending, hours: s.hours, nextRun: s.enabled && !OFF ? (s.lastRun || startedAt) + s.hours * 36e5 : 0 };
}

export function setExtensionUpdates(patch) {
  const s = read();
  if (typeof patch.enabled === 'boolean') s.enabled = patch.enabled;
  if (HOURS.includes(Number(patch.hours))) s.hours = Number(patch.hours);
  write(s);
  return extensionUpdatesStatus();
}

let startedAt = Date.now();
export function startExtensionUpdates() {
  if (OFF) return;
  startedAt = Date.now();
  // look every 10 minutes whether it's time; the first check waits a few minutes after starting
  setInterval(() => {
    const s = read();
    if (!s.enabled || running) return;
    if (Date.now() - Math.max(s.lastRun, startedAt - s.hours * 36e5 + 5 * 60e3) >= s.hours * 36e5) runExtensionUpdates();
  }, 10 * 60e3).unref();
}
