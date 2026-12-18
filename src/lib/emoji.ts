// Social's emojis: the standard ones (src/data/emoji.json, made by scripts/gen-emoji.mjs from emojibase) and the
// server's own (:name:, added by admins). Loaded the first time the picker or a :shortcode: is needed.
import { useEffect, useState } from 'react';
import { socialStore, type CustomEmoji } from './social';

/** [emoji, name, shortcodes (space separated), group, search words, skin tones?] */
type Row = [string, string, string, number, string, string[]?];

export interface Emoji {
  emoji: string;
  name: string;
  codes: string[];
  group: number;
  words: string;
  skins?: string[];
}

export interface EmojiData {
  groups: (string | null)[];
  list: Emoji[];
  /** shortcode -> emoji */
  byCode: Map<string, Emoji>;
}

let data: EmojiData | null = null;
let loading: Promise<EmojiData> | null = null;

export function loadEmoji(): Promise<EmojiData> {
  if (data) return Promise.resolve(data);
  loading ??= import('../data/emoji.json').then((m) => {
    const raw = (m.default ?? m) as unknown as { groups: (string | null)[]; emojis: Row[] };
    const list = raw.emojis.map(([emoji, name, codes, group, words, skins]) => ({ emoji, name, codes: codes ? codes.split(' ') : [], group, words, skins }));
    const byCode = new Map<string, Emoji>();
    for (const e of list) for (const c of e.codes) if (!byCode.has(c)) byCode.set(c, e);
    data = { groups: raw.groups, list, byCode };
    return data;
  });
  return loading;
}

export function useEmojiData() {
  const [d, setD] = useState(data);
  useEffect(() => {
    if (!d) loadEmoji().then(setD);
  }, [d]);
  return d;
}

// ---- skin tone and recently used, kept in this browser ----

const SKIN_KEY = 'tw-emoji-skin';
const RECENT_KEY = 'tw-emoji-recent';

/** 0: none (yellow), 1–5: light to dark */
export function getSkin() {
  return Number(localStorage.getItem(SKIN_KEY) ?? 0) || 0;
}
export function setSkin(n: number) {
  localStorage.setItem(SKIN_KEY, String(n));
}
export const withSkin = (e: Emoji, skin = getSkin()) => (skin && e.skins ? e.skins[skin - 1] : e.emoji);

export function recentEmoji(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
  } catch {
    return [];
  }
}
export function rememberEmoji(e: string) {
  const list = [e, ...recentEmoji().filter((x) => x !== e)].slice(0, 32);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

// ---- search, and :shortcodes: in text ----

/** Emojis (the server's first) whose shortcode, name or words start with what's typed. */
export function searchEmoji(d: EmojiData, q: string, custom: CustomEmoji[], max = 80): { emoji: string; label: string; custom?: CustomEmoji }[] {
  q = q.toLowerCase().replace(/^:|:$/g, '').trim();
  if (!q) return [];
  const out: { emoji: string; label: string; custom?: CustomEmoji; rank: number }[] = [];
  for (const c of custom) {
    if (c.name.startsWith(q)) out.push({ emoji: `:${c.name}:`, label: `:${c.name}:`, custom: c, rank: c.name === q ? 0 : 1 });
    else if (c.name.includes(q)) out.push({ emoji: `:${c.name}:`, label: `:${c.name}:`, custom: c, rank: 3 });
  }
  const skin = getSkin();
  for (const e of d.list) {
    let rank = -1;
    if (e.codes.includes(q)) rank = 0;
    else if (e.codes.some((c) => c.startsWith(q))) rank = 1;
    else if (e.name.split(' ').some((w) => w.startsWith(q))) rank = 2;
    else if (e.words.split(' ').some((w) => w.startsWith(q)) || e.name.includes(q)) rank = 3;
    if (rank >= 0) out.push({ emoji: withSkin(e, skin), label: `:${e.codes[0] ?? e.name.replace(/\W+/g, '_')}:`, rank });
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, max);
}

/** Standard :shortcodes: written in a message become their emoji when it's sent (the server's own stay :name:). */
export function replaceShortcodes(text: string, d: EmojiData | null) {
  if (!d) return text;
  const skin = getSkin();
  const custom = new Set(socialStore.get().emojis.map((e) => e.name));
  return text.replace(/:([a-z0-9_+-]{2,40}):/g, (all, code: string) => {
    // the server's own come first
    if (custom.has(code)) return all;
    const e = d.byCode.get(code);
    return e ? withSkin(e, skin) : all;
  });
}

/** Messages that are only emojis (up to 27, as on Discord) are shown bigger. */
export function onlyEmoji(text: string) {
  const t = text.replace(/:[a-z0-9_]{2,32}:/g, (x) => (socialStore.get().emojis.some((e) => `:${e.name}:` === x) ? '' : x)).replace(/\s+/g, '');
  if (!t && !/:[a-z0-9_]{2,32}:/.test(text)) return false;
  if (!t) return true;
  const seg = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)];
  return seg.length <= 27 && seg.every((s) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(s.segment));
}
