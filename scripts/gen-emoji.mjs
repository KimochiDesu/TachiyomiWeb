// Makes the emoji list of Social's emoji picker and :shortcode: suggestions, for the website (src/data/emoji.json)
// and the Android app (its assets), from emojibase-data (MIT): https://emojibase.dev
//   node scripts/gen-emoji.mjs     after updating emojibase-data
// Each entry: [emoji, name, shortcodes (space separated), group, search words, skin tones?]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const list = require('emojibase-data/en/compact.json');
// emoji newer than 15.0 are left out: many phones and PCs can't draw them yet (they show as a box)
const MAX_VERSION = 15;
const versions = new Map(require('emojibase-data/en/data.json').map((e) => [e.hexcode, e.version]));
const github = require('emojibase-data/en/shortcodes/github.json');
const iamcal = require('emojibase-data/en/shortcodes/iamcal.json');
const groups = ['Smileys', 'People', null, 'Nature', 'Food', 'Travel', 'Activities', 'Objects', 'Symbols', 'Flags'];

const codes = (hex) => [...new Set([github[hex], iamcal[hex]].flat().filter(Boolean))];
const out = list
  // not the skin tone and hair pieces, or lone letters
  .filter((e) => e.group !== undefined && e.group !== 2 && (versions.get(e.hexcode) ?? 0) <= MAX_VERSION)
  .sort((a, b) => a.order - b.order)
  .map((e) => {
    const row = [e.unicode, e.label, codes(e.hexcode).join(' '), e.group, (e.tags ?? []).slice(0, 8).join(' ')];
    if (e.skins?.length === 5) row.push(e.skins.map((s) => s.unicode));
    return row;
  });

const json = JSON.stringify({ groups, emojis: out });
writeFileSync('src/data/emoji.json', json);
mkdirSync('apps/native/app/src/main/assets', { recursive: true });
writeFileSync('apps/native/app/src/main/assets/tw_emoji.json', json);
const { version } = JSON.parse(readFileSync('node_modules/emojibase-data/package.json', 'utf8'));
console.log(`${out.length} emojis (emojibase-data ${version}), ${Math.round(json.length / 1024)} KB`);
