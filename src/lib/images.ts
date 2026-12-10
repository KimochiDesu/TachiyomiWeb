import { useEffect, useState } from 'react';
import { db, type Manga } from '../db';
import { proxied } from './net';

/** Resolve an image reference (http url, `idb-page:` or `idb-cover:`) to something an <img> can show. */
export function useImageSrc(ref: string | undefined): string | undefined {
  const isStored = !!ref && (ref.startsWith('idb-page:') || ref.startsWith('idb-cover:'));
  const [src, setSrc] = useState<string | undefined>(isStored ? undefined : proxied(ref));
  useEffect(() => {
    if (!ref) return setSrc(undefined);
    if (!isStored) return setSrc(proxied(ref));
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
