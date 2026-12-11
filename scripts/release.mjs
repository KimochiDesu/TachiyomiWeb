// Builds the release downloads into release/out/:
//   TachiyomiWeb-Server-v<version>.zip    the website, server and extension runner, with Docker files
//   TachiyomiWeb-v<version>.apk           the Android app (built by apps/native/build.mjs)
//   SHA256SUMS.txt
//
//   node scripts/release.mjs              build everything, then package
//   node scripts/release.mjs --no-build   package what is already built
//   node scripts/release.mjs --publish    also create GitHub release v<version> and upload the files
//                                         (GITHUB_TOKEN, or the github.com sign-in Git already has)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const REPO = 'KimochiDesu/TachiyomiWeb';
const run = (cmd, opts = {}) => execFileSync(cmd, { stdio: 'inherit', shell: true, ...opts });
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const tag = `v${version}`;
const out = resolve('release/out');

if (!process.argv.includes('--no-build')) {
  run('npm run build');
  run('npm run build:runner');
  run('node apps/native/build.mjs');
}
for (const f of ['dist/index.html', 'runner/build/install/runner/classpath.txt', 'apps/native/out/TachiyomiWeb.apk']) {
  if (!existsSync(f)) throw new Error(`${f} is missing: build it first`);
}

rmSync(out, { recursive: true, force: true });
const name = `TachiyomiWeb-Server-${tag}`;
const pkg = join(out, name);
mkdirSync(join(pkg, 'app/runner/build/install'), { recursive: true });
cpSync('deploy/Dockerfile', join(pkg, 'Dockerfile'));
cpSync('release/compose.yaml', join(pkg, 'compose.yaml'));
cpSync('release/INSTALL.md', join(pkg, 'README.md'));
for (const f of ['package.json', 'server.mjs', 'server', 'dist']) cpSync(f, join(pkg, 'app', f), { recursive: true });
cpSync('runner/build/install/runner', join(pkg, 'app/runner/build/install/runner'), { recursive: true });

const zip = join(out, `${name}.zip`);
// Windows' tar makes zips; elsewhere (GitHub Actions) zip does
if (process.platform === 'win32') run(`tar -a -c -f "${zip}" -C "${out}" "${name}"`);
else run(`zip -q -r "${zip}" "${name}"`, { cwd: out });
rmSync(pkg, { recursive: true });
cpSync('apps/native/out/TachiyomiWeb.apk', join(out, `TachiyomiWeb-${tag}.apk`));

const files = readdirSync(out).map((f) => join(out, f));
const sums = files.map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${basename(f)}`).join('\n') + '\n';
writeFileSync(join(out, 'SHA256SUMS.txt'), sums);
files.push(join(out, 'SHA256SUMS.txt'));
for (const f of files) console.log(`${basename(f).padEnd(40)} ${(statSync(f).size / 1024 / 1024).toFixed(1)} MB`);

if (process.argv.includes('--publish')) await publish(files);

function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  // the sign-in Git Credential Manager saved for github.com; never printed
  const res = execFileSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const token = /^password=(.+)$/m.exec(res)?.[1];
  if (!token) throw new Error('No GitHub sign-in found: set GITHUB_TOKEN or push once with Git');
  return token;
}

async function publish(files) {
  const token = githubToken();
  const api = async (url, init = {}) => {
    const r = await fetch(url.startsWith('http') ? url : `https://api.github.com/repos/${REPO}${url}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'tachiyomi-web-release', ...init.headers },
    });
    const body = r.status === 204 ? null : await r.json();
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${body?.message ?? ''} ${JSON.stringify(body?.errors ?? '')}`);
    return body;
  };
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const notes = existsSync('release/NOTES.md') ? readFileSync('release/NOTES.md', 'utf8') : '';
  let release = await api(`/releases/tags/${tag}`).catch(() => null);
  if (!release) {
    release = await api('/releases', { method: 'POST', body: JSON.stringify({ tag_name: tag, target_commitish: commit, name: `Tachiyomi Web ${tag}`, body: notes }) });
    console.log(`Created release ${tag}`);
  } else if (release.body !== notes) {
    release = await api(`/releases/${release.id}`, { method: 'PATCH', body: JSON.stringify({ body: notes }) });
    console.log(`Updated the notes of release ${tag}`);
  }
  for (const f of files) {
    const old = release.assets.find((a) => a.name === basename(f));
    if (old) await api(`/releases/assets/${old.id}`, { method: 'DELETE' });
    const type = f.endsWith('.apk') ? 'application/vnd.android.package-archive' : f.endsWith('.zip') ? 'application/zip' : 'text/plain';
    const up = release.upload_url.replace(/\{.*\}$/, `?name=${encodeURIComponent(basename(f))}`);
    await api(up, { method: 'POST', headers: { 'Content-Type': type }, body: readFileSync(f) });
    console.log(`Uploaded ${basename(f)}`);
  }
  console.log(release.html_url);
}
