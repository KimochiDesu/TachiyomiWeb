// **bold**, *italic*, ~~struck out~~ and ||spoilers|| in messages, as in other chats.
export type Mark = 'bold' | 'italic' | 'strike' | 'spoiler';
export type Marked = string | { mark: Mark; of: Marked[] };

const SIGN: Record<string, Mark> = { '||': 'spoiler', '**': 'bold', '~~': 'strike', '*': 'italic' };
export const signOf = (mark: Mark) => Object.keys(SIGN).find((s) => SIGN[s] === mark)!;
// the text touches its signs on the inside: "2 * 3 * 4" is a sum
const RE = /(\|\||\*\*|~~|\*)(?=\S)([\s\S]*?\S)\1/;

export function parseMarks(text: string): Marked[] {
  const m = RE.exec(text);
  if (!m) return text ? [text] : [];
  // "**a *b***": the longer sign ends at the last star
  let [all, sign, inner] = m;
  if (sign === '**' && text[m.index + all.length] === '*') {
    all += '*';
    inner += '*';
  }
  const before = text.slice(0, m.index);
  return [...(before ? [before] : []), { mark: SIGN[sign], of: parseMarks(inner) }, ...parseMarks(text.slice(m.index + all.length))];
}

/** For previews and quotes: without the signs, and without giving a spoiler away. */
export const plainText = (text: string): string => parseMarks(text).map(function flat(x): string {
  return typeof x === 'string' ? x : x.mark === 'spoiler' ? '(spoiler)' : x.of.map(flat).join('');
}).join('');
