// Link previews: Discord, Telegram, Slack and the like show a card for a link to this site. Their link fetchers
// have no account here, so they'd only see the sign-in page. They get a small page of Open Graph tags instead:
// the series' title, summary and cover for a series (or anime) page, the site's name and icon for the rest.
// Nothing about anyone's library is shown, only what the source's site says about the series, and the rest of
// the site still needs signing in.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runnerCall, runnerCover } from './runner.mjs';
import { readUsers } from './users.mjs';
import { storeFor } from './sync.mjs';

// only names link fetchers use (not in-app browsers, where a person opens the link and should get the site)
const BOTS =
  /Discordbot|Twitterbot|facebookexternalhit|Facebot|meta-externalagent|Slackbot-LinkExpanding|Slack-ImgProxy|TelegramBot|WhatsApp\/|LinkedInBot|Embedly|redditbot|SkypeUriPreview|Iframely|vkShare|Mastodon\/|Pleroma|Akkoma|Misskey|Cardyb|Synapse|Pinterestbot|kakaotalk-scrap|Mattermost-Bot|ZulipURLPreview|Revoltbot|Google-PageRenderer/i;

const STATUS = ['', 'Ongoing', 'Completed', 'Licensed', 'Publishing finished', 'Cancelled', 'On hiatus'];
const SITE = 'Tachiyomi Web';
const COLOR = '#4F6BED';

