// This server's version, and whether a newer one is out on GitHub.
//   GET  /__version        -> { version, latest, url, newer, checkedAt, error, admin }
//   POST /__version/check  -> the same, after checking GitHub now (admins)
// The server checks once a day (UPDATE_CHECK=0 turns that off); browsers never call GitHub themselves.
// Only the release's public details are fetched; nothing about this server or its users is sent.
import { readFileSync } from 'node:fs';

const REPO = 'KimochiDesu/TachiyomiWeb';
const DAY = 24 * 60 * 60e3;

export const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
})();

/** -1, 0 or 1: how version a compares with b (1.2.10 is after 1.2.9; a leading v is ignored). */
export function compareVersions(a, b) {
  const parts = (v) => String(v).replace(/^v/i, '').split(/[.+-]/).map((n) => parseInt(n, 10) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

let state = { latest: null, url: null, checkedAt: 0, error: null };
let checking = null;

async function check() {
  checking ??= (async () => {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TachiyomiWeb-server' },
        signal: AbortSignal.timeout(15e3),
      });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const r = await res.json();
      state = {
        latest: String(r.tag_name ?? '').replace(/^v/i, '') || null,
        url: typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/') ? r.html_url : `https://github.com/${REPO}/releases`,
        checkedAt: Date.now(),
        error: null,
      };
      if (state.latest && compareVersions(state.latest, VERSION) > 0) console.log(`Tachiyomi Web ${state.latest} is out (this is ${VERSION}): ${state.url}`);
    } catch (e) {
      state = { ...state, checkedAt: Date.now(), error: e.message };
    } finally {
      checking = null;
    }
  })();
  return checking;
}

function info(req) {
  // no accounts set up: whoever uses this server runs it
  const admin = !req.user || !!req.user.admin;
  return {
    version: VERSION,
    latest: state.latest,
    url: state.url,
    newer: !!state.latest && compareVersions(state.latest, VERSION) > 0,
    checkedAt: state.checkedAt || null,
    error: state.error,
    admin,
  };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** Handles /__version and /__version/check; false for other paths. */
export async function handleVersion(req, res, path) {
  if (path === '/__version' && req.method === 'GET') {
    send(res, 200, info(req));
    return true;
  }
  if (path === '/__version/check' && req.method === 'POST') {
    req.resume();
    if (!info(req).admin) {
      send(res, 403, { error: 'Only an admin can check for updates' });
      return true;
    }
    await check();
    send(res, 200, info(req));
    return true;
  }
  return false;
}

export function startVersionCheck() {
  if (process.env.UPDATE_CHECK === '0') return;
  setTimeout(check, 60e3).unref();
  setInterval(check, DAY).unref();
}
