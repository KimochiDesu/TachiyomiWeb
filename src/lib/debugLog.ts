// What goes into a problem report from this browser (More → Report a problem): versions, settings and the last errors.
// Kept only on this device, and sent only when someone sends a report.
import { db } from '../db';
import { getSettings } from '../settings';
import { accountStore } from './account';
import { syncStore } from './sync';
import { APP_VERSION } from './version';

const KEY = 'tw.debug.log';
const MAX = 120;
let lines: string[] = [];
try {
  lines = JSON.parse(localStorage.getItem(KEY) ?? '[]');
} catch {}
let saving = 0;

/** Takes out what gives access to something, or says who or where someone is (as server/problems.mjs does again). */
export function redact(s: string) {
  return s
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [removed]')
    .replace(/((?:x-api-token|set-cookie|cookie|authorization)["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[removed]')
    .replace(/((?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|session(?:id)?|signature|sig|auth)["']?\s*[:=]\s*["']?)[^\s"'&,;}<>]+/gi, '$1[removed]')
    .replace(/\/\/[^\s/@:]+:[^\s/@]+@/g, '//[removed]@')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(?<!\w\/)\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]');
}

export function note(kind: string, text: string) {
  lines.push(redact(`${new Date().toISOString()} ${kind}: ${text}`).slice(0, 1500));
  lines = lines.slice(-MAX);
  // after a crash and a reload the errors before it are still here
  saving ||= window.setTimeout(() => {
    saving = 0;
    try {
      localStorage.setItem(KEY, JSON.stringify(lines));
    } catch {}
  }, 500);
}

const say = (v: unknown) => {
  if (v instanceof Error) return v.stack?.includes(v.message) ? v.stack : `${v.name}: ${v.message}\n${v.stack ?? ''}`;
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v)?.slice(0, 500) ?? String(v);
  } catch {
    return String(v);
  }
};

const told = new Set<string>();
/** The admins get what broke, how often and in which version (More → Admin), so people needn't report each error. */
function tell(text: string) {
  const line = redact(text).slice(0, 1500);
  // the browser's own remarks, and what comes from its extensions
  if (told.has(line) || told.size >= 10 || /ResizeObserver loop|^Script error|(?:chrome|moz|safari-web)-extension:/.test(line) || !accountStore.get().me) return;
  told.add(line);
  void fetch('/__problem/auto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: line, version: APP_VERSION, page: `/${location.pathname.split('/')[1]}` }) }).catch(() => {});
}

/** Starts noting errors; once, as early as possible. */
export function startDebugLog() {
  const both = (kind: string, text: string) => (note(kind, text), tell(text));
  window.addEventListener('error', (e) => e.message && both('error', `${say(e.error ?? e.message)} (${e.filename?.split('/').pop() ?? ''}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => both('unhandled', say(e.reason)));
  for (const level of ['error', 'warn'] as const) {
    const real = console[level].bind(console);
    console[level] = (...a: unknown[]) => {
      note(`console.${level}`, a.map(say).join(' '));
      real(...a);
    };
  }
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const what = `${init?.method ?? (input instanceof Request ? input.method : 'GET')} ${url.origin === location.origin ? url.pathname : url.origin}`;
    try {
      const res = await real(input, init);
      if (res.status >= 400) {
        // the server says why in { error }; read from a copy, so whoever asked still gets the whole answer
        const why = res.headers.get('content-type')?.includes('json') ? await res.clone().json().then((j) => j?.error, () => '') : '';
        note('request', `${what} → ${res.status}${why ? ` ${why}` : ''}`);
      }
      return res;
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') note('request', `${what} failed: ${(e as Error)?.message}`);
      throw e;
    }
  };
}

export async function debugReport(from?: string) {
  const { extensionRepos, ...settings } = getSettings();
  const [manga, chapters, anime, downloads, estimate, reg] = await Promise.all([
    db.manga.where('favorite').equals(1).count().catch(() => '?'),
    db.chapters.count().catch(() => '?'),
    db.anime.where('favorite').equals(1).count().catch(() => '?'),
    db.downloads.count().catch(() => '?'),
    navigator.storage?.estimate?.().catch(() => null),
    navigator.serviceWorker?.getRegistration().catch(() => undefined),
  ]);
  const sync = syncStore.get();
  const mb = (n?: number) => (n === undefined ? '?' : `${Math.round(n / 1e6)} MB`);
  return redact(
    [
      '== Website ==',
      `Version: ${APP_VERSION}`,
      `Time: ${new Date().toString()}`,
      `Browser: ${navigator.userAgent}`,
      `Screen: ${innerWidth}x${innerHeight} at ${devicePixelRatio}, ${matchMedia('(display-mode: standalone)').matches ? 'installed app' : 'browser tab'}, ${navigator.maxTouchPoints ? 'touch' : 'no touch'}`,
      `Language: ${navigator.language}, online: ${navigator.onLine}, offline copy: ${reg?.active ? 'yes' : 'no'}${reg?.waiting ? ' (update waiting)' : ''}`,
      `Storage: ${mb(estimate?.usage)} of ${mb(estimate?.quota)}`,
      ...(from ? [`Reported from: ${from}`] : []),
      `Admin: ${accountStore.get().admin ? 'yes' : 'no'}`,
      `Library: ${manga} manga, ${chapters} chapters, ${anime} anime, ${downloads} downloads`,
      `Sync: ${JSON.stringify(sync)}`,
      `Settings: ${JSON.stringify({ ...settings, extensionRepos: `${extensionRepos.length} (addresses left out)` })}`,
      '',
      '== Last errors in this browser ==',
      ...(lines.length ? lines : ['none']),
    ].join('\n'),
  );
}
