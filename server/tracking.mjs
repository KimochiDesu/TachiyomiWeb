// Trackers for the website: AniList and MyAnimeList. An account signs in to them once, links a series or anime to its
// page there, and what it reads or watches (on the website, or in the app through the sync) moves the tracker forward.
//
// Each tracker needs an API client made by the server's admin (free, a minute's work): only its public id is kept, in
// trackers.json next to users.json. Sign-ins are in SYNC_DATA/users/<name>/tracking-auth.json (left out of backups:
// they are keys to someone's tracker account) and links in tracking.json next to it.
//
//   GET    /__track                      { services: { anilist: { configured, user, error }, mal: … }, admin, callback }
//   GET    /__track/list?service&kind    { entries } the account's whole list there: { id, title, titles, url, cover, total,
//                                        status, progress, score }, without novels
//   POST   /__track/import               { service, kind, id, entry }  links an entry to one of that list as it is, without
//                                        asking the tracker again
//   POST   /__track/config               { anilist?, mal? }: client ids ('' removes one). Admins only
//   POST   /__track/start                { service, origin } -> { url }: the tracker's own page to allow access on
//   POST   /__track/finish               { state, token } (AniList) or { state, code } (MyAnimeList)
//   DELETE /__track/account/<service>    sign out
//   GET    /__track/search?service=&kind=&q=
//   GET    /__track/links?kind=&id=      this entry's links
//   POST   /__track/links                { service, kind, id, remoteId }
//   PATCH  /__track/links                { service, kind, id, status?, progress?, score? }
//   DELETE /__track/links?service=&kind=&id=
//   POST   /__track/move                 { kind, from, to }: an entry moved to another source keeps its links
//
// Progress only ever goes up by itself: unread chapters, or a tracker that is ahead, are left alone.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { onCommitted, storeFor } from './sync.mjs';
import { NAME_RE, USERS_FILE, UserError } from './users.mjs';

const ROOT = resolve(process.env.SYNC_DATA ?? 'data/sync');
const CONFIG = join(dirname(USERS_FILE), 'trackers.json');
const ANILIST = process.env.ANILIST_API ?? 'https://graphql.anilist.co';
const ANILIST_AUTH = process.env.ANILIST_AUTH ?? 'https://anilist.co/api/v2/oauth/authorize';
const MAL = process.env.MAL_API ?? 'https://api.myanimelist.net/v2';
const MAL_AUTH = process.env.MAL_AUTH ?? 'https://myanimelist.net/v1/oauth2';
const CALLBACK = '/more/settings/tracking';
const SERVICES = ['anilist', 'mal'];
const STATUSES = ['current', 'completed', 'paused', 'dropped', 'planning'];
const SETTLE_MS = Number(process.env.TRACK_SETTLE_MS ?? 5000);
const RETRY_MS = 15 * 60_000;

// ---------- files ----------
const readJsonFile = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
function writeJsonFile(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
const dirOf = (name) => join(ROOT, 'users', name);
const clients = () => readJsonFile(CONFIG, {});
const readAuth = (name) => readJsonFile(join(dirOf(name), 'tracking-auth.json'), {});
const writeAuth = (name, v) => writeJsonFile(join(dirOf(name), 'tracking-auth.json'), v);
const readLinks = (name) => readJsonFile(join(dirOf(name), 'tracking.json'), {});
const writeLinks = (name, v) => writeJsonFile(join(dirOf(name), 'tracking.json'), v);
/** Changes one link, read again just before writing: a call to the tracker may have taken seconds. */
function patchLink(name, key, service, fn) {
  const links = readLinks(name);
  const next = fn(links[key]?.[service]);
  if (next) (links[key] ??= {})[service] = next;
  else if (links[key]) {
    delete links[key][service];
    if (!Object.keys(links[key]).length) delete links[key];
  }
  writeLinks(name, links);
  return next;
}
function patchAuth(name, service, fn) {
  const auth = readAuth(name);
  const next = fn(auth[service]);
  if (next) auth[service] = next;
  else delete auth[service];
  writeAuth(name, auth);
  return next;
}

// ---------- the trackers ----------
class SignedOut extends UserError {}

async function http(url, init, what) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error(`${what} didn't answer`);
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {}
  // the server's client ID was refused, not the person's account
  if (data?.error === 'invalid_client') throw new UserError(`${what} refused this server's client ID: an admin has to create one with App Type “other” (“web” needs a secret) and paste it under Settings → Tracking`);
  if (res.status === 401) throw new SignedOut(`${what} signed this account out: sign in again under Settings → Tracking`);
  if (res.status === 429) throw new Error(`${what} is limiting requests: try again in a minute`);
  if (!res.ok || data?.errors) {
    const msg = data?.errors?.[0]?.message ?? data?.message ?? data?.error ?? `HTTP ${res.status}`;
    if (/invalid token/i.test(msg)) throw new SignedOut(`${what} signed this account out: sign in again under Settings → Tracking`);
    throw new Error(`${what}: ${String(msg).slice(0, 200)}`);
  }
  return data ?? {};
}

