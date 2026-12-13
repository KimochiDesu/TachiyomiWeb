// Adds files to an existing GitHub release (replacing ones of the same name) and their checksums to its
// SHA256SUMS.txt. Used by .github/workflows/windows.yml with the workflow's GITHUB_TOKEN.
//   node scripts/attach-to-release.mjs v1.3.1 apps/desktop/out/*.exe apps/desktop/out/*.zip
// Problems are printed as GitHub Actions errors (::error::), which show on the run's page.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const REPO = process.env.GITHUB_REPOSITORY ?? 'KimochiDesu/TachiyomiWeb';
const [tag, ...files] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;

function fail(message) {
  console.log(`::error::${message.replace(/\r?\n/g, ' ')}`);
  process.exit(1);
}
if (!tag || !files.length) fail('Usage: attach-to-release.mjs <tag> <files...>');
if (!token) fail('GITHUB_TOKEN is not set');

async function api(url, init = {}) {
  const r = await fetch(url.startsWith('http') ? url : `https://api.github.com/repos/${REPO}${url}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'tachiyomi-web-release', ...init.headers },
  });
  const text = await r.text();
  if (!r.ok) fail(`GitHub ${r.status} for ${init.method ?? 'GET'} ${url.split('?')[0]}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

async function upload(release, name, body, type) {
  const old = release.assets.find((a) => a.name === name);
  if (old) await api(`/releases/assets/${old.id}`, { method: 'DELETE' });
  const url = release.upload_url.replace(/\{.*\}$/, `?name=${encodeURIComponent(name)}`);
  await api(url, { method: 'POST', headers: { 'Content-Type': type, 'Content-Length': String(body.length) }, body });
  console.log(`Uploaded ${name} (${(body.length / 1024 / 1024).toFixed(1)} MB)`);
}

const release = await api(`/releases/tags/${encodeURIComponent(tag)}`);
const sums = new Map();
const old = release.assets.find((a) => a.name === 'SHA256SUMS.txt');
if (old) {
  const r = await fetch(old.browser_download_url);
  for (const line of (await r.text()).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m) sums.set(m[2], m[1]);
  }
}
for (const f of files) {
  const body = readFileSync(f);
  sums.set(basename(f), createHash('sha256').update(body).digest('hex'));
  await upload(release, basename(f), body, f.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
}
const text = [...sums].map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n';
await upload(await api(`/releases/${release.id}`), 'SHA256SUMS.txt', Buffer.from(text), 'text/plain');
console.log(release.html_url);
