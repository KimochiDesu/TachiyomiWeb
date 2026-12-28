type Stamp = { start: number; end: number; type: string; name?: string | null };

const isEnding = (s: Stamp) => [s.type, s.name ?? ''].some((x) => /^(mixed-)?(ed|ending|outro|credits?)\b/i.test(x.trim()));

/** The ending of an episode with (almost) nothing after it: where the next one can be offered. */
export function isCredits(s: Stamp, duration: number) {
  // a scene after the credits, or a preview, is worth staying for when it's long
  return isEnding(s) && duration > 0 && duration - s.end < 60;
}

/** The last minute and a half (an ending's usual length) of a full episode whose ending has no known times. */
export function inLastPart(stamps: Stamp[], now: number, duration: number) {
  return duration >= 600 && duration - now <= 90 && !stamps.some(isEnding);
}
