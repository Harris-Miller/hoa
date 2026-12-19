// Palette inputs below use six-digit sRGB hex. Keep these conversions independent of the UI library.
const rgb = (hex: string): readonly number[] =>
  [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
const alpha = (hex: string, opacity: number): string => `rgba(${rgb(hex).join(', ')}, ${opacity})`;
const darken = (hex: string, amount: number): string =>
  `rgb(${rgb(hex)
    .map(channel => Math.floor(channel * (1 - amount)))
    .join(', ')})`;

export type ThemeColors = {
  readonly mode: 'dark' | 'light';
  readonly shadcn: ShadcnColors;
  /** Command chip (`/` and `$`) fill and text. */
  readonly commandChipBackground: string;
  readonly commandChipForeground: string;
  /** Composer field fill. */
  readonly composerBackground: string;
  /** User message bubble fill. */
  readonly userMessageBackground: string;
};

export type ShadcnColors = {
  readonly background: string;
  readonly foreground: string;
  readonly card: string;
  readonly cardForeground: string;
  readonly popover: string;
  readonly popoverForeground: string;
  readonly primary: string;
  readonly primaryForeground: string;
  readonly destructive: string;
  readonly destructiveForeground: string;
  readonly info: string;
  readonly infoForeground: string;
  readonly success: string;
  readonly successForeground: string;
  readonly warning: string;
  readonly warningForeground: string;
  readonly border: string;
  readonly secondary: string;
  readonly secondaryForeground: string;
  readonly muted: string;
  readonly mutedForeground: string;
  readonly accent: string;
  readonly accentForeground: string;
  readonly input: string;
  readonly ring: string;
};

type CatppuccinFlavor = {
  readonly base: string;
  readonly blue: string;
  readonly crust: string;
  readonly dark: boolean;
  readonly green: string;
  readonly lavender: string;
  readonly mantle: string;
  readonly mauve: string;
  readonly overlay0: string;
  readonly overlay1: string;
  readonly peach: string;
  readonly pink: string;
  readonly red: string;
  readonly sapphire: string;
  readonly sky: string;
  readonly subtext0: string;
  readonly surface0: string;
  readonly surface1: string;
  readonly text: string;
  readonly yellow: string;
};

const DEFAULT_DARK_SECONDARY_MAIN = '#d48fff';

export const DEFAULT_DARK_COLORS: ThemeColors = {
  commandChipBackground: alpha(DEFAULT_DARK_SECONDARY_MAIN, 0.08),
  commandChipForeground: DEFAULT_DARK_SECONDARY_MAIN,
  composerBackground: '#1d2027',
  mode: 'dark',
  shadcn: {
    background: '#13171b',
    foreground: '#f3f7ff',
    card: '#1d2027',
    cardForeground: '#f3f7ff',
    popover: '#1d2027',
    popoverForeground: '#f3f7ff',
    primary: '#60a7ff',
    primaryForeground: '#13171b',
    destructive: '#d7354a',
    destructiveForeground: '#ff6b6b',
    info: '#4c97ff',
    infoForeground: '#71beff',
    success: '#008765',
    successForeground: '#43bf9f',
    warning: '#e15428',
    warningForeground: '#ff8a66',
    // Soft hairline (Cursor-like); panel seams come from Allotment, not doubled pane borders
    border: 'rgba(255, 255, 255, 0.09)',
    secondary: DEFAULT_DARK_SECONDARY_MAIN,
    secondaryForeground: '#ffffff',
    muted: 'color-mix(in srgb, #f3f7ff 5%, transparent)',
    mutedForeground: 'rgba(214, 223, 242, 0.70)',
    accent: 'color-mix(in srgb, #f3f7ff 5%, transparent)',
    accentForeground: '#f3f7ff',
    input: 'rgba(255, 255, 255, 0.09)',
    ring: '#60a7ff',
  },
  userMessageBackground: alpha('#60a7ff', 0.32),
};

/** Catppuccin palette → app tokens. Style guide: mantle pane, base paper, lifted composer, mauve primary, blue secondary. */
const fromCatppuccin = (f: CatppuccinFlavor): ThemeColors => {
  const divider = f.dark ? alpha('#ffffff', 0.09) : alpha(f.overlay0, 0.35);
  return {
    commandChipBackground: alpha(f.blue, 0.08),
    commandChipForeground: f.blue,
    composerBackground: f.dark ? f.surface0 : f.base,
    mode: f.dark ? 'dark' : 'light',
    shadcn: {
      background: f.mantle,
      foreground: f.text,
      card: f.base,
      cardForeground: f.text,
      popover: f.base,
      popoverForeground: f.text,
      primary: f.mauve,
      primaryForeground: f.base,
      destructive: f.red,
      destructiveForeground: f.dark ? f.red : darken(f.red, 0.2),
      info: f.sky,
      infoForeground: f.dark ? f.sapphire : darken(f.sky, 0.2),
      success: f.green,
      successForeground: f.dark ? f.green : darken(f.green, 0.2),
      warning: f.yellow,
      warningForeground: f.dark ? f.peach : darken(f.yellow, 0.2),
      border: divider,
      secondary: f.blue,
      secondaryForeground: f.base,
      muted: `color-mix(in srgb, ${f.text} 5%, transparent)`,
      mutedForeground: f.subtext0,
      accent: `color-mix(in srgb, ${f.text} 5%, transparent)`,
      accentForeground: f.text,
      input: divider,
      ring: f.mauve,
    },
    userMessageBackground: alpha(f.mauve, f.dark ? 0.32 : 0.18),
  };
};

// Hex from https://github.com/catppuccin/palette/blob/main/palette.json
const CATPPUCCIN = {
  frappe: {
    base: '#303446',
    blue: '#8caaee',
    crust: '#232634',
    dark: true,
    green: '#a6d189',
    lavender: '#babbf1',
    mantle: '#292c3c',
    mauve: '#ca9ee6',
    overlay0: '#737994',
    overlay1: '#838ba7',
    peach: '#ef9f76',
    pink: '#f4b8e4',
    red: '#e78284',
    sapphire: '#85c1dc',
    sky: '#99d1db',
    subtext0: '#a5adce',
    surface0: '#414559',
    surface1: '#51576d',
    text: '#c6d0f5',
    yellow: '#e5c890',
  },
  latte: {
    base: '#eff1f5',
    blue: '#1e66f5',
    crust: '#dce0e8',
    dark: false,
    green: '#40a02b',
    lavender: '#7287fd',
    mantle: '#e6e9ef',
    mauve: '#8839ef',
    overlay0: '#9ca0b0',
    overlay1: '#8c8fa1',
    peach: '#fe640b',
    pink: '#ea76cb',
    red: '#d20f39',
    sapphire: '#209fb5',
    sky: '#04a5e5',
    subtext0: '#6c6f85',
    surface0: '#ccd0da',
    surface1: '#bcc0cc',
    text: '#4c4f69',
    yellow: '#df8e1d',
  },
  macchiato: {
    base: '#24273a',
    blue: '#8aadf4',
    crust: '#181926',
    dark: true,
    green: '#a6da95',
    lavender: '#b7bdf8',
    mantle: '#1e2030',
    mauve: '#c6a0f6',
    overlay0: '#6e738d',
    overlay1: '#8087a2',
    peach: '#f5a97f',
    pink: '#f5bde6',
    red: '#ed8796',
    sapphire: '#7dc4e4',
    sky: '#91d7e3',
    subtext0: '#a5adcb',
    surface0: '#363a4f',
    surface1: '#494d64',
    text: '#cad3f5',
    yellow: '#eed49f',
  },
  mocha: {
    base: '#1e1e2e',
    blue: '#89b4fa',
    crust: '#11111b',
    dark: true,
    green: '#a6e3a1',
    lavender: '#b4befe',
    mantle: '#181825',
    mauve: '#cba6f7',
    overlay0: '#6c7086',
    overlay1: '#7f849c',
    peach: '#fab387',
    pink: '#f5c2e7',
    red: '#f38ba8',
    sapphire: '#74c7ec',
    sky: '#89dceb',
    subtext0: '#a6adc8',
    surface0: '#313244',
    surface1: '#45475a',
    text: '#cdd6f4',
    yellow: '#f9e2af',
  },
} as const satisfies Record<string, CatppuccinFlavor>;

export const LATTE_COLORS: ThemeColors = fromCatppuccin(CATPPUCCIN.latte);

/** Default (Light): Default (Dark)'s layout and accent hues, darkened to pass contrast on light surfaces. */
export const DEFAULT_LIGHT_COLORS: ThemeColors = {
  commandChipBackground: alpha('#8f3fc9', 0.08),
  commandChipForeground: '#8f3fc9',
  composerBackground: '#ffffff',
  mode: 'light',
  shadcn: {
    background: '#f3f5f8',
    foreground: '#1a2230',
    card: '#ffffff',
    cardForeground: '#1a2230',
    popover: '#ffffff',
    popoverForeground: '#1a2230',
    primary: '#1f6fd6',
    primaryForeground: '#ffffff',
    destructive: '#c4283c',
    destructiveForeground: '#8f1d2c',
    info: '#1a6fc2',
    infoForeground: '#124f8f',
    success: '#0f7a5c',
    successForeground: '#085c44',
    warning: '#c2410c',
    warningForeground: '#8f2f0a',
    border: 'rgba(15, 23, 42, 0.10)',
    secondary: '#8f3fc9',
    secondaryForeground: '#ffffff',
    muted: 'color-mix(in srgb, #1a2230 5%, transparent)',
    mutedForeground: 'rgba(26, 34, 48, 0.70)',
    accent: 'color-mix(in srgb, #1a2230 5%, transparent)',
    accentForeground: '#1a2230',
    input: 'rgba(15, 23, 42, 0.10)',
    ring: '#1f6fd6',
  },
  userMessageBackground: alpha('#1f6fd6', 0.14),
};

/** Hand-picked scheme → app tokens for the popular editor themes. */
type Scheme = {
  readonly bgDefault: string;
  readonly bgPaper: string;
  readonly composer: string;
  readonly error: string;
  readonly info: string;
  readonly infoAlt: string;
  readonly mode: 'dark' | 'light';
  readonly onAccent: string;
  readonly primary: string;
  readonly secondary: string;
  readonly success: string;
  readonly surface: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly warning: string;
  readonly warningAlt: string;
};

const fromScheme = (s: Scheme): ThemeColors => {
  const dark = s.mode === 'dark';
  const divider = dark ? alpha('#ffffff', 0.09) : alpha(s.text, 0.15);
  return {
    commandChipBackground: alpha(s.secondary, 0.08),
    commandChipForeground: s.secondary,
    composerBackground: s.composer,
    mode: s.mode,
    shadcn: {
      background: s.bgDefault,
      foreground: s.text,
      card: s.bgPaper,
      cardForeground: s.text,
      popover: s.bgPaper,
      popoverForeground: s.text,
      primary: s.primary,
      primaryForeground: s.onAccent,
      destructive: s.error,
      destructiveForeground: dark ? s.error : darken(s.error, 0.2),
      info: s.info,
      infoForeground: dark ? s.infoAlt : darken(s.info, 0.2),
      success: s.success,
      successForeground: dark ? s.success : darken(s.success, 0.2),
      warning: s.warning,
      warningForeground: dark ? s.warningAlt : darken(s.warning, 0.2),
      border: divider,
      secondary: s.secondary,
      secondaryForeground: s.onAccent,
      muted: `color-mix(in srgb, ${s.text} 5%, transparent)`,
      mutedForeground: s.textSecondary,
      accent: `color-mix(in srgb, ${s.text} 5%, transparent)`,
      accentForeground: s.text,
      input: divider,
      ring: s.primary,
    },
    userMessageBackground: alpha(s.surface, dark ? 0.6 : 0.5),
  };
};

const DRACULA_COLORS = fromScheme({
  bgDefault: '#21222c',
  bgPaper: '#282a36',
  composer: '#44475a',
  error: '#ff5555',
  info: '#8be9fd',
  infoAlt: '#8be9fd',
  mode: 'dark',
  onAccent: '#282a36',
  primary: '#bd93f9',
  secondary: '#ff79c6',
  success: '#50fa7b',
  surface: '#44475a',
  text: '#f8f8f2',
  textSecondary: alpha('#f8f8f2', 0.72),
  warning: '#ffb86c',
  warningAlt: '#f1fa8c',
});

const NORD_COLORS = fromScheme({
  bgDefault: '#2e3440',
  bgPaper: '#3b4252',
  composer: '#434c5e',
  error: '#bf616a',
  info: '#81a1c1',
  infoAlt: '#88c0d0',
  mode: 'dark',
  onAccent: '#2e3440',
  primary: '#88c0d0',
  secondary: '#b48ead',
  success: '#a3be8c',
  surface: '#434c5e',
  text: '#eceff4',
  textSecondary: '#d8dee9',
  warning: '#ebcb8b',
  warningAlt: '#d08770',
});

const TOKYO_NIGHT_COLORS = fromScheme({
  bgDefault: '#16161e',
  bgPaper: '#1a1b26',
  composer: '#292e42',
  error: '#f7768e',
  info: '#7dcfff',
  infoAlt: '#7aa2f7',
  mode: 'dark',
  onAccent: '#1a1b26',
  primary: '#7aa2f7',
  secondary: '#bb9af7',
  success: '#9ece6a',
  surface: '#292e42',
  text: '#c0caf5',
  textSecondary: '#a9b1d6',
  warning: '#e0af68',
  warningAlt: '#ff9e64',
});

const GITHUB_DARK_COLORS = fromScheme({
  bgDefault: '#010409',
  bgPaper: '#0d1117',
  composer: '#161b22',
  error: '#f85149',
  info: '#58a6ff',
  infoAlt: '#58a6ff',
  mode: 'dark',
  onAccent: '#ffffff',
  primary: '#2f81f7',
  secondary: '#a371f7',
  success: '#3fb950',
  surface: '#161b22',
  text: '#e6edf3',
  textSecondary: alpha('#e6edf3', 0.72),
  warning: '#d29922',
  warningAlt: '#db6d28',
});

const ONE_DARK_COLORS = fromScheme({
  bgDefault: '#21252b',
  bgPaper: '#282c34',
  composer: '#2c313a',
  error: '#e06c75',
  info: '#56b6c2',
  infoAlt: '#56b6c2',
  mode: 'dark',
  onAccent: '#21252b',
  primary: '#61afef',
  secondary: '#c678dd',
  success: '#98c379',
  surface: '#3e4451',
  text: '#abb2bf',
  textSecondary: alpha('#abb2bf', 0.8),
  warning: '#e5c07b',
  warningAlt: '#d19a66',
});

const GITHUB_LIGHT_COLORS = fromScheme({
  bgDefault: '#f6f8fa',
  bgPaper: '#ffffff',
  composer: '#ffffff',
  error: '#d1242f',
  info: '#0969da',
  infoAlt: '#0969da',
  mode: 'light',
  onAccent: '#ffffff',
  primary: '#0969da',
  secondary: '#8250df',
  success: '#1a7f37',
  surface: '#d0d7de',
  text: '#1f2328',
  textSecondary: '#656d76',
  warning: '#9a6700',
  warningAlt: '#bc4c00',
});

const ONE_LIGHT_COLORS = fromScheme({
  bgDefault: '#f0f0f1',
  bgPaper: '#fafafa',
  composer: '#fafafa',
  error: '#e45649',
  info: '#0184bc',
  infoAlt: '#0184bc',
  mode: 'light',
  onAccent: '#ffffff',
  primary: '#4078f2',
  secondary: '#a626a4',
  success: '#50a14f',
  surface: '#eaeaeb',
  text: '#383a42',
  textSecondary: alpha('#383a42', 0.7),
  warning: '#c18401',
  warningAlt: '#986801',
});

const SOLARIZED_LIGHT_COLORS = fromScheme({
  bgDefault: '#eee8d5',
  bgPaper: '#fdf6e3',
  composer: '#fdf6e3',
  error: '#dc322f',
  info: '#2aa198',
  infoAlt: '#2aa198',
  mode: 'light',
  onAccent: '#fdf6e3',
  primary: '#268bd2',
  secondary: '#6c71c4',
  success: '#859900',
  surface: '#eee8d5',
  text: '#586e75',
  textSecondary: '#657b83',
  warning: '#b58900',
  warningAlt: '#cb4b16',
});

const ROSE_PINE_DAWN_COLORS = fromScheme({
  bgDefault: '#f2e9e1',
  bgPaper: '#faf4ed',
  composer: '#fffaf3',
  error: '#b4637a',
  info: '#286983',
  infoAlt: '#56949f',
  mode: 'light',
  onAccent: '#fffaf3',
  primary: '#907aa9',
  secondary: '#286983',
  success: '#56949f',
  surface: '#dfdad9',
  text: '#575279',
  textSecondary: '#797593',
  warning: '#ea9d34',
  warningAlt: '#d7827e',
});

const MIRA_LIGHT_COLORS: ThemeColors = {
  commandChipBackground: alpha('#86198f', 0.08),
  commandChipForeground: '#86198f',
  composerBackground: '#ffffff',
  mode: 'light',
  userMessageBackground: alpha('#f4f4f5', 0.5),
  shadcn: {
    background: 'oklch(1 0 0)',
    foreground: 'oklch(0.148 0.004 228.8)',
    card: 'oklch(1 0 0)',
    cardForeground: 'oklch(0.148 0.004 228.8)',
    popover: 'oklch(1 0 0)',
    popoverForeground: 'oklch(0.148 0.004 228.8)',
    primary: 'oklch(0.518 0.253 323.949)',
    primaryForeground: 'oklch(0.977 0.017 320.058)',
    destructive: 'oklch(0.577 0.245 27.325)',
    destructiveForeground: 'oklch(0.505 0.213 27.518)',
    info: '#2563eb',
    infoForeground: '#1d4ed8',
    success: '#059669',
    successForeground: '#047857',
    warning: '#d97706',
    warningForeground: '#b45309',
    border: 'oklch(0.925 0.005 214.3)',
    secondary: 'oklch(0.967 0.001 286.375)',
    secondaryForeground: 'oklch(0.21 0.006 285.885)',
    muted: 'oklch(0.963 0.002 197.1)',
    mutedForeground: 'oklch(0.56 0.021 213.5)',
    accent: 'oklch(0.963 0.002 197.1)',
    accentForeground: 'oklch(0.218 0.008 223.9)',
    input: 'oklch(0.925 0.005 214.3)',
    ring: 'oklch(0.723 0.014 214.4)',
  },
};
const MIRA_DARK_COLORS: ThemeColors = {
  commandChipBackground: alpha('#93c5fd', 0.08),
  commandChipForeground: '#93c5fd',
  composerBackground: 'oklch(0.26 0.006 271.191)',
  mode: 'dark',
  userMessageBackground: alpha('#27272a', 0.6),
  shadcn: {
    background: 'oklch(0.231 0.004 264.487)',
    foreground: 'oklch(0.964 0.002 247.839)',
    card: 'oklch(0.26 0.006 271.191)',
    cardForeground: 'oklch(0.964 0.002 247.839)',
    popover: 'oklch(0.26 0.006 271.191)',
    popoverForeground: 'oklch(0.964 0.002 247.839)',
    primary: 'oklch(0.68 0.173 253.301)',
    primaryForeground: 'oklch(0.18 0.02 253)',
    destructive: 'oklch(0.704 0.191 22.216)',
    destructiveForeground: 'oklch(0.704 0.191 22.216)',
    info: '#60a5fa',
    infoForeground: '#93c5fd',
    success: '#34d399',
    successForeground: '#6ee7b7',
    warning: '#fbbf24',
    warningForeground: '#fcd34d',
    border: 'oklch(0.308 0.006 258.354)',
    secondary: 'oklch(0.318 0.007 274.747)',
    secondaryForeground: 'oklch(0.964 0.002 247.839)',
    muted: 'oklch(0.289 0.006 271.22)',
    mutedForeground: 'oklch(0.731 0.008 260.731)',
    accent: 'oklch(0.318 0.007 274.747)',
    accentForeground: 'oklch(0.964 0.002 247.839)',
    input: 'oklch(0.293 0.006 271.223)',
    ring: 'oklch(0.68 0.173 253.301)',
  },
};

/** The one registry: every selectable palette. Mode comes from the colors, so a palette can't sit in the wrong slot. */
const PALETTES = [
  { colors: DEFAULT_LIGHT_COLORS, id: 'default-light', label: 'Default (Light)' },
  { colors: DEFAULT_DARK_COLORS, id: 'default-dark', label: 'Default (Dark)' },
  { colors: MIRA_LIGHT_COLORS, id: 'mira-light', label: 'Mira Light' },
  { colors: MIRA_DARK_COLORS, id: 'mira-dark', label: 'Mira Dark' },
  { colors: GITHUB_LIGHT_COLORS, id: 'github-light', label: 'GitHub Light' },
  { colors: ONE_LIGHT_COLORS, id: 'one-light', label: 'One Light' },
  { colors: SOLARIZED_LIGHT_COLORS, id: 'solarized-light', label: 'Solarized Light' },
  { colors: ROSE_PINE_DAWN_COLORS, id: 'rose-pine-dawn', label: 'Rosé Pine Dawn' },
  { colors: LATTE_COLORS, id: 'latte', label: 'Catppuccin Latte' },
  { colors: GITHUB_DARK_COLORS, id: 'github-dark', label: 'GitHub Dark' },
  { colors: ONE_DARK_COLORS, id: 'one-dark', label: 'One Dark' },
  { colors: DRACULA_COLORS, id: 'dracula', label: 'Dracula' },
  { colors: TOKYO_NIGHT_COLORS, id: 'tokyo-night', label: 'Tokyo Night' },
  { colors: NORD_COLORS, id: 'nord', label: 'Nord' },
  { colors: fromCatppuccin(CATPPUCCIN.frappe), id: 'frappe', label: 'Catppuccin Frappé' },
  { colors: fromCatppuccin(CATPPUCCIN.macchiato), id: 'macchiato', label: 'Catppuccin Macchiato' },
  { colors: fromCatppuccin(CATPPUCCIN.mocha), id: 'mocha', label: 'Catppuccin Mocha' },
] as const;

export type ThemeId = (typeof PALETTES)[number]['id'];

type PaletteEntry = { readonly colors: ThemeColors; readonly id: ThemeId; readonly label: string };

export const PALETTE_LIST: readonly PaletteEntry[] = PALETTES;

export const THEME_IDS: readonly ThemeId[] = PALETTE_LIST.map(p => p.id);
export const LIGHT_THEME_IDS: readonly ThemeId[] = PALETTE_LIST.filter(p => p.colors.mode === 'light').map(p => p.id);
export const DARK_THEME_IDS: readonly ThemeId[] = PALETTE_LIST.filter(p => p.colors.mode === 'dark').map(p => p.id);

export const THEME_LABELS: Record<ThemeId, string> = Object.fromEntries(
  PALETTE_LIST.map(p => [p.id, p.label]),
) as Record<ThemeId, string>;

export const THEME_COLORS: Record<ThemeId, ThemeColors> = Object.fromEntries(
  PALETTE_LIST.map(p => [p.id, p.colors]),
) as Record<ThemeId, ThemeColors>;

export const THEME_PAINT_COLORS = Object.fromEntries(
  PALETTE_LIST.map(({ id, colors }) => [id, { mode: colors.mode, shadcn: colors.shadcn }]),
);
