// Builds Tachiyomi Web and deploys it to the server over SSH (Tailscale).
//   node deploy/deploy.mjs            uses the SSH host alias "k1mochi" from ~/.ssh/config
//   DEPLOY_HOST=other node deploy/deploy.mjs
// On the server it lives in ~/tachiyomi-web: compose.yaml, .env (the password) and data/.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const HOST = process.env.DEPLOY_HOST ?? 'k1mochi';
const DIR = 'tachiyomi-web';
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

if (!process.argv.includes('--no-build')) {
  run('npm run build', [], { shell: true });
  run('npm run build:runner', [], { shell: true });
}
run('node', ['deploy/package.mjs']);

const tarball = resolve('deploy/tachiyomi-web.tar.gz');
run('tar', ['-czf', tarball, '-C', 'deploy/out', '.']);
run('ssh', [HOST, `mkdir -p ~/${DIR}/data`]);
run('scp', ['-q', tarball, `${HOST}:${DIR}/upload.tar.gz`]);

// unpack (keeping .env and data), create a password on first deploy, rebuild and restart
const remote = `
set -e
cd ~/${DIR}
rm -rf app && tar -xzf upload.tar.gz && rm upload.tar.gz
if [ ! -f .env ]; then
  umask 077
  echo "WEB_PASSWORD=$(head -c 18 /dev/urandom | base64 | tr -d '/+=')" > .env
  echo "Created ~/${DIR}/.env with a new password"
fi
docker compose up -d --build --remove-orphans
docker compose ps
`;
run('ssh', [HOST, 'bash -s'], { input: remote, stdio: ['pipe', 'inherit', 'inherit'] });
console.log('Deployed.');
