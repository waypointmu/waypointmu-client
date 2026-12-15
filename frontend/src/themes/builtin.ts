import type { Theme } from './schema';

export const dark: Theme = {
  id: 'dark',
  name: 'Dark',
  kind: 'dark',
  fg: '#d4d7dd',
  bg: '#14161a',
  cursor: '#f0c674',
  selection: '#2f4a6d',
  link: '#6cb6ff',
  // Matches a classic macOS terminal palette so game colours look the same as in tinyfugue.
  // Slots 1,2,3,6,8,10,12,13,14,15 were measured from a real terminal screenshot and converted from
  // its Display P3 profile to sRGB (CSS colours are sRGB); slots 0,4,5,7,9,11 are estimated to fit
  // the same family (tune them via Settings > theme import if needed).
  ansi: [
    '#000000', // 0 black (estimated)
    '#e8391c', // 1 red
    '#00ca00', // 2 green
    '#b8b700', // 3 yellow
    '#3a21d6', // 4 blue (estimated)
    '#cc33cc', // 5 magenta (estimated)
    '#00c8d4', // 6 cyan
    '#cccccc', // 7 white (estimated)
    '#909090', // 8 bright black
    '#ff5638', // 9 bright red (estimated)
    '#00f100', // 10 bright green
    '#f2f200', // 11 bright yellow (estimated)
    '#7e43ff', // 12 bright blue
    '#ff33ff', // 13 bright magenta
    '#00f8f6', // 14 bright cyan
    '#ededed', // 15 bright white
  ],

  chrome: {
    panel: '#1b1e23',
    panelAlt: '#22262c',
    border: '#2d3239',
    text: '#d4d7dd',
    textDim: '#8a919c',
    accent: '#4c8dff',
    accentText: '#ffffff',
    danger: '#e5484d',
    warn: '#e5a13b',
    ok: '#46a758',
  },
};

export const light: Theme = {
  id: 'light',
  name: 'Light',
  kind: 'light',
  fg: '#24292f',
  bg: '#fbfbfa',
  cursor: '#0550ae',
  selection: '#b6d4fe',
  link: '#0550ae',
  ansi: [
    '#24292f',
    '#c4262e',
    '#1a7f37',
    '#8a5a00',
    '#0550ae',
    '#8250df',
    '#0a7c8c',
    '#6e7781',
    '#57606a',
    '#e5484d',
    '#2da44e',
    '#b08800',
    '#2b6fdc',
    '#a475f9',
    '#1b9aa8',
    '#8c959f',
  ],
  chrome: {
    panel: '#f0efec',
    panelAlt: '#e7e6e2',
    border: '#d4d2cc',
    text: '#24292f',
    textDim: '#6a717a',
    accent: '#0969da',
    accentText: '#ffffff',
    danger: '#cf222e',
    warn: '#9a6700',
    ok: '#1a7f37',
  },
};

export const highContrast: Theme = {
  id: 'high-contrast',
  name: 'High contrast',
  kind: 'dark',
  fg: '#ffffff',
  bg: '#000000',
  cursor: '#ffff00',
  selection: '#0044cc',
  link: '#5cc8ff',
  ansi: [
    '#000000',
    '#ff5555',
    '#55ff55',
    '#ffff55',
    '#6e9bff',
    '#ff77ff',
    '#55ffff',
    '#e6e6e6',
    '#9a9a9a',
    '#ff8080',
    '#80ff80',
    '#ffff80',
    '#9dbbff',
    '#ff99ff',
    '#80ffff',
    '#ffffff',
  ],
  chrome: {
    panel: '#000000',
    panelAlt: '#101010',
    border: '#ffffff',
    text: '#ffffff',
    textDim: '#cfcfcf',
    accent: '#ffff00',
    accentText: '#000000',
    danger: '#ff5555',
    warn: '#ffff55',
    ok: '#55ff55',
  },
};

/**
 * WaypointMU, the default: the brand's navy and its starfield behind the whole window, the chrome as
 * glass over it (components/brand/theme-waypointmu.css). The game colours are the dark theme's; the text
 * sits on a dimmed scrim, so it reads as on the dark theme.
 */
