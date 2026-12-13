// Builds the extension runner (runner/) with Gradle. Needs a Java 21 JDK: JAVA_HOME, or one unpacked in .tools/jdk-*.
// Gradle: `gradle` on PATH, or one unpacked in .tools/gradle-*.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const win = process.platform === 'win32';
const tools = resolve('.tools');
const find = (prefix) => (existsSync(tools) ? readdirSync(tools).find((d) => d.startsWith(prefix)) : undefined);

const env = { ...process.env };
const jdk = find('jdk-');
if (!env.JAVA_HOME && jdk) env.JAVA_HOME = join(tools, jdk);
const gradleDir = find('gradle-');
const gradle = gradleDir ? join(tools, gradleDir, 'bin', win ? 'gradle.bat' : 'gradle') : 'gradle';

// .bat files need a shell on Windows; the command is a fixed string. Only a full path is quoted: cmd runs a
// quoted bare name found on PATH (GitHub's Windows machines) with the wrong folder, and Gradle can't find its jars
const exe = gradleDir ? `"${gradle}"` : gradle;
const r = spawnSync(`${exe} --no-daemon -q build -x test`, { cwd: resolve('runner'), env, stdio: 'inherit', shell: true });
if (r.status !== 0) {
  console.error('Runner build failed. It needs a Java 21 JDK (JAVA_HOME) and Gradle 9.');
  process.exit(r.status ?? 1);
}
console.log('Extension runner built: runner/build/install/runner');
