type Stamp = { start: number; end: number; type: string; name?: string | null };

/** The ending of an episode with (almost) nothing after it: where the next one can be offered. */
export function isCredits(s: Stamp, duration: number) {
  const ending = [s.type, s.name ?? ''].some((x) => /^(mixed-)?(ed|ending|outro|credits?)\b/i.test(x.trim()));
  // a scene after the credits, or a preview, is worth staying for when it's long
  return ending && duration > 0 && duration - s.end < 60;
}
