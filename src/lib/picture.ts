// The player's picture: brighter, more contrast or color, and black bars cut off. Kept for every show in this browser.
export interface Picture {
  /** 50 to 200, 100 as the video has it */
  brightness: number;
  contrast: number;
  color: number;
  /** the picture fills the player; what sticks out is cut off */
  fill: boolean;
}
export const PLAIN_PICTURE: Picture = { brightness: 100, contrast: 100, color: 100, fill: false };

export function savedPicture(): Picture {
  try {
    const p = JSON.parse(localStorage.getItem('playerPicture') ?? 'null');
    const n = (v: unknown) => (typeof v === 'number' && v >= 50 && v <= 200 ? v : 100);
    return { brightness: n(p?.brightness), contrast: n(p?.contrast), color: n(p?.color), fill: p?.fill === true };
  } catch {
    return PLAIN_PICTURE;
  }
}

/** For the player's box: the video takes --picture, and swiping it darker (touchControls.ts) adds to that. */
export const pictureStyle = (p: Picture) =>
  ({
    ...((p.brightness !== 100 || p.contrast !== 100 || p.color !== 100) && { '--picture': `brightness(${p.brightness}%) contrast(${p.contrast}%) saturate(${p.color}%)` }),
    ...(p.fill && { '--picture-fit': 'cover' }),
  }) as React.CSSProperties;
export const isPlain = (p: Picture) => !p.fill && !('--picture' in pictureStyle(p));