const AL_STATUS = { current: 'CURRENT', completed: 'COMPLETED', paused: 'PAUSED', dropped: 'DROPPED', planning: 'PLANNING' };
const fromAl = (s) => (s === 'REPEATING' ? 'current' : (STATUSES.find((k) => AL_STATUS[k] === s) ?? 'current'));
const AL_MEDIA = 'id type siteUrl format startDate { year } title { userPreferred } coverImage { medium } chapters episodes';
const anilist = {
  name: 'AniList',
  async call(auth, query, variables) {
    const r = await http(
      ANILIST,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${auth.token}` }, body: JSON.stringify({ query, variables }) },
      'AniList',
    );
    return r.data;
  },
  media: (m) => ({
    id: m.id,
    title: m.title?.userPreferred ?? `#${m.id}`,
    url: m.siteUrl,
    cover: m.coverImage?.medium ?? null,
    year: m.startDate?.year ?? null,
    format: m.format ? m.format.replace(/_/g, ' ').toLowerCase() : null,
    total: m.chapters ?? m.episodes ?? 0,
  }),
  async whoAmI(auth) {
    return (await this.call(auth, '{ Viewer { id name } }')).Viewer.name;
  },
  async search(auth, kind, q) {
    const d = await this.call(auth, `query ($q: String, $t: MediaType) { Page(perPage: 15) { media(search: $q, type: $t, format_not_in: [NOVEL]) { ${AL_MEDIA} } } }`, { q, t: kind === 'anime' ? 'ANIME' : 'MANGA' });
    return d.Page.media.map(this.media);
  },
  async get(auth, kind, id) {
    const d = await this.call(auth, `query ($id: Int, $t: MediaType) { Media(id: $id, type: $t) { ${AL_MEDIA} mediaListEntry { status progress score(format: POINT_100) } } }`, { id, t: kind === 'anime' ? 'ANIME' : 'MANGA' });
    const e = d.Media.mediaListEntry;
    return { ...this.media(d.Media), entry: e ? { status: fromAl(e.status), progress: e.progress ?? 0, score: Math.round((e.score ?? 0) / 10) } : null };
  },
  async list(auth, kind) {
    const d = await this.call(
      auth,
      `query ($u: String, $t: MediaType) { MediaListCollection(userName: $u, type: $t) { lists { entries { status progress score(format: POINT_100) media { ${AL_MEDIA} synonyms names: title { romaji english native } } } } } }`,
      { u: auth.name, t: kind === 'anime' ? 'ANIME' : 'MANGA' },
    );
    // an entry on a custom list is in there twice
    const all = new Map();
    for (const e of (d.MediaListCollection?.lists ?? []).flatMap((l) => l.entries)) {
      if (e.media.format === 'NOVEL') continue;
      const m = this.media(e.media);
      const titles = [m.title, ...Object.values(e.media.names ?? {}), ...(e.media.synonyms ?? [])];
      all.set(m.id, { ...m, titles, status: fromAl(e.status), progress: e.progress ?? 0, score: Math.round((e.score ?? 0) / 10) });
    }
    return [...all.values()];
  },
  async save(auth, _kind, id, p) {
    const v = { id };
    if (p.status) v.status = AL_STATUS[p.status];
    if (p.progress !== undefined) v.progress = p.progress;
    if (p.score !== undefined) v.score = p.score * 10;
    await this.call(auth, 'mutation ($id: Int, $status: MediaListStatus, $progress: Int, $score: Int) { SaveMediaListEntry(mediaId: $id, status: $status, progress: $progress, scoreRaw: $score) { id } }', v);
  },
};

