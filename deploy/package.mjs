// Collects what the Docker image needs into deploy/out/ (Dockerfile, compose.yaml, app/).
// Run after `npm run build` and `npm run build:runner`.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve('deploy/out');
const need = ['dist/index.html', 'runner/build/install/runner/classpath.txt'];
for (const f of need) if (!existsSync(f)) throw new Error(`${f} is missing: run npm run build and npm run build:runner first`);

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/app/runner/build/install`, { recursive: true });
cpSync('deploy/Dockerfile', `${out}/Dockerfile`);
cpSync('deploy/compose.yaml', `${out}/compose.yaml`);
for (const f of ['package.json', 'server.mjs', 'server', 'dist']) cpSync(f, `${out}/app/${f}`, { recursive: true });
cpSync('runner/build/install/runner', `${out}/app/runner/build/install/runner`, { recursive: true });
console.log(`Packaged into ${out}`);
