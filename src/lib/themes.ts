import type { CustomThemePlugin } from '../../server/types';

export interface ThemePreset {
  id: string;
  label: string;
  mode: 'dark' | 'light';
  seeds: {
    background: string;
    sidebar: string;
    card: string;
    cardHover: string;
    muted: string;
    foreground: string;
    mutedForeground: string;
    primary: string;
    primaryForeground: string;
    border: string;
    cardBorder: string;
    link: string;
    codeForeground: string;
    homeGlow: string;
  };
}

export const BUILTIN_THEMES: ThemePreset[] = [
  {
    id: 'default-dark',
    label: 'Default Dark',
    mode: 'dark',
    seeds: {
      background: '#0d0f12',
      sidebar: '#111318',
      card: '#161920',
      cardHover: '#1c2029',
      muted: '#1b1f27',
      foreground: '#eceef2',
      mutedForeground: '#8f96a3',
      primary: '#7c9cff',
      primaryForeground: '#090d18',
      border: 'rgba(255, 255, 255, 0.08)',
      cardBorder: 'rgba(255, 255, 255, 0.11)',
      link: '#8ab4f8',
      codeForeground: '#d7e3ff',
      homeGlow: 'rgba(124, 156, 255, 0.15)',
    },
  },
  {
    id: 'default-light',
    label: 'Default Light',
    mode: 'light',
    seeds: {
      background: '#ffffff',
      sidebar: '#f6f7f9',
      card: '#ffffff',
      cardHover: '#f2f4f8',
      muted: '#eef0f4',
      foreground: '#14171f',
      mutedForeground: '#5f6675',
      primary: '#2563eb',
      primaryForeground: '#ffffff',
      border: 'rgba(15, 23, 42, 0.09)',
      cardBorder: 'rgba(15, 23, 42, 0.12)',
      link: '#1d4ed8',
      codeForeground: '#1e3a8a',
      homeGlow: 'rgba(37, 99, 235, 0.09)',
    },
  },
  {
    id: 'tokyo-night',
    label: 'Tokyo Night',
    mode: 'dark',
    seeds: {
      background: '#1a1b26',
      sidebar: '#16161e',
      card: '#1f2335',
      cardHover: '#292e42',
      muted: '#24283b',
      foreground: '#c0caf5',
      mutedForeground: '#7982a9',
      primary: '#7aa2f7',
      primaryForeground: '#15161e',
      border: 'rgba(122, 162, 247, 0.14)',
      cardBorder: 'rgba(122, 162, 247, 0.2)',
      link: '#7dcfff',
      codeForeground: '#bb9af7',
      homeGlow: 'rgba(122, 162, 247, 0.18)',
    },
  },
  {
    id: 'catppuccin-mocha',
    label: 'Catppuccin',
    mode: 'dark',
    seeds: {
      background: '#1e1e2e',
      sidebar: '#181825',
      card: '#242437',
      cardHover: '#313244',
      muted: '#2b2b3d',
      foreground: '#cdd6f4',
      mutedForeground: '#9399b2',
      primary: '#cba6f7',
      primaryForeground: '#11111b',
      border: 'rgba(203, 166, 247, 0.12)',
      cardBorder: 'rgba(203, 166, 247, 0.18)',
      link: '#89b4fa',
      codeForeground: '#f5c2e7',
      homeGlow: 'rgba(203, 166, 247, 0.16)',
    },
  },
  {
    id: 'dracula',
    label: 'Dracula',
    mode: 'dark',
    seeds: {
      background: '#1e1f29',
      sidebar: '#191a21',
      card: '#282a36',
      cardHover: '#343746',
      muted: '#2e303e',
      foreground: '#f8f8f2',
      mutedForeground: '#8b95b5',
      primary: '#bd93f9',
      primaryForeground: '#191a21',
      border: 'rgba(189, 147, 249, 0.14)',
      cardBorder: 'rgba(189, 147, 249, 0.2)',
      link: '#8be9fd',
      codeForeground: '#ff79c6',
      homeGlow: 'rgba(189, 147, 249, 0.18)',
    },
  },
  {
    id: 'nord',
    label: 'Nord',
    mode: 'dark',
    seeds: {
      background: '#242933',
      sidebar: '#1f242d',
      card: '#2e3440',
      cardHover: '#3b4252',
      muted: '#333a47',
      foreground: '#eceff4',
      mutedForeground: '#9aa5b9',
      primary: '#88c0d0',
      primaryForeground: '#1f242d',
      border: 'rgba(136, 192, 208, 0.14)',
      cardBorder: 'rgba(136, 192, 208, 0.2)',
      link: '#81a1c1',
      codeForeground: '#8fbcbb',
      homeGlow: 'rgba(136, 192, 208, 0.15)',
    },
  },
  {
    id: 'vesper',
    label: 'Vesper',
    mode: 'dark',
    seeds: {
      background: '#101010',
      sidebar: '#0b0b0b',
      card: '#161616',
      cardHover: '#1f1f1f',
      muted: '#1c1c1c',
      foreground: '#ededed',
      mutedForeground: '#888888',
      primary: '#ffc799',
      primaryForeground: '#101010',
      border: 'rgba(255, 255, 255, 0.08)',
      cardBorder: 'rgba(255, 199, 153, 0.18)',
      link: '#99ffe4',
      codeForeground: '#ffc799',
      homeGlow: 'rgba(255, 199, 153, 0.12)',
    },
  },
  {
    id: 'everforest',
    label: 'Everforest',
    mode: 'dark',
    seeds: {
      background: '#232a2e',
      sidebar: '#1e2326',
      card: '#2d353b',
      cardHover: '#343f44',
      muted: '#323c41',
      foreground: '#d3c6aa',
      mutedForeground: '#9da9a0',
      primary: '#a7c080',
      primaryForeground: '#1e2326',
      border: 'rgba(167, 192, 128, 0.15)',
      cardBorder: 'rgba(167, 192, 128, 0.22)',
      link: '#7fbbb3',
      codeForeground: '#dbbc7f',
      homeGlow: 'rgba(167, 192, 128, 0.14)',
    },
  },
  {
    id: 'solarized-light',
    label: 'Solarized Light',
    mode: 'light',
    seeds: {
      background: '#fdf6e3',
      sidebar: '#eee8d5',
      card: '#faf3df',
      cardHover: '#ece5d0',
      muted: '#e9e2ce',
      foreground: '#073642',
      mutedForeground: '#586e75',
      primary: '#268bd2',
      primaryForeground: '#fdf6e3',
      border: 'rgba(7, 54, 66, 0.12)',
      cardBorder: 'rgba(7, 54, 66, 0.18)',
      link: '#268bd2',
      codeForeground: '#cb4b16',
      homeGlow: 'rgba(38, 139, 210, 0.12)',
    },
  },
];

