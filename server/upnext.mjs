// Up next, for the app (the website keeps it in the library itself: src/lib/upNext.ts). The place in the list is a
// field of the series, `queued`: when it was added, or where it was moved to; 0 or missing: not in it.
//   GET  /__account/upnext[?nsfw=1]                         { items: [{ kind, sourceId, url, title, thumbnailUrl, place }] }
//        nsfw: those of the NSFW view instead (server/nsfw.mjs)
//   POST /__account/upnext { kind, sourceId, url, place }   place 0 takes it off
import { nsfwTest } from './nsfw.mjs';
import { commitChanges, storeFor } from './sync.mjs';

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export async function handleUpNext(req, res) {
  try {
    const name = req.user?.name ?? 'local';
    const store = storeFor(name);
    const library = () => [...store.records.values()].filter((r) => (r.t === 'manga' || r.t === 'anime') && r.d?.favorite === 1);
    if (req.method === 'POST') {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 400, { error: 'Send JSON' });
      let body = '';
      for await (const c of req) if ((body += c).length > 10_000) return send(res, 400, { error: 'Too large' });
      const b = JSON.parse(body) ?? {};
      if (!Number.isSafeInteger(b.place) || b.place < 0) return send(res, 400, { error: 'Which place?' });
      const r = library().find((x) => x.t === b.kind && String(x.d.sourceId) === String(b.sourceId) && x.d.url === b.url);
      if (!r) return send(res, 404, { error: 'It isn’t in your library on the server yet: sync first' });
      commitChanges(store, [{ t: r.t, id: r.id, op: 'put', ts: Date.now(), fields: { queued: b.place } }], 'upnext');
    } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const nsfw = nsfwTest(name);
    const hidden = new URL(req.url, 'http://localhost').searchParams.get('nsfw') === '1';
    const items = library()
      .filter((r) => r.d.queued > 0 && nsfw(r.d, r.t) === hidden)
      .map(({ t, d }) => ({ kind: t, sourceId: String(d.sourceId), url: d.url, title: d.custom?.title || d.title, thumbnailUrl: d.thumbnailUrl ?? null, place: d.queued }))
      .sort((a, b) => a.place - b.place);
    return send(res, 200, { items });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
