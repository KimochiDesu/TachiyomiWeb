// Builds the Android app: apps/android/out/TachiyomiWeb.apk
// Needs the SDK from setup-sdk.mjs, plus the JDK and Gradle in .tools (from npm run build:runner).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const tools = join(root, '.tools');
const sdk = join(tools, 'android-sdk');
const jdk = join(tools, readdirSync(tools).find((d) => d.startsWith('jdk-')));
const gradleDir = join(tools, readdirSync(tools).find((d) => d.startsWith('gradle-')));
const win = process.platform === 'win32';
if (!existsSync(join(sdk, 'platforms'))) throw new Error('No Android SDK yet: run node apps/android/setup-sdk.mjs');

writeFileSync(join(here, 'local.properties'), `sdk.dir=${sdk.replaceAll('\\', '/')}\n`);

// a signing key of your own, so later versions install over this one
const signing = join(here, 'signing');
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

const gradle = join(gradleDir, 'bin', win ? 'gradle.bat' : 'gradle');
const r = spawnSync(`"${gradle}" --no-daemon -p "${here}" assembleRelease`, { stdio: 'inherit', shell: true, env: { ...process.env, JAVA_HOME: jdk, ANDROID_HOME: sdk } });
if (r.status !== 0) process.exit(r.status ?? 1);

mkdirSync(join(here, 'out'), { recursive: true });
const apk = join(here, 'out', 'TachiyomiWeb.apk');
copyFileSync(join(here, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
console.log(`Built ${apk}`);
