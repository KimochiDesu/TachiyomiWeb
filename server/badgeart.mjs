// The badges' own drawings: a six-sided medal in the metal of its level (bronze, silver, gold, gem), a picture on it
// and a stud for each level reached. Shapes are paths on a 64 x 64 field, painted in order; the website and the app
// both draw what's sent, so a new badge needs no new app.
const RIM = 'M28.5 3Q32 1 35.5 3L55.5 14.5Q59 16.5 59 20.5V43.5Q59 47.5 55.5 49.5L35.5 61Q32 63 28.5 61L8.5 49.5Q5 47.5 5 43.5V20.5Q5 16.5 8.5 14.5Z';
const FACE = 'M29.5 7.5Q32 6.1 34.5 7.5L52.5 17.8Q55 19.3 55 22.2V41.8Q55 44.7 52.5 46.2L34.5 56.5Q32 57.9 29.5 56.5L11.5 46.2Q9 44.7 9 41.8V22.2Q9 19.3 11.5 17.8Z';
const HALF = 'M32 6.8Q33.3 6.8 34.5 7.5L52.5 17.8Q55 19.3 55 22.2V41.8Q55 44.7 52.5 46.2L34.5 56.5Q33.3 57.2 32 57.2Z';
const GLINT = 'M8.5 14.5L28.5 3Q32 1 35.5 3L38 4.4L7 22.5V20.5Q7 16 8.5 14.5Z';

/** rim and studs, by level (none first) */
const METALS = [
  ['#8b8f99', '#8b8f99'],
  ['#b8743c', '#f0b27a'],
  ['#98a4b5', '#eef3fa'],
  ['#d99a16', '#ffe28a'],
  ['#7a4be0', '#7ff0e6'],
];

