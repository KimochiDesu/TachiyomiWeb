// Problem reports: what someone wrote about a problem, with a debug report their browser or phone put together
// (versions, settings, recent errors), for the server's admins. The server adds its own side: its version, the runner's
// state, sources that failed and its latest warnings. Passwords, keys and addresses are taken out before it's kept.
//
//   POST   /__problem                 { app, text, report }: anyone signed in (the app with its token too)
//   GET    /__admin/problems          the list, newest first (without the reports)
//   GET    /__admin/problems/<id>     one as a text file
//   DELETE /__admin/problems/<id>
//
// Errors the website ran into by itself (a crash, not a source that's down) are noted too, without a report:
//   POST   /__problem/auto            { text, version, page }: anyone signed in
//   GET    /__admin/errors            { items: [{ text, version, page, count, who: [name], first, last }], server: [line] }
//   DELETE /__admin/errors            all of them
//
// Kept in the folder "problems" next to the accounts file, the newest 100.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { format } from 'node:util';
import { recentFailures, runnerInfo, sourceNames } from './runner.mjs';
import { pushToAccount } from './updater.mjs';
import { listUsers, USERS_FILE, UserError } from './users.mjs';
import { VERSION } from './version.mjs';

const DIR = join(dirname(USERS_FILE), 'problems');
const KEEP = 100;
const PER_DAY = 10;
const MAX_BODY = 1024 * 1024;
const MAX_REPORT = 400_000;
const ID_RE = /^\d{13}-[0-9a-f]{8}$/;

/** Takes out what gives access to something, or says who or where someone is. */
export function redact(s) {
  return String(s)
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [removed]')
    .replace(/((?:x-api-token|x-runner-token|set-cookie|cookie|authorization)["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[removed]')
    .replace(/((?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|session(?:id)?|signature|sig|auth|code_verifier)["']?\s*[:=]\s*["']?)[^\s"'&,;}<>]+/gi, '$1[removed]')
    .replace(/\/\/[^\s/@:]+:[^\s/@]+@/g, '//[removed]@')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(?<!\w\/)\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]');
}

// ---------- the server's latest warnings and errors ----------
const log = [];
for (const level of ['warn', 'error']) {
  const real = console[level].bind(console);
  console[level] = (...a) => {
    log.push(`${new Date().toISOString()} ${level}: ${format(...a).slice(0, 2000)}`);
    if (log.length > 80) log.shift();
    real(...a);
  };
}

// ---------- errors the website ran into ----------
const ERRORS = join(dirname(USERS_FILE), 'errors.json');
const KEEP_ERRORS = 100;
let errors;
function loadErrors() {
  if (errors) return errors;
  try {
    errors = JSON.parse(readFileSync(ERRORS, 'utf8'));
  } catch {
    errors = [];
  }
  return errors;
}
function saveErrors() {
  writeFileSync(`${ERRORS}.tmp`, JSON.stringify(errors), { mode: 0o600 });
  renameSync(`${ERRORS}.tmp`, ERRORS);
}
const noted = new Map(); // account id -> times of the last hour

export async function handleSeenError(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
    const b = await readJson(req);
    const text = redact(String(b.text ?? '')).trim().slice(0, 1500);
    if (!text) return send(res, 400, { error: 'Nothing to note' });
    const who = req.user?.id ?? 'local';
    const times = (noted.get(who) ?? []).filter((t) => t > Date.now() - 3600e3);
    if (times.length >= 20) return send(res, 200, { ok: true });
    noted.set(who, [...times, Date.now()]);
    const version = String(b.version ?? '').slice(0, 20);
    const page = redact(String(b.page ?? '')).slice(0, 60);
    const name = req.user?.name ?? 'someone';
    loadErrors();
    // the same one again (its first line, in the same version) only counts up
    const line = text.split('\n')[0];
    const old = errors.find((e) => e.version === version && e.text.split('\n')[0] === line);
    const e = old ?? { text, version, page, count: 0, who: [], first: Date.now() };
    Object.assign(e, { count: e.count + 1, last: Date.now(), who: [...new Set([name, ...e.who])].slice(0, 20) });
    errors = [e, ...errors.filter((x) => x !== e)].slice(0, KEEP_ERRORS);
    saveErrors();
    return send(res, 200, { ok: true });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}

export function adminErrors(req, res) {
  if (req.method === 'DELETE') {
    errors = [];
    saveErrors();
  } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  return send(res, 200, { items: loadErrors(), server: log.slice(-40).reverse().map(redact) });
}

async function serverSide() {
  const names = await sourceNames().catch(() => new Map());
  const r = runnerInfo();
  const failed = recentFailures(24).slice(0, 40).map((f) => `${new Date(f.at).toISOString()} ${names.get(f.sourceId) ?? f.sourceId} (${f.kind}) ${f.op}: ${f.status} ${f.error ?? ''}`);
  return [
    '== Server ==',
    `Version: ${VERSION}, Node ${process.version}, ${process.platform}, up ${Math.round(process.uptime() / 60)} min`,
    `Extension runner: ${r.status}${r.error ? ` (${r.error})` : ''}, restarts ${r.restarts}`,
    '',
    '== Sources that failed in the last 24 hours ==',
    ...(failed.length ? failed : ['none']),
    '',
    '== Server warnings and errors ==',
    ...(log.length ? log : ['none']),
  ].join('\n');
}

// ---------- kept reports ----------
const files = () => {
  try {
    return readdirSync(DIR).filter((f) => f.endsWith('.json') && ID_RE.test(f.slice(0, -5))).sort().reverse();
  } catch {
    return [];
  }
};
const readReport = (f) => {
  try {
    return JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  } catch {
    return null;
  }
};

export function listProblems() {
  return files().map(readReport).filter(Boolean).map(({ report, server, ...p }) => p);
}

function asText(p) {
  return [`Tachiyomi Web problem report ${p.id}`, `From: ${p.name} (${p.app})`, `Sent: ${new Date(p.at).toISOString()}`, '', '== What happened ==', p.text, '', p.report, '', p.server, ''].join('\n');
}

const sent = new Map(); // account id -> times of the last day

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new UserError('The report is too large');
    parts.push(c);
  }
  return JSON.parse(Buffer.concat(parts).toString() || '{}');
}

