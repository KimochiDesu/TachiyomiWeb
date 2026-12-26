// What MyAnimeList's pages say about an anime that AniList doesn't: its opening and ending songs, and which episodes
// are filler or a recap. Songs can be played for 30 seconds with Apple's own samples (iTunes search). Asked for by
// server/anilist.mjs, which keeps the answers.
import { fold } from './covergame.mjs';

const SITE = process.env.MAL_SITE ?? 'https://myanimelist.net';
const ITUNES = process.env.ITUNES_API ?? 'https://itunes.apple.com';
const PAGES = 20; // of 100 episodes

async function page(path) {
  const r = await fetch(SITE + path, { headers: { 'User-Agent': 'Mozilla/5.0 (TachiyomiWeb)', Accept: 'text/html' }, signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return '';
  if (!r.ok) throw new Error(`MyAnimeList answered ${r.status}`);
  return r.text();
}
const text = (s) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .trim();

/** The songs on an anime's page: [{ kind: 'opening' | 'ending', name, artist, episodes }] */
export function songsIn(html) {
  const out = [];
  // the two lists follow each other on the page; the endings start at their own box
  const split = html.search(/theme-songs js-theme-songs ending/);
  for (const m of html.matchAll(/<td width="84%">([\s\S]*?)<input/g)) {
    const row = m[1];
    const artist = text(row.match(/theme-song-artist">([\s\S]*?)<\/span>/)?.[1] ?? '').replace(/^by\s+/, '');
    const episodes = text(row.match(/theme-song-episode">([\s\S]*?)<\/span>/)?.[1] ?? '').replace(/^\(|\)$/g, '');
    const name = text(row.replace(/<span[\s\S]*?<\/span>/g, '')).replace(/^"|"$/g, '');
    if (name) out.push({ kind: split >= 0 && m.index > split ? 'ending' : 'opening', name, artist, episodes });
  }
  return out;
}

/** The marked episodes on a page of an anime's episode list, and how many it lists: { filler: [n], recap: [n], rows } */
export function marksIn(html) {
  const rows = html.split('<tr class="episode-list-data">').slice(1);
  const numbered = (word) => rows.filter((r) => new RegExp(`icon-episode-type-bg">\\s*${word}`, 'i').test(r)).map((r) => Number(r.match(/data-raw="(\d+)"/)?.[1])).filter(Boolean);
  return { filler: numbered('filler'), recap: numbered('recap'), rows: rows.length };
}

const plainName = (s) => fold(s.replace(/\([^)]*\)/g, ''));
/** A 30 second sample of the song itself: covers and karaoke versions of it have another artist. */
async function sample(song) {
  try {
    const name = song.name.replace(/\([^)]*\)/g, '').trim();
    const artist = song.artist.replace(/\([^)]*\)/g, '').replace(/\s*(?:feat\.|ft\.).*$/i, '').trim();
    if (!name || !artist) return null;
    const r = await fetch(`${ITUNES}/search?${new URLSearchParams({ term: `${name} ${artist}`, entity: 'song', limit: '10' })}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const hit = ((await r.json()).results ?? []).find((x) => plainName(x.artistName ?? '') === plainName(artist) && plainName(x.trackName ?? '').startsWith(plainName(name)));
    return hit && /^https:\/\//.test(hit.previewUrl ?? '') ? hit.previewUrl : null;
  } catch {
    return null;
  }
}

export async function songsOf(idMal) {
  const songs = songsIn(await page(`/anime/${idMal}`)).slice(0, 40);
  // iTunes allows about 20 searches a minute
  for (const [i, s] of songs.entries()) s.sample = i < 12 ? await sample(s) : null;
  return songs;
}

export async function marksOf(idMal) {
  const all = { filler: [], recap: [] };
  for (let p = 0; p < PAGES; p++) {
    const { filler, recap, rows } = marksIn(await page(`/anime/${idMal}/_/episode?offset=${p * 100}`));
    all.filler.push(...filler);
    all.recap.push(...recap);
    if (rows < 100) break;
  }
  return all;
}