export const waypointmu: Theme = {
  id: 'waypointmu',
  name: 'WaypointMU (default)',
  kind: 'dark',
  fg: '#d8e2ef',
  bg: '#0b1020',
  cursor: '#ffb547',
  selection: '#1f4466',
  link: '#5fd4ff',
  // the dark theme's palette, unchanged: it matches a classic terminal, so game colours look as in TinyFugue
  ansi: [...dark.ansi],
  chrome: {
    panel: '#0f1630',
    panelAlt: '#152043',
    border: '#2a3a66',
    text: '#e3ecf8',
    textDim: '#93a6c2',
    accent: '#2ee6d6',
    accentText: '#04141a',
    danger: '#ff6b6b',
    warn: '#ffb547',
    ok: '#3ddc97',
  },
};

/** Warm charcoal stone with an ember accent: for dungeon crawls and fantasy games. */
export const dungeon: Theme = {
  id: 'dungeon',
  name: 'Dungeon',
  kind: 'dark',
  fg: '#e6d9c8',
  bg: '#171210',
  cursor: '#ff8a3d',
  selection: '#4f2e1a',
  link: '#f0a868',
  ansi: [
    '#2b221d',
    '#e2513f',
    '#8fb35a',
    '#d9a441',
    '#6f8fc7',
    '#c0709f',
    '#5fa89b',
    '#cfc0ad',
    '#8d7a69',
    '#ff7a62',
    '#b3d477',
    '#f4c866',
    '#93b0e6',
    '#e292bf',
    '#83cdbf',
    '#f7ecdc',
  ],
  chrome: {
    panel: '#221b17',
    panelAlt: '#2e241e',
    border: '#4d3b2e',
    text: '#ecdfce',
    textDim: '#b7a18b',
    accent: '#f07b32',
    accentText: '#160a03',
    danger: '#ff6355',
    warn: '#e8b04b',
    ok: '#96bd5e',
  },
};

/** Near-black indigo with violet and cyan: for space and cyberpunk games. */
export const sciFi: Theme = {
  id: 'sci-fi',
  name: 'Sci-fi',
  kind: 'dark',
  fg: '#dcdcf5',
  bg: '#0a0a16',
  cursor: '#22d3ee',
  selection: '#312b70',
  link: '#5ee7ff',
  ansi: [
    '#1d1c38',
    '#ff5c7a',
    '#34e0a1',
    '#f5c451',
    '#6d83ff',
    '#d16bff',
    '#22d3ee',
    '#c9c7e8',
    '#7d7aa8',
    '#ff8aa0',
    '#7df0c4',
    '#ffdf8a',
    '#9db0ff',
    '#e6a1ff',
    '#8af0ff',
    '#f4f3ff',
  ],
  chrome: {
    panel: '#111126',
    panelAlt: '#1a1a38',
    border: '#38327a',
    text: '#e4e2fb',
    textDim: '#a5a1d1',
    accent: '#a78bfa',
    accentText: '#0d0722',
    danger: '#ff5c8a',
    warn: '#f5c451',
    ok: '#34e0a1',
  },
};

/** Warm paper, ink text and a teal accent: a light theme for reading and roleplay. */
export const parchment: Theme = {
  id: 'parchment',
  name: 'Parchment',
  kind: 'light',
  fg: '#2b2419',
  bg: '#f6eedb',
  cursor: '#0b6e69',
  selection: '#c9dfd2',
  link: '#0a625e',
  ansi: [
    '#2b2419',
    '#a3231f',
    '#3d6312',
    '#7d4e00',
    '#1f4e8c',
    '#8b2f7a',
    '#0b6661',
    '#655a47',
    '#5e5341',
    '#b93a22',
    '#4b7318',
    '#8c5a06',
    '#2c5fa3',
    '#9d3f8c',
    '#0d716c',
    '#4a4031',
  ],
  chrome: {
    panel: '#ece1c6',
    panelAlt: '#e2d4b1',
    border: '#bda77b',
    text: '#2b2419',
    textDim: '#574a32',
    accent: '#0b6661',
    accentText: '#fffaf0',
    danger: '#9e1f1b',
    warn: '#754900',
    ok: '#365a0e',
  },
};

export const BUILTIN_THEMES: readonly Theme[] = [waypointmu, dark, light, highContrast, dungeon, sciFi, parchment];
