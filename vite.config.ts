import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { buildSync } from 'esbuild';
import { cpSync, readFileSync } from 'node:fs';
// @ts-expect-error plain ESM module without types
import { handleProxy } from './server/proxy.mjs';
// @ts-expect-error plain ESM module without types
import { handleRunner, startRunner } from './server/runner.mjs';
// @ts-expect-error plain ESM module without types
import { handleSync } from './server/sync.mjs';
// @ts-expect-error plain ESM module without types
import { handleRecs } from './server/recs.mjs';

function serverRoutes(): Plugin {
  const mount = (server: { middlewares: { use: (path: string, fn: (req: any, res: any) => void) => void } }) => {
    server.middlewares.use('/proxy', (req, res) => void handleProxy(req, res));
    // connect strips the mount path, so put /ext back for handleRunner
    server.middlewares.use('/ext', (req, res) => {
      req.url = '/ext' + req.url;
      void handleRunner(req, res);
    });
    server.middlewares.use('/sync', (req, res) => {
      req.url = '/sync' + (req.url === '/' ? '' : req.url);
      void handleSync(req, res);
    });
    server.middlewares.use('/recs', (req, res) => void handleRecs(req, res));
    startRunner();
  };
  return {
    name: 'tachiyomi-web-server-routes',
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

/**
 * offline-files.json: every file of the build, so the service worker saves them all up front. Without it a screen
 * loaded on demand (Downloads, Settings…) and never opened online wouldn't open offline.
 */
function offlineFiles(): Plugin {
  return {
    name: 'tachiyomi-web-offline-files',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html').map((f) => '/' + f);
      this.emitFile({ type: 'asset', fileName: 'offline-files.json', source: JSON.stringify(files) });
    },
  };
}

/** dist/pdfjs: letters and picture formats some PDFs need, fetched only by those (src/lib/pdf.ts). */
function pdfFiles(): Plugin {
  return {
    name: 'tachiyomi-web-pdf-files',
    apply: 'build',
    closeBundle: () => ['cmaps', 'standard_fonts', 'wasm'].forEach((d) => cpSync(`node_modules/pdfjs-dist/${d}`, `dist/pdfjs/${d}`, { recursive: true })),
  };
}

/** dist/subtitles.mjs: the player's own way of turning subtitles into WebVTT, for the server's videos (server/localvideos.mjs). */
function serverSubtitles(): Plugin {
  return {
    name: 'tachiyomi-web-server-subtitles',
    apply: 'build',
    closeBundle: () => void buildSync({ entryPoints: ['src/lib/ownSubtitles.ts'], outfile: 'dist/subtitles.mjs', bundle: true, platform: 'node', target: 'node22', format: 'esm' }),
  };
}

/** dist/novelhost.mjs: the process that runs LNReader's plugins, with its packages in one file (server/novels.mjs starts it). */
function novelHost(): Plugin {
  return {
    name: 'tachiyomi-web-novel-host',
    apply: 'build',
    closeBundle: () =>
      void buildSync({ entryPoints: ['server/novelhost.mjs'], outfile: 'dist/novelhost.mjs', bundle: true, minify: true, platform: 'node', target: 'node22', format: 'esm', banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } }),
  };
}

export default defineConfig({
  plugins: [react(), serverRoutes(), offlineFiles(), pdfFiles(), serverSubtitles(), novelHost()],
  // the version the site shows (About), from package.json like the app's
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) },
  // .tools holds the SDKs and the running emulator, whose locked files crash the watcher
  server: { port: 5173, watch: { ignored: ['**/.tools/**', '**/apps/native/**', '**/data/**', '**/release/**'] } },
});
