// Builds the Windows downloads of the Rust desktop programs (apps/desktop) into apps/desktop/out/:
//   TachiyomiWeb-Server-Setup-v<version>.exe   installs and runs the server on a Windows PC, with Node.js
//                                               and a Java runtime built in (nothing else to install)
//   TachiyomiWeb-Desktop-Windows-v<version>.zip the Tachiyomi Web desktop app (opens your server)
//
//   node scripts/build-desktop.mjs              build the website, the runner and the programs, then package
//   node scripts/build-desktop.mjs --no-site    use the website and runner that are already built
//
// Needs Windows, Node.js, Rust (cargo, https://rustup.rs) and, for the runner, a Java 21 JDK.
// Rust with Visual Studio's build tools (the default "msvc" toolchain) needs nothing more. With the GNU
// toolchain, the Windows crates need GNU dlltool and an assembler on PATH; if .tools/gnu-dlltool exists it
// is put on PATH first. GNU builds also put WebView2Loader.dll next to the programs (MSVC builds link it in).
//
// Node.js and the Java runtime are downloaded once into .tools/downloads/desktop/ and checked against the
// SHA-256 pinned below, which must also match the checksums their makers publish.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join, resolve } from 'node:path';

if (process.platform !== 'win32') {
  console.error('The Windows programs are built on Windows.');
  process.exit(1);
}

const ROOT = resolve(import.meta.dirname, '..');
const DESKTOP = join(ROOT, 'apps/desktop');
const OUT = join(DESKTOP, 'out');
const DOWNLOADS = join(ROOT, '.tools/downloads/desktop');
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'); // Windows' bsdtar: reads and writes zips

// Pinned runtimes. To update: change the version, url and sha256 together (from the maker's checksum file).
const NODE = {
  name: 'Node.js 24.24.0',
  url: 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip',
  sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc',
  sums: 'https://nodejs.org/dist/v24.24.0/SHASUMS256.txt',
};
const JRE = {
  name: 'Eclipse Temurin JRE 21.0.13.1+2',
  url: 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip',
  sha256: 'e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1',
  sums: 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip.sha256.txt',
};

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: ROOT, ...opts });
  if (r.status !== 0) throw new Error(`${basename(cmd)} ${args.join(' ')} failed (${r.status ?? r.error?.message})`);
};
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// ---------- website and runner ----------
if (!process.argv.includes('--no-site')) {
  run('npm', ['run', 'build'], { shell: true });
  run('npm', ['run', 'build:runner'], { shell: true });
}
for (const f of ['dist/index.html', 'runner/build/install/runner/classpath.txt']) {
  if (!existsSync(join(ROOT, f))) throw new Error(`${f} is missing: build it first (or leave out --no-site)`);
}