export function applyThemeToDocument(
  themeId: string,
  customThemes: CustomThemePlugin[] = [],
  strongContrast = false,
) {
  const builtin = BUILTIN_THEMES.find((t) => t.id === themeId);
  const custom = customThemes.find((t) => t.id === themeId);
  const active = builtin || BUILTIN_THEMES[0];
  const mode = custom?.mode || active.mode;

  const root = document.documentElement;
  root.classList.toggle('dark', mode === 'dark');
  root.classList.toggle('light', mode === 'light');
  root.style.colorScheme = mode;
  try {
    localStorage.setItem('agy-local-theme-mode', mode);
  } catch {}

  const seeds = custom
    ? {
        ...active.seeds,
        background: custom.seeds.background || active.seeds.background,
        sidebar: custom.seeds.sidebar || custom.seeds.background || active.seeds.sidebar,
        card: custom.seeds.card || active.seeds.card,
        foreground: custom.seeds.foreground || active.seeds.foreground,
        primary: custom.seeds.primary || active.seeds.primary,
        primaryForeground: custom.seeds.primaryForeground || active.seeds.primaryForeground,
        border: custom.seeds.border || active.seeds.border,
        cardBorder: custom.seeds.cardBorder || active.seeds.cardBorder,
        link: custom.seeds.link || active.seeds.link,
        codeForeground: custom.seeds.codeForeground || active.seeds.codeForeground,
        homeGlow: custom.seeds.homeGlow || active.seeds.homeGlow,
      }
    : active.seeds;

  root.style.setProperty('--background', seeds.background);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', seeds.background);
  root.style.setProperty('--sidebar', seeds.sidebar);
  root.style.setProperty('--card', seeds.card);
  root.style.setProperty('--card-hover', seeds.cardHover);
  root.style.setProperty('--muted', seeds.muted);
  root.style.setProperty('--foreground', seeds.foreground);
  root.style.setProperty('--muted-foreground', seeds.mutedForeground);
  root.style.setProperty('--primary', seeds.primary);
  root.style.setProperty('--primary-foreground', seeds.primaryForeground);
  root.style.setProperty('--border', strongContrast ? (mode === 'dark' ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.22)') : seeds.border);
  root.style.setProperty('--card-border', strongContrast ? (mode === 'dark' ? 'rgba(255,255,255,0.26)' : 'rgba(0,0,0,0.26)') : seeds.cardBorder);
  root.style.setProperty('--link', seeds.link);
  root.style.setProperty('--code-foreground', seeds.codeForeground);
  root.style.setProperty('--home-glow', seeds.homeGlow);

  window.dispatchEvent(new CustomEvent('themechange', { detail: { mode, themeId } }));
}
