import { useEffect } from 'react';
import { paletteFrom } from './lib/palette';
import { createStore } from './lib/store';
import { useSettings } from './settings';

// [primary, onPrimary, primaryContainer, secondaryContainer, onSecondaryContainer, tertiary,
//  background, onSurface, surfaceVariant, onSurfaceVariant, surfaceContainer, surfaceContainerHigh]
type Palette = [string, string, string, string, string, string, string, string, string, string, string, string];

export const COLOR_SCHEMES: Record<string, { name: string; dark: Palette; light: Palette }> = {
  default: {
    name: 'Default',
    dark: ['#B0C6FF', '#002D6E', '#00429B', '#00429B', '#D9E2FF', '#7ADC77', '#1B1B1F', '#E3E2E6', '#211F26', '#C5C6D0', '#211F26', '#292730'],
    light: ['#0058CA', '#FFFFFF', '#D9E2FF', '#D9E2FF', '#001945', '#006E1B', '#FEFBFF', '#1B1B1F', '#F3EDF7', '#44464F', '#F3EDF7', '#FCF7FF'],
  },
  greenapple: {
    name: 'Green Apple',
    dark: ['#7ADB8F', '#003917', '#017737', '#017737', '#FFFFFF', '#FFB3AC', '#0F1510', '#DFE4DB', '#3F493F', '#BECABC', '#1C211C', '#262B26'],
    light: ['#005927', '#FFFFFF', '#188140', '#97F7A9', '#000000', '#9D0012', '#F6FBF2', '#181D18', '#DAE6D7', '#3F493F', '#EAEFE6', '#E4EAE1'],
  },
  lavender: {
    name: 'Lavender',
    dark: ['#A177FF', '#3D0090', '#A177FF', '#423271', '#A177FF', '#CDBDFF', '#111129', '#E7E0EC', '#3D2F6B', '#CBC3D6', '#1D193B', '#241F41'],
    light: ['#6D41C8', '#FFFFFF', '#7B46AF', '#C9B0E6', '#7B46AF', '#EDE2FF', '#EDE2FF', '#1D1A22', '#E4D5F8', '#4A4453', '#E4D5F8', '#EADCFD'],
  },
  midnightdusk: {
    name: 'Midnight Dusk',
    dark: ['#F02475', '#FFFFFF', '#BD1C5C', '#66183C', '#F02475', '#55971C', '#16151D', '#E5E1E5', '#281624', '#D6C1C4', '#281624', '#2D1C2A'],
    light: ['#BB0054', '#FFFFFF', '#FFD9E1', '#EFBAD4', '#D1377C', '#006638', '#FFFBFF', '#1C1B1F', '#F9E6F1', '#524346', '#F9E6F1', '#FCF3F8'],
  },
  nord: {
    name: 'Nord',
    dark: ['#88C0D0', '#2E3440', '#88C0D0', '#506275', '#88C0D0', '#5E81AC', '#2E3440', '#ECEFF4', '#414C5C', '#ECEFF4', '#414C5C', '#4E5766'],
    light: ['#5E81AC', '#000000', '#5E81AC', '#91B4D7', '#2E3440', '#88C0D0', '#ECEFF4', '#2E3440', '#DAE0EA', '#2E3440', '#DAE0EA', '#E9EDF3'],
  },
  strawberry: {
    name: 'Strawberry Daiquiri',
    dark: ['#FFB2B8', '#67001D', '#D53855', '#91002A', '#FFFFFF', '#E8C08E', '#201A1A', '#F7DCDD', '#322727', '#E1BEC0', '#322727', '#3C2F2F'],
    light: ['#A10833', '#FFFFFF', '#D53855', '#D53855', '#F6EAED', '#5F441D', '#FAFAFA', '#261819', '#F6EAED', '#594042', '#F6EAED', '#FFF0F0'],
  },
  tako: {
    name: 'Tako',
    dark: ['#F3B375', '#38294E', '#F3B375', '#5C4D4B', '#F3B375', '#66577E', '#21212E', '#E3E0F2', '#2A2A3C', '#CBC4CE', '#2A2A3C', '#303044'],
    light: ['#66577E', '#F3B375', '#66577E', '#C8BED0', '#66577E', '#F3B375', '#F7F5FF', '#1B1B22', '#E8E0EB', '#49454E', '#E8E0EB', '#EEE6F1'],
  },
  tealturquoise: {
    name: 'Teal & Turquoise',
    dark: ['#40E0D0', '#000000', '#40E0D0', '#18544E', '#40E0D0', '#BF1F2F', '#202125', '#DFDEDA', '#233133', '#DFDEDA', '#233133', '#28383A'],
    light: ['#008080', '#FFFFFF', '#008080', '#CFE5E4', '#008080', '#FF7F7F', '#FAFAFA', '#050505', '#EBF3F1', '#050505', '#EBF3F1', '#F0F8F6'],
  },
  tidalwave: {
    name: 'Tidal Wave',
    dark: ['#5ED4FC', '#003544', '#004D61', '#004D61', '#B8EAFF', '#92F7BC', '#001C3B', '#D5E3FF', '#082B4B', '#BFC8CC', '#082B4B', '#093257'],
    light: ['#006780', '#FFFFFF', '#B4D4DF', '#9AE1FF', '#001F28', '#92F7BC', '#FDFBFF', '#001C3B', '#E8EFF5', '#40484C', '#E8EFF5', '#EDF4FA'],
  },
  yotsuba: {
    name: 'Yotsuba',
    dark: ['#FFB59D', '#5F1600', '#862200', '#862200', '#FFDBCF', '#D7C68D', '#211A18', '#EDE0DD', '#332723', '#D8C2BC', '#332723', '#413531'],
    light: ['#AE3200', '#FFFFFF', '#FFDBCF', '#EBCDC2', '#3B0A00', '#6B5E2F', '#FCFCFC', '#211A18', '#F6EBE7', '#53433F', '#F6EBE7', '#FAF4F2'],
  },
};

