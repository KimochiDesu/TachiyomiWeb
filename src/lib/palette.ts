// A whole theme from one color: its hue at the lightness each part of the site needs, so text stays readable
// whatever the color (lightness is OKLCH's, where the same number looks equally light in every hue).
type P12 = [string, string, string, string, string, string, string, string, string, string, string, string];

function toOklch(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { chroma: Math.hypot(A, B), hue: Math.atan2(B, A) };
}

function hexOf(L: number, chroma: number, hue: number): string {
  const A = chroma * Math.cos(hue);
  const B = chroma * Math.sin(hue);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  // more color than a screen can show at this lightness: less of it, rather than another lightness
  if (chroma > 0.002 && rgb.some((v) => v < -0.001 || v > 1.001)) return hexOf(L, chroma * 0.92, hue);
  const byte = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return `#${rgb.map((v) => byte(Math.min(1, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
}

/** The colors of a theme, in the order of theme.ts. */
export function paletteFrom(hex: string): { dark: P12; light: P12 } {
  const { chroma, hue } = toOklch(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#b0c6ff');
  const c = Math.min(chroma, 0.19);
  const c2 = Math.min(c, 0.02); // backgrounds: a hint of it
  const at = (L: number, k: number, h = hue) => hexOf(L, k, h);
  const third = hue + Math.PI / 3;
  return {
    dark: [at(0.82, c * 0.75), at(0.27, c * 0.6), at(0.42, c * 0.8), at(0.38, c * 0.5), at(0.93, c * 0.2), at(0.82, c * 0.75, third), at(0.21, c2 * 0.6), at(0.92, c2 * 0.4), at(0.25, c2), at(0.82, c2), at(0.25, c2), at(0.29, c2)],
    light: [at(0.48, c), '#ffffff', at(0.9, c * 0.35), at(0.9, c * 0.3), at(0.27, c * 0.6), at(0.48, c, third), at(0.985, c2 * 0.3), at(0.22, c2 * 0.4), at(0.95, c2 * 0.8), at(0.42, c2), at(0.95, c2 * 0.8), at(0.97, c2 * 0.6)],
  };
}

const HUES = 18;

/** The most seen vivid color as #rrggbb; null for a gray picture. `px`: RGBA bytes. */
export function mainColor(px: ArrayLike<number>): string | null {
  const bins = Array.from({ length: HUES }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    // dark and pale spots have a hue too, but nobody would name it
    if (d < 40 || max < 60) continue;
    const hue = (((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 6) % 6) / 6;
    const x = bins[Math.min(HUES - 1, Math.floor(hue * HUES))];
    const w = d / 255;
    x.w += w;
    x.r += r * w;
    x.g += g * w;
    x.b += b * w;
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
  if (best.w < px.length / 4 / 50) return null;
  return `#${[best.r, best.g, best.b].map((v) => Math.round(v / best.w).toString(16).padStart(2, '0')).join('')}`;
}
