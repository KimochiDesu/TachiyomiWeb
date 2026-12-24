// Which anime, episode and moment a screenshot is from, asked of trace.moe (a public anime scene search) by this browser:
// it allows each address a limited number of searches, so people on one server don't use up each other's.
const API = 'https://api.trace.moe/search?anilistInfo&cutBorders';
const MAX_SIDE = 640;
export const SURE = 0.87;

export interface Scene {
  id: number;
  title: string;
  episode: string;
  /** seconds into the episode */
  at: number;
  similarity: number;
  /** the frame found, not for adult shows */
  image?: string;
}

/** A small JPEG: enough for the search, and without what a photo says about where it was taken. */
async function small(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("That isn't a picture this browser can read");
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const jpeg = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
  if (!jpeg) throw new Error("Couldn't read that picture");
  return jpeg;
}

export async function findScene(file: Blob): Promise<Scene[]> {
  const body = await small(file);
  const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body, referrerPolicy: 'no-referrer' }).catch(() => {
    throw new Error("The picture search didn't answer");
  });
  if (res.status === 402) throw new Error("You've used up the picture search's free searches for now");
  if (res.status === 429) throw new Error('The picture search is busy: try again in a moment');
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(`Picture search: ${data.error || `HTTP ${res.status}`}`);
  // the best match of each show
  const best = new Map<number, Scene>();
  for (const r of data.result ?? []) {
    const a = r.anilist;
    if (!a?.id || best.has(a.id)) continue;
    const title = a.title?.romaji ?? a.title?.english ?? a.title?.native;
    if (!title) continue;
    const image = !a.isAdult && String(r.image).startsWith('https://') ? r.image : undefined;
    best.set(a.id, { id: a.id, title, episode: r.episode == null ? '' : String(r.episode), at: Number(r.from) || 0, similarity: Number(r.similarity) || 0, image });
  }
  // under 87% it's usually another show (trace.moe says so itself): those only when nothing better came
  const all = [...best.values()];
  const sure = all.filter((x) => x.similarity >= SURE);
  return sure.length ? sure : all.slice(0, 3);
}
