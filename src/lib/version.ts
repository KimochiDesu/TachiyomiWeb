// The site's own version (from package.json at build time) and the server's check for a newer release on GitHub
// (server/version.mjs): browsers never call GitHub themselves.
import { useEffect, useState } from 'react';

declare const __APP_VERSION__: string;
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

export type VersionInfo = {
  version: string;
  latest: string | null;
  url: string | null;
  newer: boolean;
  checkedAt: number | null;
  error: string | null;
  admin: boolean;
};

let cached: Promise<VersionInfo | null> | null = null;

/** The server's version info; null when the server doesn't have it (an older one, or offline). */
export function getVersionInfo(fresh = false): Promise<VersionInfo | null> {
  if (fresh || !cached) {
    cached = fetch('/__version', { cache: 'no-store' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<VersionInfo>) : null))
      .catch(() => null);
  }
  return cached;
}

/** Asks the server to check GitHub now (admins only). */
export async function checkForUpdate(): Promise<VersionInfo> {
  const r = await fetch('/__version/check', { method: 'POST' });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Check failed (${r.status})`);
  cached = Promise.resolve(body as VersionInfo);
  return body as VersionInfo;
}

export function useVersionInfo(): [VersionInfo | null, (v: VersionInfo) => void] {
  const [info, setInfo] = useState<VersionInfo | null>(null);
  useEffect(() => {
    let live = true;
    void getVersionInfo().then((v) => live && setInfo(v));
    return () => {
      live = false;
    };
  }, []);
  return [info, setInfo];
}
