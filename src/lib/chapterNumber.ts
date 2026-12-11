/**
 * The chapter number from its name, for sources that don't give one ("Chapter 53", "Ch.10 - A refill",
 * "Vol. 1, Ch. 9.5"), as the Tachiyomi apps do. -1 when there's none.
 */
export function recognizeChapterNumber(name: string, mangaTitle?: string): number {
  let s = ` ${name.toLowerCase()} `.replace(/,/g, ' ');
  if (mangaTitle) s = s.split(mangaTitle.toLowerCase()).join(' ');
  // "ch. 12", "chapter 12.5", "episode 3", "ep 3"
  const tagged = s.match(/(?:\bch(?:apter|ap)?|\bep(?:isode)?|\bepi)\.?\s*(\d+(?:\.\d+)?)/);
  if (tagged) return parseFloat(tagged[1]);
  // otherwise the first number that isn't a volume or season
  s = s.replace(/\b(?:vol(?:ume)?|v|season|s)\.?\s*\d+(?:\.\d+)?/g, ' ');
  const any = s.match(/(\d+(?:\.\d+)?)/);
  return any ? parseFloat(any[1]) : -1;
}

/** A chapter's number: the source's, or else the one in its name. */
export function chapterNum(c: { chapterNumber: number; name: string }, mangaTitle?: string): number {
  return c.chapterNumber >= 0 ? c.chapterNumber : recognizeChapterNumber(c.name, mangaTitle);
}
