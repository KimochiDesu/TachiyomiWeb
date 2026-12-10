// Installs the Android SDK pieces needed to build the app into .tools/android-sdk.
//   node apps/android/setup-sdk.mjs                    shows Google's SDK licenses for you to accept
//   node apps/android/setup-sdk.mjs --accept-licenses  accepts them for you (only if you agreed to them)
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const tools = join(root, '.tools');
const sdk = join(tools, 'android-sdk');
const jdk = readdirSync(tools).find((d) => d.startsWith('jdk-'));
if (!jdk) throw new Error('No JDK in .tools (run npm run build:runner once)');
const env = { ...process.env, JAVA_HOME: join(tools, jdk) };
const win = process.platform === 'win32';
const sdkmanager = join(sdk, 'cmdline-tools', 'latest', 'bin', win ? 'sdkmanager.bat' : 'sdkmanager');

if (!existsSync(sdkmanager)) {
  const repo = await (await fetch('https://dl.google.com/android/repository/repository2-3.xml')).text();
  const os = win ? 'windows' : process.platform === 'darwin' ? 'macosx' : 'linux';
  const pkg = repo.match(/<remotePackage path="cmdline-tools;latest">[\s\S]*?<\/remotePackage>/)?.[0];
  const file = pkg && [...pkg.matchAll(/<archive>[\s\S]*?<\/archive>/g)].map((m) => m[0]).find((a) => a.includes(`<host-os>${os}</host-os>`))?.match(/<url>([^<]+)<\/url>/)?.[1];
  if (!file) throw new Error('Could not find the command-line tools download');
  const dl = join(tools, 'downloads', 'android-cmdline-tools');
  mkdirSync(dl, { recursive: true });
  const zip = join(dl, file);
  if (!existsSync(zip)) {
    console.log(`Downloading ${file}…`);
    const res = await fetch(`https://dl.google.com/android/repository/${file}`);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  const unpack = join(dl, 'unpacked');
  mkdirSync(unpack, { recursive: true });
  execSync(`tar -xf "${zip}" -C "${unpack}"`, { stdio: 'inherit' });
  mkdirSync(join(sdk, 'cmdline-tools'), { recursive: true });
  renameSync(join(unpack, 'cmdline-tools'), join(sdk, 'cmdline-tools', 'latest'));
}

const run = (args, input) => {
  const r = spawnSync(`"${sdkmanager}" --sdk_root="${sdk}" ${args}`, { env, shell: true, stdio: input ? ['pipe', 'inherit', 'inherit'] : 'inherit', input });
  if (r.status !== 0) throw new Error(`sdkmanager ${args} failed`);
};

if (process.argv.includes('--accept-licenses')) run('--licenses', 'y\n'.repeat(50));
else run('--licenses');
run('"platforms;android-36" "build-tools;36.0.0"');
console.log(`Android SDK ready in ${sdk}`);