export async function handleProblem(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
    const b = await readJson(req);
    const text = String(b.text ?? '').trim().slice(0, 4000);
    if (!text) throw new UserError('Write what went wrong');
    const who = req.user?.id ?? 'local';
    const now = Date.now();
    const times = (sent.get(who) ?? []).filter((t) => t > now - 864e5);
    if (times.length >= PER_DAY) return send(res, 429, { error: `At most ${PER_DAY} reports a day. Save this one as a file instead.` });
    sent.set(who, [...times, now]);
    const name = req.user?.name ?? 'someone';
    const p = { id: `${now}-${randomBytes(4).toString('hex')}`, at: now, name, app: b.app === 'android' ? 'Android app' : 'website', text: redact(text), report: redact(String(b.report ?? '').slice(0, MAX_REPORT)), server: redact(await serverSide()) };
    mkdirSync(DIR, { recursive: true });
    const file = join(DIR, `${p.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(p), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    for (const f of files().slice(KEEP)) unlinkSync(join(DIR, f));
    for (const u of listUsers().filter((x) => x.admin && x.name !== name)) pushToAccount(u.name, { title: `Problem report from ${name}`, body: p.text.slice(0, 150), url: '/more/admin', tag: `problem-${p.id}` }).catch(() => {});
    send(res, 200, { ok: true, id: p.id });
  } catch (e) {
    const bad = e instanceof UserError || e instanceof SyntaxError;
    if (!bad) console.error('problem report:', e.message);
    if (!res.headersSent) send(res, bad ? 400 : 500, { error: bad ? e.message : "The report couldn't be kept" });
  }
}

/** The admin page's side (server/admin.mjs, which checks that it is an admin). */
export function adminProblems(req, res, path) {
  const id = path.slice('/__admin/problems/'.length);
  if (path === '/__admin/problems' && req.method === 'GET') return send(res, 200, { problems: listProblems() });
  if (!ID_RE.test(id) || !existsSync(join(DIR, `${id}.json`))) return send(res, 404, { error: 'That report is gone' });
  if (req.method === 'GET') {
    const p = readReport(`${id}.json`);
    if (!p) return send(res, 500, { error: "That report can't be read" });
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="tachiyomi-web-report-${id}.txt"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    return res.end(asText(p));
  }
  if (req.method === 'DELETE') {
    unlinkSync(join(DIR, `${id}.json`));
    return send(res, 200, { problems: listProblems() });
  }
  return send(res, 404, { error: 'Not found' });
}