/** A scheme by its id; 'custom' is made from your own color. */
export const schemeOf = (id: string, customColor: string) => (id === 'custom' ? { name: 'Your color', ...paletteFrom(customColor) } : (COLOR_SCHEMES[id] ?? COLOR_SCHEMES.default));

/** the main color of the cover on the page (lib/coverColor.ts) */
export const coverColor = createStore<string | null>(null);
const ACCENTS = 6; // the first of a palette; the rest are backgrounds and text

const VARS = [
  'primary',
  'on-primary',
  'primary-container',
  'secondary-container',
  'on-secondary-container',
  'tertiary',
  'background',
  'on-surface',
  'surface-variant',
  'on-surface-variant',
  'surface-container',
  'surface-container-high',
];

function prefersDark() {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useApplyTheme() {
  const { themeMode, colorScheme, customColor, coverColors, amoled } = useSettings();
  const cover = coverColor.use();
  useEffect(() => {
    const apply = () => {
      const dark = themeMode === 'dark' || (themeMode === 'system' && prefersDark());
      const scheme = schemeOf(colorScheme, customColor);
      const p = [...(dark ? scheme.dark : scheme.light)];
      if (cover && coverColors) p.splice(0, ACCENTS, ...paletteFrom(cover)[dark ? 'dark' : 'light'].slice(0, ACCENTS));
      if (dark && amoled) {
        p[6] = '#000000';
        p[8] = '#0C0C0C';
        p[10] = '#0C0C0C';
        p[11] = '#151515';
      }
      const root = document.documentElement;
      VARS.forEach((v, i) => root.style.setProperty(`--${v}`, p[i]));
      root.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p[6]);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode, colorScheme, customColor, coverColors, cover, amoled]);
}
