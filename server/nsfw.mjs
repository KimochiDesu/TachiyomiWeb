// The NSFW filter: categories an account tags (its own; the website keeps the tag on the category, which syncs) and
// extensions the admins tag for everyone. Series in either are left out of the library, history and the rest, and of
// notifications, and so is what you only read without adding it to the library, where it plainly belongs there: from a
// source whose series in your library are all tagged, or of a hentai genre. They show only in the NSFW view (src/lib/nsfw.ts on the website, TwNsfw in the app).
//   GET  /__account/nsfw                            { sources: [id], categories: [name], left: [{ source, url }], hidden }
//        (for the app, which doesn't know our ids. left: series of tagged categories that aren't in the library any more.
//        hidden { pkgs, sources }: extensions the admins hide from this account's group: server/hidden.mjs)
//   POST /__account/nsfw { pkg, sources, on }       an extension, admins only
//   POST /__account/nsfw { category, on }           a manga category of mine by its name, from the app
// Extensions are kept in <SYNC_DATA>/nsfw.json: { pkg: [source id] }.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { hiddenFrom } from './hidden.mjs';
import { commitChanges, storeFor } from './sync.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'nsfw.json');
let tagged;
function load() {
  if (tagged) return tagged;
  try {
    tagged = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch {
    tagged = {};
  }
  return tagged;
}
function save() {
  mkdirSync(dirname(FILE()), { recursive: true });
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(tagged));
  renameSync(`${FILE()}.tmp`, FILE());
}

/** The sources of the tagged extensions. */
export const nsfwSources = () => new Set(Object.values(load()).flat());

/** Adds to `map` ({ pkg: [source id] }) the sources its extensions got since; whether there were any. */
export function addSources(map, extensions) {
  let changed = false;
  for (const e of extensions) {
    const had = map[e.pkg];
    const more = had && (e.sources ?? []).map((s) => String(s.id)).filter((id) => !had.includes(id));
    if (more?.length) changed = !!had.push(...more);
  }
  return changed;
}
/** The installed extensions, as the runner lists them: an update can bring a tagged one more sources. */
export function keepTags(extensions) {
  if (addSources(load(), extensions)) save();
}

const inTable = (store, t) => [...store.records.values()].filter((r) => r.t === t && r.d);

/** Whether a series of an account is NSFW: (its record, 'manga' or 'anime') => boolean. */
export function nsfwTest(name) {
  const sources = nsfwSources();
  const store = storeFor(name);
  const tags = (t) => new Set(inTable(store, t).filter((r) => r.d.nsfw).map((r) => r.id));
  const ids = { manga: tags('categories'), anime: tags('animeCategories') };
  const tagged = (d, kind) => [...(d.categories ?? []), ...(d.leftCategories ?? [])].some((c) => ids[kind].has(c));
  const plain = {};
  for (const kind of ['manga', 'anime']) plain[kind] = ids[kind].size ? plainlyNsfw(inTable(store, kind).map((r) => r.d), (d) => tagged(d, kind)) : () => false;
  return (d, kind = 'manga') => sources.has(String(d.sourceId)) || tagged(d, kind) || plain[kind](d);
}

/** Which series outside the library belong to the tagged ones (the same as in src/lib/nsfw.ts and the app's getMangaIdsIn). */
function plainlyNsfw(all, tagged) {
  const count = new Map(); // source -> series in the library, -Infinity with one that isn't tagged
  for (const d of all) if (d.favorite === 1) count.set(d.sourceId, (count.get(d.sourceId) ?? 0) + (tagged(d) ? 1 : -Infinity));
  return (d) => d.favorite === 0 && (count.get(d.sourceId) > 0 || (d.genres ?? []).some((g) => /hentai/i.test(g)));
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export async function handleNsfw(req, res) {
  try {
    const store = storeFor(req.user?.name ?? 'local');
    if (req.method === 'POST') {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 400, { error: 'Send JSON' });
      let body = '';
      for await (const c of req) if ((body += c).length > 50_000) return send(res, 400, { error: 'Too large' });
      const b = JSON.parse(body) ?? {};
      if (typeof b.on !== 'boolean') return send(res, 400, { error: 'On or off?' });
      if (b.pkg !== undefined) {
        if (!req.user?.admin) return send(res, 403, { error: 'Only an admin can tag extensions.' });
        if (typeof b.pkg !== 'string' || !/^[\w.-]{1,200}$/.test(b.pkg)) return send(res, 400, { error: 'Which extension?' });
        load();
        if (!b.on) tagged = Object.fromEntries(Object.entries(tagged).filter(([k]) => k !== b.pkg));
        else {
          const ids = (Array.isArray(b.sources) ? b.sources : []).map(String).filter((id) => /^-?\d{1,20}$/.test(id));
          if (!ids.length) return send(res, 400, { error: 'It has no sources' });
          tagged = { ...tagged, [b.pkg]: ids };
        }
        save();
      } else {
        const c = inTable(store, 'categories').find((r) => r.d.name === b.category);
        if (!c) return send(res, 404, { error: 'That category isn’t on the server yet: sync first' });
        commitChanges(store, [{ t: 'categories', id: c.id, op: 'put', ts: Date.now(), fields: { nsfw: b.on } }], 'nsfw');
      }
    } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const categories = inTable(store, 'categories').filter((r) => r.d.nsfw).map((r) => r.d.name);
    const nsfw = nsfwTest(req.user?.name ?? 'local');
    const left = inTable(store, 'manga').filter((r) => r.d.favorite !== 1 && nsfw(r.d)).map((r) => ({ source: String(r.d.sourceId), url: r.d.url }));
    const hidden = hiddenFrom(req.user);
    return send(res, 200, { sources: [...nsfwSources()], categories, left, hidden: { pkgs: [...hidden.pkgs], sources: [...hidden.sources] } });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
