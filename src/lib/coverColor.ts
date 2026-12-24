// The main color of a cover, for its page (Appearance → Color series pages by their cover).
import { useEffect } from 'react';
import { coverColor } from '../theme';
import { useImageSrc } from './images';
import { mainColor } from './palette';

const SIDE = 32;
const known = new Map<string, string | null>();

/** Colors the site by this cover while the page is open. */
export function useCoverColor(cover: string | undefined) {
  const src = useImageSrc(cover);
  useEffect(() => {
    if (!src || !cover) return;
    let live = true;
    const use = (c: string | null) => live && coverColor.set(c);
    if (known.has(cover)) use(known.get(cover)!);
    else {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = SIDE;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0, SIDE, SIDE);
          known.set(cover, mainColor(ctx.getImageData(0, 0, SIDE, SIDE).data));
        } catch {
          known.set(cover, null); // a picture of another site can't be looked at
        }
        use(known.get(cover)!);
      };
      img.src = src;
    }
    return () => {
      live = false;
      coverColor.set(null);
    };
  }, [src, cover]);
}