export const isPreviewBot = (req) => req.method === 'GET' && BOTS.test(String(req.headers['user-agent'] ?? ''));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const origin = (req) => {
  const proto = String(req.headers['x-forwarded-proto'] ?? (req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
  return `${proto}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;
};

function card(res, { title, description, image, url, large, imageAlt }) {
  const tags = [
    ['og:site_name', SITE],
    ['og:type', 'website'],
    ['og:title', title],
    ['og:description', description],
    ['og:url', url],
    image && ['og:image', image],
    imageAlt && ['og:image:alt', imageAlt],
  ].filter(Boolean);
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="robots" content="noindex, nofollow"><meta name="description" content="${esc(description)}">
<meta name="theme-color" content="${COLOR}">
${tags.map(([p, c]) => `<meta property="${p}" content="${esc(c)}">`).join('\n')}
<meta name="twitter:card" content="${large ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">${image ? `<meta name="twitter:image" content="${esc(image)}">` : ''}
</head><body><h1>${esc(title)}</h1><p>${esc(description)}</p></body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.end(html);
}

const short = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : s;
};

// covers shown in a card: a random key -> the cover, for a day (a preview is fetched once, its picture right after)
const covers = new Map();
function coverKey(kind, sourceId, coverUrl) {
  const now = Date.now();
  for (const [k, v] of covers) if (v.until < now) covers.delete(k);
  if (covers.size > 2000) covers.clear();
  const key = randomBytes(12).toString('base64url');
  covers.set(key, { kind, sourceId, coverUrl, until: now + 864e5 });
  return key;
}

// source names, for the card's description
let sourceNames = { at: 0, map: new Map() };
async function sourceName(id) {
  if (Date.now() - sourceNames.at > 10 * 60e3) {
    const map = new Map();
    try {
      for (const e of await runnerCall('/extensions')) for (const s of e.sources ?? []) map.set(String(s.id), s.name);
      sourceNames = { at: Date.now(), map };
    } catch {}
  }
  return sourceNames.map.get(String(id));
}

/** What the server knows of a series: from the source (through the runner), else from someone's synced library. */
async function seriesInfo(kind, id) {
  const i = id.indexOf('::');
  if (i < 0) return null;
  const sourceId = id.slice(0, i);
  const url = id.slice(i + 2);
  if (!/^-?\d+$/.test(sourceId) || !url) return null;
  try {
    const r =
      kind === 'anime'
        ? (await runnerCall(`/anime/${sourceId}/anime`, { anime: { url, title: '' }, details: true, episodes: false })).anime
        : (await runnerCall(`/sources/${sourceId}/manga`, { manga: { url, title: '' }, details: true, chapters: false })).manga;
    if (r?.title) return { sourceId, ...r, genres: r.genre ?? [] };
  } catch {}
  // a source that runs in the browser (or one the runner can't reach right now): a synced copy
  const table = kind === 'anime' ? 'anime' : 'manga';
  for (const name of Object.keys(readUsers()?.users ?? { local: 1 })) {
    const rec = storeFor(name).records.get(`${table}\u0000string\u0000${id}`);
    if (rec?.d?.title) return { sourceId, ...rec.d, thumbnailUrl: unwrap(rec.d.thumbnailUrl), genres: rec.d.genres ?? [] };
  }
  return null;
}

/** Covers in synced data point at this server (/ext/sources/<id>/cover?url=…): the source's own address. */
function unwrap(u) {
  const m = String(u ?? '').match(/^\/ext\/(?:sources|anime)\/-?\d+\/cover\?url=(.*)$/);
  return m ? decodeURIComponent(m[1]) : u;
}

let icon = null;
function iconPng() {
  if (icon === null) {
    const file = [resolve('dist', 'icon-512.png'), resolve('public', 'icon-512.png')].find(existsSync);
    icon = file ? readFileSync(file) : false;
  }
  return icon || null;
}

/** Answers a link fetcher's request; false when it isn't one this handles (the request then goes on as usual). */
export async function handlePreview(req, res, path) {
  const base = origin(req);
  if (path === '/__preview/icon.png') {
    const png = iconPng();
    if (!png) return false;
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(png);
    return true;
  }
  const coverMatch = path.match(/^\/__preview\/cover\/([\w-]{16})$/);
  if (coverMatch) {
    const c = covers.get(coverMatch[1]);
    if (!c) return false;
    try {
      const img = await runnerCover(c.kind, c.sourceId, c.coverUrl);
      res.writeHead(200, { 'Content-Type': img.type, 'Cache-Control': 'public, max-age=86400' });
      res.end(img.body);
    } catch {
      res.writeHead(404);
      res.end();
    }
    return true;
  }
  // the series id is encoded in the address ("6247…%3A%3A%2Fseries%2Fname"): match before decoding it
  const page = new URL(req.url, 'http://localhost').pathname.match(/^\/(manga|anime)\/([^/]+)\/?$/);
  if (page && page[2] !== 'source') {
    const kind = page[1];
    let id = '';
    try {
      id = decodeURIComponent(page[2]);
    } catch {}
    const info = id ? await seriesInfo(kind, id).catch(() => null) : null;
    if (info) {
      const from = await sourceName(info.sourceId).catch(() => undefined);
      const by = [...new Set([info.author, info.artist].filter(Boolean))].join(', ');
      const meta = [by && `by ${by}`, STATUS[info.status ?? 0], from].filter(Boolean).join(' · ');
      const genres = info.genres.slice(0, 6).join(', ');
      const summary = short(info.description, 300);
      const thumb = info.thumbnailUrl && /^https?:\/\//.test(info.thumbnailUrl) ? `${base}/__preview/cover/${coverKey(kind, info.sourceId, info.thumbnailUrl)}` : null;
      card(res, {
        title: info.title,
        description: [meta, summary || (kind === 'anime' ? 'Anime' : 'Manga'), genres && `Genres: ${genres}`].filter(Boolean).join('\n'),
        image: thumb ?? (iconPng() ? `${base}/__preview/icon.png` : null),
        imageAlt: `Cover of ${info.title}`,
        url: base + path,
      });
      return true;
    }
  }
  card(res, {
    title: SITE,
    description: 'A manga and anime library on its own server: read and watch in the browser or the app, with sync between them. Sign in to open it.',
    image: iconPng() ? `${base}/__preview/icon.png` : null,
    url: base + path,
  });
  return true;
}
