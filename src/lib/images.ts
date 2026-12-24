import { useEffect, useState } from 'react';
import { db, type Manga } from '../db';
import { getSettings } from '../settings';
import { proxied } from './net';

/** Pages in fewer bytes, when data saver is on (the extension runner makes them). */
export function lighter(url: string | undefined) {
  if (!url || !/^\/ext\/sources\/-?\d+\/image\?/.test(url)) return url;
  const { dataSaver } = getSettings();
  // Safari and Firefox don't say what the connection is: there only "always" does something
  const net = (navigator as { connection?: { type?: string; saveData?: boolean } }).connection;
  return dataSaver === 'always' || (dataSaver === 'mobile' && (net?.type === 'cellular' || net?.saveData)) ? `${url}&small=1` : url;
}
const web = (ref: string | undefined) => lighter(proxied(ref));

/** Resolve an image reference (http url, `idb-page:` or `idb-cover:`) to something an <img> can show. */
export function useImageSrc(ref: string | undefined): string | undefined {
  const isStored = !!ref && (ref.startsWith('idb-page:') || ref.startsWith('idb-cover:'));
  const [src, setSrc] = useState<string | undefined>(isStored ? undefined : web(ref));
  useEffect(() => {
    if (!ref) return setSrc(undefined);
    if (!isStored) return setSrc(web(ref));
    let url: string | undefined;
    let alive = true;
    const load = ref.startsWith('idb-page:')
      ? db.pages.get(ref.slice(9)).then((p) => p?.blob)
      : db.covers.get(ref.slice(10)).then((c) => c?.blob);
    load.then((blob) => {
      if (!alive || !blob) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [ref, isStored]);
  return src;
}

export function coverRef(m: Pick<Manga, 'id' | 'thumbnailUrl' | 'custom'>): string | undefined {
  if (m.custom?.cover) return `idb-cover:custom:${m.id}`;
  return m.thumbnailUrl;
}