// ---------- runtimes ----------
async function download(rt) {
  mkdirSync(DOWNLOADS, { recursive: true });
  const file = join(DOWNLOADS, decodeURIComponent(basename(new URL(rt.url).pathname)));
  if (!existsSync(file) || sha256(file) !== rt.sha256) {
    console.log(`Downloading ${rt.name}`);
    const res = await fetch(rt.url);
    if (!res.ok) throw new Error(`${rt.url}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = createHash('sha256').update(buf).digest('hex');
    if (got !== rt.sha256) throw new Error(`${rt.name}: checksum ${got} is not the pinned ${rt.sha256}; not using it`);
    const fd = openSync(file, 'w');
    writeSync(fd, buf);
    closeSync(fd);
  }
  // the maker's published checksum must name the same file and hash
  try {
    const res = await fetch(rt.sums);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const listed = (await res.text()).split(/\r?\n/).some((l) => l.toLowerCase().startsWith(rt.sha256) && l.includes(basename(file)));
    if (!listed) throw new Error(`${rt.name}: the published checksums (${rt.sums}) don't list the pinned one`);
  } catch (e) {
    if (String(e.message).includes("don't list")) throw e;
    console.warn(`Could not fetch the published checksums of ${rt.name} (${e.message}); the pinned SHA-256 matched`);
  }
  return file;
}

/** Unpacks a zip (untrusted until checked: only after its checksum matched) into a new empty folder. */
function unzip(zip, into) {
  rmSync(into, { recursive: true, force: true });
  mkdirSync(into, { recursive: true });
  run(TAR, ['-x', '-f', zip, '-C', into]);
  const [top, ...rest] = readdirSync(into);
  if (!top || rest.length) throw new Error(`${basename(zip)} should hold one folder`);
  return join(into, top);
}

// ---------- Rust ----------
function cargoEnv() {
  const env = { ...process.env, TW_VERSION: version };
  const cargoBin = join(homedir(), '.cargo', 'bin');
  if (existsSync(join(cargoBin, 'cargo.exe'))) env.PATH = `${cargoBin}${delimiter}${env.PATH}`;
  const gnuTools = join(ROOT, '.tools/gnu-dlltool');
  if (existsSync(gnuTools)) env.PATH = `${gnuTools}${delimiter}${env.PATH}`;
  return env;
}

const env = cargoEnv();
const host = execFileSync('rustc', ['-vV'], { env, encoding: 'utf8' }).match(/^host: (.+)$/m)?.[1] ?? '';
const gnu = host.endsWith('-gnu');
console.log(`Building the Rust programs (${host})`);
run('cargo', ['build', '--release', '--locked'], { cwd: DESKTOP, env });
const bin = join(DESKTOP, 'target/release');

/** GNU builds need WebView2Loader.dll next to each program; it comes with the webview2-com-sys crate. */
function webview2Loader() {
  if (!gnu) return null;
  const builds = join(bin, 'build');
  const dirs = existsSync(builds) ? readdirSync(builds).filter((d) => d.startsWith('webview2-com-sys')) : [];
  for (const d of dirs) {
    for (const sub of readdirSync(join(builds, d), { withFileTypes: true })) {
      const f = join(builds, d, sub.name, 'out', 'x64', 'WebView2Loader.dll');
      if (sub.isDirectory() && existsSync(f)) return f;
    }
    const f = join(builds, d, 'out', 'x64', 'WebView2Loader.dll');
    if (existsSync(f)) return f;
  }
  throw new Error('WebView2Loader.dll was not found in the Rust build');
}
const loader = webview2Loader();

// icon and manifest into each program
const icons = [16, 24, 32, 48, 64, 128, 256].map((s) => join(ROOT, `apps/icons/ico${s}.png`));
const stamp = (exe) => run(join(bin, 'stamp.exe'), [exe, join(DESKTOP, 'stamp/manifest.xml'), ...icons]);

rmSync(OUT, { recursive: true, force: true });
const stage = join(OUT, 'stage');
mkdirSync(stage, { recursive: true });
for (const exe of ['TachiyomiWebServer.exe', 'setup.exe', 'bootstrap.exe', 'TachiyomiWeb.exe']) {
  copyFileSync(join(bin, exe), join(stage, exe));
  stamp(join(stage, exe));
}

// ---------- the server's setup file ----------
const payload = join(OUT, 'payload');
mkdirSync(join(payload, 'app/runner/build/install'), { recursive: true });
for (const f of ['package.json', 'server.mjs', 'server', 'dist']) cpSync(join(ROOT, f), join(payload, 'app', f), { recursive: true });
cpSync(join(ROOT, 'runner/build/install/runner'), join(payload, 'app/runner/build/install/runner'), { recursive: true });

const node = unzip(await download(NODE), join(OUT, 'node-unpacked'));
mkdirSync(join(payload, 'node'));
for (const f of ['node.exe', 'LICENSE']) copyFileSync(join(node, f), join(payload, 'node', f));
const jre = unzip(await download(JRE), join(OUT, 'jre-unpacked'));
if (!existsSync(join(jre, 'bin/java.exe'))) throw new Error('The Java runtime has no bin/java.exe');
cpSync(jre, join(payload, 'jre'), { recursive: true });

copyFileSync(join(stage, 'TachiyomiWebServer.exe'), join(payload, 'TachiyomiWebServer.exe'));
mkdirSync(join(payload, 'setup'));
copyFileSync(join(stage, 'setup.exe'), join(payload, 'setup/setup.exe'));
if (loader) {
  copyFileSync(loader, join(payload, 'WebView2Loader.dll'));
  copyFileSync(loader, join(payload, 'setup/WebView2Loader.dll'));
}

const zip = join(OUT, 'payload.zip');
run(TAR, ['-a', '-c', '-f', zip, '-C', payload, ...readdirSync(payload)]);

// [bootstrap.exe][zip][MAGIC][zip offset u64][zip length u64]: see apps/desktop/shared/src/payload.rs
const setupFile = join(OUT, `TachiyomiWeb-Server-Setup-v${version}.exe`);
copyFileSync(join(stage, 'bootstrap.exe'), setupFile);
const offset = statSync(setupFile).size;
const zipBytes = readFileSync(zip);
const footer = Buffer.alloc(24);
footer.write('TWSETUP\x01', 0, 'latin1');
footer.writeBigUInt64LE(BigInt(offset), 8);
footer.writeBigUInt64LE(BigInt(zipBytes.length), 16);
const fd = openSync(setupFile, 'a');
writeSync(fd, zipBytes);
writeSync(fd, footer);
closeSync(fd);

// ---------- the desktop app ----------
const reader = join(OUT, 'TachiyomiWeb');
mkdirSync(reader);
copyFileSync(join(stage, 'TachiyomiWeb.exe'), join(reader, 'TachiyomiWeb.exe'));
if (loader) copyFileSync(loader, join(reader, 'WebView2Loader.dll'));
const readerZip = join(OUT, `TachiyomiWeb-Desktop-Windows-v${version}.zip`);
run(TAR, ['-a', '-c', '-f', readerZip, '-C', OUT, 'TachiyomiWeb']);

for (const d of ['stage', 'payload', 'node-unpacked', 'jre-unpacked', 'TachiyomiWeb']) rmSync(join(OUT, d), { recursive: true, force: true });
rmSync(zip);
for (const f of [setupFile, readerZip]) console.log(`${basename(f).padEnd(44)} ${(statSync(f).size / 1024 / 1024).toFixed(1)} MB  ${sha256(f)}`);
