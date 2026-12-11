// Builds the Android app (TachiyomiSY with Tachiyomi Web sync): apps/native/out/TachiyomiWeb.apk
// Needs the SDK from apps/android/setup-sdk.mjs and the JDK in .tools (from npm run build:runner).
// It is signed with the key in apps/android/signing/ (made here if missing), so it installs as an
// update of the earlier WebView app and of itself.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const tools = join(root, '.tools');
const sdk = join(tools, 'android-sdk');
const jdk = join(tools, readdirSync(tools).find((d) => d.startsWith('jdk-')));
const win = process.platform === 'win32';
if (!existsSync(join(sdk, 'platforms'))) throw new Error('No Android SDK yet: run node apps/android/setup-sdk.mjs');

writeFileSync(join(here, 'local.properties'), `sdk.dir=${sdk.replaceAll('\\', '/')}\n`);

const signing = join(root, 'apps', 'android', 'signing');
if (!existsSync(join(signing, 'keystore.properties'))) {
  mkdirSync(signing, { recursive: true });
  const pass = randomBytes(18).toString('base64url');
  const keytool = join(jdk, 'bin', win ? 'keytool.exe' : 'keytool');
  const r = spawnSync(keytool, ['-genkeypair', '-keystore', join(signing, 'release.jks'), '-storetype', 'PKCS12', '-alias', 'tachiyomiweb',
    '-keyalg', 'RSA', '-keysize', '4096', '-validity', '10000', '-storepass', pass, '-keypass', pass, '-dname', 'CN=Tachiyomi Web'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('keytool failed');
  writeFileSync(join(signing, 'keystore.properties'), `storeFile=signing/release.jks\nstorePassword=${pass}\nkeyAlias=tachiyomiweb\nkeyPassword=${pass}\n`);
  console.log('Made a signing key in apps/android/signing (back it up: updates must be signed with it)');
}

const gradlew = join(here, win ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(`"${gradlew}" --no-daemon :app:assembleRelease`, {
  cwd: here,
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk },
});
if (r.status !== 0) process.exit(r.status ?? 1);

const dir = join(here, 'app', 'build', 'outputs', 'apk', 'release');
const built = readdirSync(dir).find((f) => f.endsWith('.apk'));
if (!built) throw new Error(`No APK in ${dir}`);
mkdirSync(join(here, 'out'), { recursive: true });
const apk = join(here, 'out', 'TachiyomiWeb.apk');
copyFileSync(join(dir, built), apk);
console.log(`Built ${apk}`);