const MAL_STATUS = {
  manga: { current: 'reading', completed: 'completed', paused: 'on_hold', dropped: 'dropped', planning: 'plan_to_read' },
  anime: { current: 'watching', completed: 'completed', paused: 'on_hold', dropped: 'dropped', planning: 'plan_to_watch' },
};
const MAL_FIELDS = 'media_type,start_date,num_chapters,num_episodes';
const mal = {
  name: 'MyAnimeList',
  async call(auth, path, init = {}) {
    return http(`${MAL}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${auth.token}` } }, 'MyAnimeList');
  },
  media: (kind) => (n) => ({
    id: n.id,
    title: n.title,
    url: `https://myanimelist.net/${kind}/${n.id}`,
    cover: n.main_picture?.medium ?? null,
    year: Number(String(n.start_date ?? '').slice(0, 4)) || null,
    format: n.media_type ? n.media_type.replace(/_/g, ' ') : null,
    total: n.num_chapters ?? n.num_episodes ?? 0,
  }),
  async whoAmI(auth) {
    return (await this.call(auth, '/users/@me')).name;
  },
  async search(auth, kind, q) {
    if (q.length < 3) throw new UserError('MyAnimeList needs at least 3 letters');
    const d = await this.call(auth, `/${kind}?${new URLSearchParams({ q: q.slice(0, 64), limit: '15', nsfw: 'true', fields: MAL_FIELDS })}`);
    return (d.data ?? []).map((x) => x.node).filter((n) => !/novel/.test(n.media_type ?? '')).map(this.media(kind));
  },
  async get(auth, kind, id) {
    const n = await this.call(auth, `/${kind}/${id}?fields=${MAL_FIELDS},my_list_status`);
    const e = n.my_list_status;
    const names = MAL_STATUS[kind];
    return {
      ...this.media(kind)(n),
      entry: e ? { status: STATUSES.find((k) => names[k] === e.status) ?? 'current', progress: e.num_chapters_read ?? e.num_episodes_watched ?? 0, score: e.score ?? 0 } : null,
    };
  },
  async list(auth, kind) {
    const names = MAL_STATUS[kind];
    const out = [];
    for (let offset = 0, more = true; more && offset < 20_000; offset += 500) {
      const d = await this.call(auth, `/users/@me/${kind}list?${new URLSearchParams({ limit: '500', offset: String(offset), nsfw: 'true', fields: `list_status,alternative_titles,${MAL_FIELDS}` })}`);
      for (const { node: n, list_status: e } of d.data ?? []) {
        if (/novel/.test(n.media_type ?? '')) continue;
        const alt = n.alternative_titles ?? {};
        const status = STATUSES.find((k) => names[k] === e?.status) ?? 'current';
        out.push({ ...this.media(kind)(n), titles: [n.title, alt.en, alt.ja, ...(alt.synonyms ?? [])], status, progress: e?.num_chapters_read ?? e?.num_episodes_watched ?? 0, score: e?.score ?? 0 });
      }
      more = !!d.paging?.next;
    }
    return out;
  },
  async save(auth, kind, id, p) {
    const body = new URLSearchParams();
    if (p.status) body.set('status', MAL_STATUS[kind][p.status]);
    if (p.progress !== undefined) body.set(kind === 'anime' ? 'num_watched_episodes' : 'num_chapters_read', String(p.progress));
    if (p.score !== undefined) body.set('score', String(p.score));
    await this.call(auth, `/${kind}/${id}/my_list_status`, { method: 'PATCH', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  },
};
const API = { anilist, mal };

async function malToken(params) {
  const t = await http(`${MAL_AUTH}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clients().mal ?? '', ...params }) }, 'MyAnimeList');
  if (!t.access_token) throw new Error('MyAnimeList gave no access');
  return { token: t.access_token, refresh: t.refresh_token, expires: Date.now() + (t.expires_in ?? 3600) * 1000 };
}

/** name -> a token refresh under way: a refresh token works once, so two at a time would sign the account out */
const refreshing = new Map();

/** The account's sign-in for a tracker, renewed when it's about to run out. */
async function authFor(name, service) {
  const a = readAuth(name)[service];
  if (!a) throw new SignedOut(`Sign in to ${API[service].name} first (Settings → Tracking)`);
  if (a.expires > Date.now() + 60 * 60_000) return a;
  if (service !== 'mal' || !a.refresh) {
    if (a.expires > Date.now()) return a;
    throw new SignedOut(`${API[service].name} signed this account out: sign in again under Settings → Tracking`);
  }
  if (!refreshing.has(name)) {
    refreshing.set(
      name,
      malToken({ grant_type: 'refresh_token', refresh_token: a.refresh })
        // signed out meanwhile: stay signed out
        .then((t) => patchAuth(name, 'mal', (cur) => cur && { ...cur, ...t, error: undefined }) ?? { ...a, ...t })
        .finally(() => refreshing.delete(name)),
    );
  }
  return refreshing.get(name);
}

/** Runs a call to a tracker; a sign-in it no longer takes is remembered, so the website can say so. */
async function using(name, service, fn) {
  try {
    const auth = await authFor(name, service);
    const r = await fn(API[service], auth);
    if (auth.error) patchAuth(name, service, (cur) => cur && { ...cur, error: undefined });
    return r;
  } catch (e) {
    if (e instanceof SignedOut) patchAuth(name, service, (cur) => cur && { ...cur, error: e.message });
    throw e;
  }
}

// ---------- progress ----------
const keyOf = (kind, id) => `${kind}|${id}`;

/** The highest chapter read (or episode seen) of an entry and what's merged into it. */
function localProgress(store, kind, id) {
  const anime = kind === 'anime';
  let entry = null;
  for (const r of store.records.values()) {
    if (r.t === (anime ? 'anime' : 'manga') && r.id === id) {
      entry = r.d;
      break;
    }
  }
  const ids = new Set([id, ...(entry?.merged ?? [])]);
  let max = 0;
  for (const r of store.records.values()) {
    if (!r.d || r.t !== (anime ? 'episodes' : 'chapters')) continue;
    if (!(anime ? r.d.seen : r.d.read) || !ids.has(anime ? r.d.animeId : r.d.mangaId)) continue;
    max = Math.max(max, Math.floor((anime ? r.d.episodeNumber : r.d.chapterNumber) ?? 0));
  }
  return max;
}

/** What to send so the tracker shows `local`, or null when there's nothing to move. */
export function advance(entry, local, total) {
  if (entry && local <= entry.progress) return null;
  if (total > 0 && local > total) return null;
  if (!entry) return { status: local && total === local ? 'completed' : local ? 'current' : 'planning', progress: local };
  const patch = { progress: local };
  if (total > 0 && local === total) patch.status = 'completed';
  else if (entry.status !== 'current') patch.status = 'current';
  return patch;
}

/** Brings one link up to what was read here. */
async function push(name, key, service) {
  const [kind] = key.split('|', 1);
  const id = key.slice(kind.length + 1);
  const link = readLinks(name)[key]?.[service];
  if (!link) return;
  const local = localProgress(storeFor(name), kind, id);
  if (local <= (link.local ?? 0) && !link.waiting) return;
  try {
    const remote = await using(name, service, async (api, auth) => {
      const r = await api.get(auth, kind, link.id);
      const patch = advance(r.entry, local, r.total);
      if (patch) await api.save(auth, kind, link.id, patch);
      return { ...r, entry: { ...(r.entry ?? { score: 0 }), ...patch } };
    });
    const note = remote.total > 0 && local > remote.total ? `Yours is at ${local}, but this entry has only ${remote.total}: it may be numbered differently there` : null;
    patchLink(name, key, service, (l) => l && { ...l, ...viewOf(remote), local, waiting: false, error: note });
  } catch (e) {
    patchLink(name, key, service, (l) => l && { ...l, waiting: true, error: e.message });
  }
}
const viewOf = (r) => ({ title: r.title, url: r.url, total: r.total, status: r.entry?.status ?? 'planning', progress: r.entry?.progress ?? 0, score: r.entry?.score ?? 0 });

/** name -> the link keys that changed, sent a few seconds later: marking 50 chapters read is one update */
const dirty = new Map();
let timer = null;
let busy = Promise.resolve();
function soon(name, key) {
  if (!dirty.has(name)) dirty.set(name, new Set());
  dirty.get(name).add(key);
  timer ??= setTimeout(() => {
    timer = null;
    const work = [...dirty];
    dirty.clear();
    // one at a time: trackers allow only so many requests a minute
    busy = busy.then(async () => {
      for (const [n, keys] of work) for (const k of keys) for (const s of Object.keys(readLinks(n)[k] ?? {})) await push(n, k, s);
    }).catch((e) => console.warn('tracking:', e.message));
  }, SETTLE_MS);
}

onCommitted((store, changed) => {
  const entries = new Set();
  for (const r of changed) {
    if (r.t === 'chapters' && r.d?.read) entries.add(keyOf('manga', r.d.mangaId));
    else if (r.t === 'episodes' && r.d?.seen) entries.add(keyOf('anime', r.d.animeId));
  }
  if (!entries.size) return;
  const name = basename(store.dir);
  const links = readLinks(name);
  const linked = Object.keys(links);
  if (!linked.length) return;
  for (const k of linked) if (entries.has(k)) soon(name, k);
  // a chapter of an entry merged into a linked one counts for that one
  for (const k of linked) {
    if (entries.has(k) || !k.startsWith('manga|')) continue;
    const merged = [...store.records.values()].find((r) => r.t === 'manga' && r.id === k.slice(6))?.d?.merged;
    if (merged?.some((id) => entries.has(keyOf('manga', id)))) soon(name, k);
  }
});

/** What couldn't be sent (the tracker was down) is tried again now and then. */
export function startTracking() {
  setInterval(() => {
    let names = [];
    try {
      names = readdirSync(join(ROOT, 'users')).filter((n) => NAME_RE.test(n) && existsSync(join(dirOf(n), 'tracking.json')));
    } catch {}
    for (const n of names) {
      const auth = readAuth(n);
      for (const [k, l] of Object.entries(readLinks(n))) if (Object.entries(l).some(([s, x]) => x.waiting && auth[s] && !auth[s].error)) soon(n, k);
    }
  }, RETRY_MS).unref();
}

// ---------- requests ----------
/** state -> a sign-in under way: { name, service, verifier, redirect, at } */
const pending = new Map();

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > 16 * 1024) throw new UserError('Too large');
    parts.push(c);
  }
  const v = JSON.parse(Buffer.concat(parts).toString() || '{}');
  if (!v || typeof v !== 'object') throw new UserError('Not understood');
  return v;
}
function serviceOf(v) {
  if (!SERVICES.includes(v)) throw new UserError('Which tracker?');
  return v;
}
function entryOf(v) {
  const kind = v.kind === 'anime' ? 'anime' : 'manga';
  if (typeof v.id !== 'string' || !v.id || v.id.length > 4000) throw new UserError('Which entry?');
  return { kind, id: v.id, key: keyOf(kind, v.id) };
}

function status(name, admin) {
  const c = clients();
  const auth = readAuth(name);
  return {
    services: Object.fromEntries(SERVICES.map((s) => [s, { name: API[s].name, configured: !!c[s], user: auth[s]?.name ?? null, error: auth[s]?.error ?? null, ...(admin && { clientId: c[s] ?? '' }) }])),
    admin,
    callback: CALLBACK,
  };
}

/** /__track and /__track/*: answers the request. */
export async function handleTracking(req, res, path) {
  const name = req.user?.name ?? 'local';
  // without accounts everyone is the owner of the server
  const admin = !req.user || !!req.user.admin;
  const m = req.method;
  const url = new URL(req.url, 'http://localhost');
  const [what = '', arg] = path.split('/').slice(2);
  try {
    if (!what && m === 'GET') return send(res, 200, status(name, admin));

    if (what === 'config' && m === 'POST') {
      if (!admin) return send(res, 403, { error: 'Only admins set up trackers' });
      const b = await readBody(req);
      const c = clients();
      for (const s of SERVICES) {
        if (typeof b[s] !== 'string') continue;
        const id = b[s].trim();
        if (id && !(s === 'anilist' ? /^\d{1,10}$/ : /^[\w-]{16,64}$/).test(id)) throw new UserError(`That isn't ${s === 'anilist' ? 'an AniList client ID: it is a number' : 'a MyAnimeList client ID: it is 32 letters and numbers'}`);
        if (id) c[s] = id;
        else delete c[s];
      }
      writeJsonFile(CONFIG, c);
      return send(res, 200, status(name, admin));
    }

    if (what === 'start' && m === 'POST') {
      const b = await readBody(req);
      const service = serviceOf(b.service);
      const client = clients()[service];
      if (!client) throw new UserError(`An admin has to set up ${API[service].name} first`);
      for (const [k, p] of pending) if (Date.now() - p.at > 15 * 60_000) pending.delete(k);
      const state = randomBytes(18).toString('base64url');
      const verifier = randomBytes(48).toString('base64url');
      const redirect = new URL(CALLBACK, String(b.origin)).href;
      pending.set(state, { name, service, verifier, redirect, at: Date.now() });
      // AniList answers with the token itself in the address (after #), to the redirect address of the client
      const to =
        service === 'anilist'
          ? `${ANILIST_AUTH}?${new URLSearchParams({ client_id: client, response_type: 'token' })}`
          : `${MAL_AUTH}/authorize?${new URLSearchParams({ response_type: 'code', client_id: client, state, code_challenge: verifier, code_challenge_method: 'plain', redirect_uri: redirect })}`;
      return send(res, 200, { url: to, state });
    }

    if (what === 'finish' && m === 'POST') {
      const b = await readBody(req);
      const p = pending.get(b.state);
      if (!p || p.name !== name) throw new UserError('That sign-in took too long: try again');
      pending.delete(b.state);
      let auth;
      if (p.service === 'anilist') {
        if (typeof b.token !== 'string' || b.token.length > 8000) throw new UserError('AniList gave no access');
        auth = { token: b.token, expires: Date.now() + (Number(b.expiresIn) || 31536000) * 1000 };
      } else {
        if (typeof b.code !== 'string') throw new UserError('MyAnimeList gave no access');
        auth = await malToken({ grant_type: 'authorization_code', code: b.code, code_verifier: p.verifier, redirect_uri: p.redirect });
      }
      const who = await API[p.service].whoAmI(auth);
      patchAuth(name, p.service, () => ({ ...auth, name: who }));
      for (const [k, l] of Object.entries(readLinks(name))) if (l[p.service]?.waiting) soon(name, k);
      return send(res, 200, status(name, admin));
    }

    if (what === 'account' && m === 'DELETE') {
      patchAuth(name, serviceOf(arg), () => null);
      return send(res, 200, status(name, admin));
    }

    if (what === 'search' && m === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
      if (!q) return send(res, 200, { results: [] });
      const kind = url.searchParams.get('kind') === 'anime' ? 'anime' : 'manga';
      return send(res, 200, { results: await using(name, serviceOf(url.searchParams.get('service')), (api, auth) => api.search(auth, kind, q)) });
    }

    if (what === 'list' && m === 'GET') {
      const kind = url.searchParams.get('kind') === 'anime' ? 'anime' : 'manga';
      const entries = await using(name, serviceOf(url.searchParams.get('service')), (api, auth) => api.list(auth, kind));
      return send(res, 200, { entries: entries.map((e) => ({ ...e, titles: [...new Set(e.titles.filter(Boolean))].slice(0, 12) })) });
    }

    if (what === 'import' && m === 'POST') {
      const b = await readBody(req);
      const { kind, key } = entryOf(b);
      const service = serviceOf(b.service);
      const e = b.entry ?? {};
      const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
      const site = service === 'mal' ? 'https://myanimelist.net/' : 'https://anilist.co/';
      if (!whole(e.id, 1e9) || !e.id || !whole(e.progress, 1e5) || !whole(e.total, 1e5) || !whole(e.score, 10) || !STATUSES.includes(e.status) || !String(e.url).startsWith(site)) throw new UserError('Not an entry of the list');
      // one that's linked already stays as it is
      patchLink(name, key, service, (l) => l ?? { id: e.id, title: String(e.title).slice(0, 500), url: String(e.url).slice(0, 500), total: e.total, status: e.status, progress: e.progress, score: e.score, local: e.progress, waiting: false, error: null });
      // read further here than there: that's sent
      soon(name, key);
      return send(res, 200, { links: readLinks(name)[key] });
    }

    if (what === 'links') {
      const given = m === 'GET' || m === 'DELETE' ? Object.fromEntries(url.searchParams) : await readBody(req);
      const { kind, id, key } = entryOf(given);
      const links = () => readLinks(name)[key] ?? {};
      if (m === 'GET') return send(res, 200, { links: links() });
      const service = serviceOf(given.service);
      if (m === 'DELETE') {
        patchLink(name, key, service, () => null);
        return send(res, 200, { links: links() });
      }
      if (m === 'POST') {
        const remoteId = Number(given.remoteId);
        if (!Number.isSafeInteger(remoteId) || remoteId <= 0) throw new UserError('Which one?');
        const local = localProgress(storeFor(name), kind, id);
        const remote = await using(name, service, async (api, auth) => {
          const r = await api.get(auth, kind, remoteId);
          const patch = advance(r.entry, local, r.total) ?? (r.entry ? null : { status: 'current', progress: 0 });
          if (patch) await api.save(auth, kind, remoteId, patch);
          return { ...r, entry: { ...(r.entry ?? { score: 0 }), ...patch } };
        });
        patchLink(name, key, service, () => ({ id: remoteId, ...viewOf(remote), local, waiting: false, error: null }));
        return send(res, 200, { links: links() });
      }
      if (m === 'PATCH') {
        const link = links()[service];
        if (!link) throw new UserError("It isn't linked any more");
        const p = {};
        if (STATUSES.includes(given.status)) p.status = given.status;
        if (Number.isInteger(given.progress) && given.progress >= 0 && given.progress < 100_000) p.progress = given.progress;
        if (Number.isInteger(given.score) && given.score >= 0 && given.score <= 10) p.score = given.score;
        if (!Object.keys(p).length) throw new UserError('Nothing to change');
        await using(name, service, (api, auth) => api.save(auth, kind, link.id, p));
        patchLink(name, key, service, (l) => l && { ...l, ...p, error: null });
        return send(res, 200, { links: links() });
      }
    }

    if (what === 'move' && m === 'POST') {
      const b = await readBody(req);
      const from = entryOf({ kind: b.kind, id: b.from });
      const to = entryOf({ kind: b.kind, id: b.to });
      const all = readLinks(name);
      if (all[from.key] && from.key !== to.key) {
        all[to.key] = { ...all[from.key], ...all[to.key] };
        delete all[from.key];
        writeLinks(name, all);
      }
      return send(res, 200, { links: all[to.key] ?? {} });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof UserError || e instanceof SyntaxError || e instanceof TypeError) return send(res, 400, { error: e.message });
    return send(res, 502, { error: e.message });
  }
}