// c: l light, a the badge's own color, s a shadow
const ART = {
  chapters: {
    face: '#1f3a6e',
    accent: '#ff7a59',
    // an open book with a ribbon
    shapes: [
      ['a', 'M14 21H50V43.5H14Z'],
      ['l', 'M32 21.5C28 17.5 21.5 16.8 16.5 18.2V39.2C21.5 37.8 28 38.3 32 42Z'],
      ['l', 'M32 21.5C36 17.5 42.5 16.8 47.5 18.2V39.2C42.5 37.8 36 38.3 32 42Z'],
      ['s', 'M32 21.5C33.2 20.3 34.6 19.4 36 18.8V39.2C34.4 39.9 33 40.9 32 42Z'],
      ['s', 'M19.5 23.2C23 22.6 26.5 23.2 29 24.8V26.6C26.5 25 23 24.4 19.5 25ZM19.5 28.2C23 27.6 26.5 28.2 29 29.8V31.6C26.5 30 23 29.4 19.5 30Z'],
      ['a', 'M39.5 17.6Q42 17.2 44.5 17.5V30.5L42 27.7L39.5 30.5Z'],
    ],
  },
  episodes: {
    face: '#4a1d5e',
    accent: '#ff5d8f',
    // an eye that looks out through a play button
    shapes: [
      ['l', 'M11.5 30.5Q32 9 52.5 30.5Q32 52 11.5 30.5Z'],
      ['a', 'M32 20A10.5 10.5 0 0 1 32 41A10.5 10.5 0 0 1 32 20Z'],
      ['l', 'M28.5 24.8Q28.5 23.8 29.4 24.3L38 29.7Q39 30.5 38 31.3L29.4 36.7Q28.5 37.2 28.5 36.2Z'],
    ],
  },
  streak: {
    face: '#5c1a1a',
    accent: '#ff8a1f',
    shapes: [
      ['a', 'M34 11C35.5 19 45.5 22.5 45.5 33A13.5 13 0 0 1 18.5 33C18.5 27.5 21.5 24 24.5 20.8C25 24 26.3 25.8 28 26C31.5 22 32.5 17 34 11Z'],
      ['l', 'M33 27C34.5 31.5 39 33 39 38A7 7.2 0 0 1 25 38C25 34 31 32.5 33 27Z'],
      ['a', 'M32 36.5C32.8 38.5 34.8 39.3 34.8 41.5A2.8 3 0 0 1 29.2 41.5C29.2 39.8 31.4 39 32 36.5Z'],
    ],
  },
  finished: {
    face: '#12463f',
    accent: '#ffc53d',
    // a flag on the top of a mountain
    shapes: [
      ['l', 'M11.5 43.5L27.5 23.5L35 33L39.5 28L52.5 43.5Z'],
      ['s', 'M27.5 23.5L35 33L39.5 28L52.5 43.5H33L29 33.5Z'],
      ['l', 'M26.3 11.5Q27.5 10.5 28.7 11.5V25H26.3Z'],
      ['a', 'M28.7 12.2Q34 9.8 38 12.4T46 12.8V20.4Q42 22.4 38 20T28.7 20.4Z'],
    ],
  },
  library: {
    face: '#3b2a1a',
    accent: '#45c4b0',
    // books on a shelf, the last one leaning
    shapes: [
      ['a', 'M15.5 19Q15.5 18 16.5 18H22V40H15.5Z'],
      ['s', 'M15.5 22H22V24.5H15.5ZM15.5 34H22V36.5H15.5Z'],
      ['l', 'M23.5 23H30V40H23.5Z'],
      ['a', 'M23.5 27H30V30H23.5Z'],
      ['l', 'M31.5 15H38.5V40H31.5Z'],
      ['s', 'M34 18.5H36V29H34Z'],
      ['a', 'M40 21.4L46 19.8L51.2 38.6L45.2 40.2Z'],
      ['s', 'M41 25.2L47 23.6L47.7 26L41.7 27.6Z'],
      ['l', 'M12.5 41H51.5Q52.5 41 52.5 42V44.5H11.5V42Q11.5 41 12.5 41Z'],
    ],
  },
  covers: {
    face: '#20305c',
    accent: '#a78bfa',
    // a cover under a magnifying glass: clear inside it, blocks outside
    shapes: [
      ['l', 'M17 14Q17 12.5 18.5 12.5H39.5Q41 12.5 41 14V42.5Q41 44 39.5 44H18.5Q17 44 17 42.5Z'],
      ['a', 'M20 15.5H26V21.5H20ZM32 15.5H38V21.5H32ZM26 21.5H32V27.5H26ZM20 27.5H26V33.5H20ZM26 33.5H32V41H26Z'],
      ['s', 'M26 15.5H32V21.5H26ZM20 21.5H26V27.5H20ZM20 33.5H26V41H20Z'],
      ['s', 'M46.2 38L51.8 43.6L48.6 46.8L43 41.2Z'],
      ['a', 'M45.4 37.2L51.6 43.4Q52.6 44.8 51.4 46T48.8 46.2L42.6 40Z'],
      ['l', 'M38 21.5A10 10 0 0 1 38 41.5A10 10 0 0 1 38 21.5Z'],
      ['face', 'M38 24A7.5 7.5 0 0 1 38 39A7.5 7.5 0 0 1 38 24Z'],
      ['l', 'M38 25.6L39.7 29.4L43.8 29.8L40.7 32.5L41.6 36.6L38 34.4L34.4 36.6L35.3 32.5L32.2 29.8L36.3 29.4Z'],
    ],
  },
};

const stud = (x) => `M${x} 48L${x + 2.6} 50.6L${x} 53.2L${x - 2.6} 50.6Z`;
const gray = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const v = Math.round(0.3 * r + 0.55 * g + 0.15 * b).toString(16).padStart(2, '0');
  return `#${v}${v}${v}`;
};

/** [[path, color, opacity]]: a badge at a level; gray while it isn't earned. */
export function badgeArt(id, level) {
  const { face, accent, shapes } = ART[id];
  const [rim, bright] = METALS[level];
  const paint = { l: ['#fff8ec', 1], a: [accent, 1], s: ['#000000', 0.22], face: [face, 1] };
  const all = [
    [RIM, rim, 1],
    [GLINT, bright, level ? 0.75 : 0],
    [FACE, face, 1],
    [HALF, '#000000', 0.16],
    ...shapes.map(([c, d]) => [d, ...paint[c]]),
    // side by side in the middle
    ...Array.from({ length: level }, (_, i) => [stud(32 + (i - (level - 1) / 2) * 6.2), bright, 1]),
  ].filter(([, , o]) => o);
  return level ? all : all.map(([d, c, o]) => [d, gray(c), o * 0.6]);
}
