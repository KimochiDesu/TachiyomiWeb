// Small image/API proxy so the browser can talk to manga sources that do not
// send CORS headers. Only hosts on the allow-list can be reached, so this can
// not be used as an open proxy.
import { Readable } from 'node:stream';

// Sources run as extensions on the server, which fetches their pages and images itself. What's left are the
// covers of the recommendation sites (server/recs.mjs).
const ALLOWED_HOSTS = [/^s4\.anilist\.co$/, /^cdn\.myanimelist\.net$/, /^cdn\.mangaupdates\.com$/];

const USER_AGENT = 'TachiyomiWeb/1.0 (+https://github.com/jobobby04/TachiyomiSY)';

function isAllowed(url) {
  return url.protocol === 'https:' && ALLOWED_HOSTS.some((re) => re.test(url.hostname));
}

function send(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(message);
}

export async function handleProxy(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  const params = new URL(req.url, 'http://localhost').searchParams;
  let target;
  try {
    target = new URL(params.get('url') ?? '');
  } catch {
    return send(res, 400, 'Missing or invalid url');
  }

  try {
    let upstream;
    // Follow redirects by hand so every hop is checked against the allow-list.
    for (let hop = 0; hop < 4; hop++) {
      if (!isAllowed(target)) return send(res, 403, `Host not allowed: ${target.hostname}`);
      upstream = await fetch(target, {
        method: req.method,
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: req.headers.accept ?? '*/*',
        },
      });
      if (upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location')) {
        target = new URL(upstream.headers.get('location'), target);
        continue;
      }
      break;
    }

    res.statusCode = upstream.status;
    const type = upstream.headers.get('content-type');
    if (type) res.setHeader('Content-Type', type);
    const isImage = type?.startsWith('image/');
    res.setHeader('Cache-Control', isImage ? 'public, max-age=604800, immutable' : 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!upstream.body || req.method === 'HEAD') return res.end();
    Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    send(res, 502, `Upstream request failed: ${err?.message ?? err}`);
  }
}
