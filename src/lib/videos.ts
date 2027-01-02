// Videos an admin puts in the server's own folder, for the source "Local". Server side: server/uploads.mjs.

export interface ServerVideos {
  files: { path: string; size: number }[];
  /** bytes left on the disk */
  free: number | null;
}

/** Cloudflare takes at most 100 MB at once, and a part that breaks off goes again */
const PART = 32 * 1024 * 1024;

async function call<T>(method: string, query: Record<string, string> = {}, body?: Blob): Promise<T> {
  const res = await fetch(`/__admin/videos?${new URLSearchParams(query)}`, { method, body });
  const data = await res.json().catch(() => ({}));
  // the server itself said no: trying again won't help
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { final: !!data.error });
  return data;
}

export const serverVideos = () => call<ServerVideos>('GET');
export const deleteServerVideo = (path: string) => call<ServerVideos>('DELETE', { path });

/** Sends the file in parts. One that was broken off earlier goes on from where it was. */
export async function uploadServerVideo(file: File, show: string, onProgress: (sent: number) => void) {
  const query = { name: file.name, show, size: String(file.size) };
  let { at } = await call<{ at: number }>('POST', { ...query, at: '0' });
  for (let tries = 0; at < file.size; ) {
    onProgress(at);
    try {
      ({ at } = await call<{ at: number }>('POST', { ...query, at: String(at) }, file.slice(at, at + PART)));
      tries = 0;
    } catch (e) {
      if ((e as { final?: boolean }).final || ++tries > 5) throw e;
      await new Promise((ok) => setTimeout(ok, tries * 2000));
      at = (await call<{ at: number }>('POST', { ...query, at: '0' }).catch(() => ({ at }))).at;
    }
  }
}
