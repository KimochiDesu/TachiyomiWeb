/** Route remote urls through the local proxy (sources do not send CORS headers). */
export function proxied(url: string | undefined): string | undefined {
  if (!url) return url;
  if (/^https?:\/\//i.test(url)) return `/proxy?url=${encodeURIComponent(url)}`;
  return url;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Fetch through the proxy, with a minimum spacing between calls per host bucket. */
const lastCall = new Map<string, number>();
export async function rateLimitedFetch(url: string, minGapMs = 220, init?: RequestInit): Promise<Response> {
  const host = new URL(url).host;
  for (;;) {
    const now = Date.now();
    const next = (lastCall.get(host) ?? 0) + minGapMs;
    if (now >= next) {
      lastCall.set(host, now);
      break;
    }
    await new Promise((r) => setTimeout(r, next - now));
  }
  const res = await fetch(proxied(url)!, init);
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} from ${host}`);
  return res;
}

export async function fetchJson<T = any>(url: string, minGapMs?: number): Promise<T> {
  const res = await rateLimitedFetch(url, minGapMs);
  return res.json();
}
