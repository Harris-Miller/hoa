// Palette inputs below use six-digit sRGB hex. Keep these conversions independent of the UI library.
const rgb = (hex: string): readonly number[] =>
  [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
const alpha = (hex: string, opacity: number): string => `rgba(${rgb(hex).join(', ')}, ${opacity})`;
const darken = (hex: string, amount: number): string =>
  `rgb(${rgb(hex)
    .map(channel => Math.floor(channel * (1 - amount)))
    .join(', ')})`;

export type ThemeColors = {
  readonly shadcn: ShadcnColors;
  readonly alertInfoBg: string;
  readonly alertWarningBg: string;
  readonly bgDefault: string;
  readonly bgPaper: string;
  /** Command chip (`/` and `$`) fill and text. */
  readonly commandChipBackground: string;
  readonly commandChipForeground: string;
  /** Composer field fill. */
  readonly composerBackground: string;
  /** User message bubble fill. */
  readonly userMessageBackground: string;
  readonly divider: string;
  readonly errorDark: string;
  readonly errorLight: string;
  readonly errorMain: string;
  readonly infoDark: string;
  readonly infoLight: string;
  readonly infoMain: string;
  readonly mode: 'dark' | 'light';
  readonly onAccent: string;
  readonly primaryContained: string;
  readonly primaryContainedHover: string;
  readonly primaryDark: string;
  readonly primaryLight: string;
  readonly primaryMain: string;
  readonly scrollbarThumb: string;
  readonly scrollbarTrack: string;
  readonly secondaryContained: string;
  readonly secondaryContainedHover: string;
  readonly secondaryDark: string;
  readonly secondaryLight: string;
  readonly secondaryMain: string;
  readonly successDark: string;
  readonly successLight: string;
  readonly successMain: string;
  readonly switchTrackOff: string;
  readonly textMuted: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly warningDark: string;
  readonly warningLight: string;
  readonly warningMain: string;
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

/** Preserve the existing bridge colors for palettes without separate shadcn roles. */
export const withShadcnColors = (colors: Omit<ThemeColors, 'shadcn'>): ThemeColors => {
  const dark = colors.mode === 'dark';
  return {
    ...colors,
    shadcn: {
      background: colors.bgDefault,
      foreground: colors.textPrimary,
      card: colors.bgPaper,
      cardForeground: colors.textPrimary,
      popover: colors.bgPaper,
      popoverForeground: colors.textPrimary,
      primary: colors.primaryMain,
      primaryForeground: colors.onAccent,
      destructive: colors.errorMain,
      destructiveForeground: dark ? colors.errorLight : colors.errorDark,
      info: colors.infoMain,
      infoForeground: dark ? colors.infoLight : colors.infoDark,
      success: colors.successMain,
      successForeground: dark ? colors.successLight : colors.successDark,
      warning: colors.warningMain,
      warningForeground: dark ? colors.warningLight : colors.warningDark,
      border: colors.divider,
      secondary: colors.secondaryMain,
      secondaryForeground: colors.onAccent,
      muted: `color-mix(in srgb, ${colors.textPrimary} 5%, transparent)`,
      mutedForeground: colors.textSecondary,
      accent: `color-mix(in srgb, ${colors.textPrimary} 5%, transparent)`,
      accentForeground: colors.textPrimary,
      input: colors.divider,
      ring: colors.primaryMain,
    },
  };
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

export const DEFAULT_DARK_COLORS: ThemeColors = withShadcnColors({
  alertInfoBg: '#1a2a43',
  alertWarningBg: '#3e2724',
  bgDefault: '#13171b',
  bgPaper: '#1d2027',
  commandChipBackground: alpha(DEFAULT_DARK_SECONDARY_MAIN, 0.08),
  commandChipForeground: DEFAULT_DARK_SECONDARY_MAIN,
  composerBackground: '#1d2027',
  // Soft hairline (Cursor-like); panel seams come from Allotment, not doubled pane borders
  divider: 'rgba(255, 255, 255, 0.09)',
  errorDark: '#962533',
  errorLight: '#ff6b6b',
  errorMain: '#d7354a',
  infoDark: '#1a5fa8',
  infoLight: '#71beff',
  infoMain: '#4c97ff',
  mode: 'dark',
  onAccent: '#ffffff',
  primaryContained: '#1061ad',
  primaryContainedHover: '#3178c6',
  primaryDark: '#1061ad',
  primaryLight: '#71beff',
  primaryMain: '#60a7ff',
  scrollbarThumb: '#454b58',
  scrollbarTrack: '#13171b',
  secondaryContained: '#9d62c4',
  secondaryContainedHover: '#b476dc',
  secondaryDark: '#9d62c4',
  secondaryLight: '#e1adff',
  secondaryMain: DEFAULT_DARK_SECONDARY_MAIN,
  successDark: '#00664d',
  successLight: '#43bf9f',
  successMain: '#008765',
  switchTrackOff: '#575d6b',
  textMuted: '#a0a7b5',
  textPrimary: '#f3f7ff',
  textSecondary: 'rgba(214, 223, 242, 0.70)',
  userMessageBackground: alpha('#60a7ff', 0.32),
  warningDark: '#9f351c',
  warningLight: '#ff8a66',
  warningMain: '#e15428',
});

/** Catppuccin palette → app tokens. Style guide: mantle pane, base paper, lifted composer, mauve primary, blue secondary. */
const fromCatppuccin = (f: CatppuccinFlavor): ThemeColors => {
  const onAccent = f.base;
  return withShadcnColors({
    alertInfoBg: alpha(f.sky, 0.14),
    alertWarningBg: alpha(f.peach, 0.14),
    bgDefault: f.mantle,
    bgPaper: f.base,
    commandChipBackground: alpha(f.blue, 0.08),
    commandChipForeground: f.blue,
    composerBackground: f.dark ? f.surface0 : f.base,
    divider: f.dark ? alpha('#ffffff', 0.09) : alpha(f.overlay0, 0.35),
    errorDark: darken(f.red, 0.2),
    errorLight: f.red,
    errorMain: f.red,
    infoDark: darken(f.sky, 0.2),
    infoLight: f.sapphire,
    infoMain: f.sky,
    mode: f.dark ? 'dark' : 'light',
    onAccent,
    primaryContained: f.mauve,
    primaryContainedHover: darken(f.mauve, 0.1),
    primaryDark: darken(f.mauve, 0.15),
    primaryLight: f.pink,
    primaryMain: f.mauve,
    scrollbarThumb: f.surface1,
    scrollbarTrack: f.crust,
    secondaryContained: f.blue,
    secondaryContainedHover: darken(f.blue, 0.1),
    secondaryDark: darken(f.blue, 0.15),
    secondaryLight: f.lavender,
    secondaryMain: f.blue,
    userMessageBackground: alpha(f.mauve, f.dark ? 0.32 : 0.18),
    successDark: darken(f.green, 0.2),
    successLight: f.green,
    successMain: f.green,
    switchTrackOff: f.surface1,
    textMuted: f.overlay1,
    textPrimary: f.text,
    textSecondary: f.subtext0,
    warningDark: darken(f.yellow, 0.2),
    warningLight: f.peach,
    warningMain: f.yellow,
  });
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
export const DEFAULT_LIGHT_COLORS: ThemeColors = withShadcnColors({
  alertInfoBg: '#e4effd',
  alertWarningBg: '#fdece4',
  bgDefault: '#f3f5f8',
  bgPaper: '#ffffff',
  commandChipBackground: alpha('#8f3fc9', 0.08),
  commandChipForeground: '#8f3fc9',
  composerBackground: '#ffffff',
  divider: 'rgba(15, 23, 42, 0.10)',
  errorDark: '#8f1d2c',
  errorLight: '#e5566a',
  errorMain: '#c4283c',
  infoDark: '#124f8f',
  infoLight: '#4c97ff',
  infoMain: '#1a6fc2',
  mode: 'light',
  onAccent: '#ffffff',
  primaryContained: '#1f6fd6',
  primaryContainedHover: '#1a5cb3',
  primaryDark: '#1550a0',
  primaryLight: '#60a7ff',
  primaryMain: '#1f6fd6',
  scrollbarThumb: '#c3cad6',
  scrollbarTrack: '#f3f5f8',
  secondaryContained: '#8f3fc9',
  secondaryContainedHover: '#7a33ad',
  secondaryDark: '#6c2a9a',
  secondaryLight: '#b476dc',
  secondaryMain: '#8f3fc9',
  successDark: '#085c44',
  successLight: '#2fa383',
  successMain: '#0f7a5c',
  switchTrackOff: '#c3cad6',
  textMuted: '#5f6b7d',
  textPrimary: '#1a2230',
  textSecondary: 'rgba(26, 34, 48, 0.70)',
  userMessageBackground: alpha('#1f6fd6', 0.14),
  warningDark: '#8f2f0a',
  warningLight: '#e8742e',
  warningMain: '#c2410c',
});

/** Hand-picked scheme → app tokens for the popular editor themes. Missing tokens derive like `fromCatppuccin`. */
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
  readonly primaryAlt: string;
  readonly scrollbarThumb: string;
  readonly scrollbarTrack: string;
  readonly secondary: string;
  readonly secondaryAlt: string;
  readonly success: string;
  readonly surface: string;
  readonly text: string;
  readonly textMuted: string;
  readonly textSecondary: string;
  readonly warning: string;
  readonly warningAlt: string;
};

const fromScheme = (s: Scheme): ThemeColors =>
  withShadcnColors({
    alertInfoBg: alpha(s.info, 0.14),
    alertWarningBg: alpha(s.warning, 0.14),
    bgDefault: s.bgDefault,
    bgPaper: s.bgPaper,
    commandChipBackground: alpha(s.secondary, 0.08),
    commandChipForeground: s.secondary,
    composerBackground: s.composer,
    divider: s.mode === 'dark' ? alpha('#ffffff', 0.09) : alpha(s.text, 0.15),
    errorDark: darken(s.error, 0.2),
    errorLight: s.error,
    errorMain: s.error,
    infoDark: darken(s.info, 0.2),
    infoLight: s.infoAlt,
    infoMain: s.info,
    mode: s.mode,
    onAccent: s.onAccent,
    primaryContained: s.primary,
    primaryContainedHover: darken(s.primary, 0.1),
    primaryDark: darken(s.primary, 0.15),
    primaryLight: s.primaryAlt,
    primaryMain: s.primary,
    scrollbarThumb: s.scrollbarThumb,
    scrollbarTrack: s.scrollbarTrack,
    secondaryContained: s.secondary,
    secondaryContainedHover: darken(s.secondary, 0.1),
    secondaryDark: darken(s.secondary, 0.15),
    secondaryLight: s.secondaryAlt,
    secondaryMain: s.secondary,
    successDark: darken(s.success, 0.2),
    successLight: s.success,
    successMain: s.success,
    switchTrackOff: s.scrollbarThumb,
    textMuted: s.textMuted,
    textPrimary: s.text,
    textSecondary: s.textSecondary,
    userMessageBackground: alpha(s.surface, s.mode === 'dark' ? 0.6 : 0.5),
    warningDark: darken(s.warning, 0.2),
    warningLight: s.warningAlt,
    warningMain: s.warning,
  });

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
  primaryAlt: '#ff79c6',
  scrollbarThumb: '#44475a',
  scrollbarTrack: '#21222c',
  secondary: '#ff79c6',
  secondaryAlt: '#ff79c6',
  success: '#50fa7b',
  surface: '#44475a',
  text: '#f8f8f2',
  textMuted: '#6272a4',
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
  primaryAlt: '#8fbcbb',
  scrollbarThumb: '#4c566a',
  scrollbarTrack: '#2e3440',
  secondary: '#b48ead',
  secondaryAlt: '#b48ead',
  success: '#a3be8c',
  surface: '#434c5e',
  text: '#eceff4',
  textMuted: '#81a1c1',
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
  primaryAlt: '#7dcfff',
  scrollbarThumb: '#414868',
  scrollbarTrack: '#16161e',
  secondary: '#bb9af7',
  secondaryAlt: '#bb9af7',
  success: '#9ece6a',
  surface: '#292e42',
  text: '#c0caf5',
  textMuted: '#565f89',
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
  primaryAlt: '#58a6ff',
  scrollbarThumb: '#30363d',
  scrollbarTrack: '#010409',
  secondary: '#a371f7',
  secondaryAlt: '#a371f7',
  success: '#3fb950',
  surface: '#161b22',
  text: '#e6edf3',
  textMuted: '#7d8590',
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
  primaryAlt: '#56b6c2',
  scrollbarThumb: '#3e4451',
  scrollbarTrack: '#21252b',
  secondary: '#c678dd',
  secondaryAlt: '#c678dd',
  success: '#98c379',
  surface: '#3e4451',
  text: '#abb2bf',
  textMuted: '#5c6370',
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
  primaryAlt: '#0969da',
  scrollbarThumb: '#d0d7de',
  scrollbarTrack: '#f6f8fa',
  secondary: '#8250df',
  secondaryAlt: '#8250df',
  success: '#1a7f37',
  surface: '#d0d7de',
  text: '#1f2328',
  textMuted: '#656d76',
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
  primaryAlt: '#4078f2',
  scrollbarThumb: '#dbdbdc',
  scrollbarTrack: '#f0f0f1',
  secondary: '#a626a4',
  secondaryAlt: '#a626a4',
  success: '#50a14f',
  surface: '#eaeaeb',
  text: '#383a42',
  textMuted: '#a0a1a7',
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
  primaryAlt: '#268bd2',
  scrollbarThumb: '#93a1a1',
  scrollbarTrack: '#eee8d5',
  secondary: '#6c71c4',
  secondaryAlt: '#6c71c4',
  success: '#859900',
  surface: '#eee8d5',
  text: '#586e75',
  textMuted: '#93a1a1',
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
  primaryAlt: '#d7827e',
  scrollbarThumb: '#dfdad9',
  scrollbarTrack: '#f2e9e1',
  secondary: '#286983',
  secondaryAlt: '#56949f',
  success: '#56949f',
  surface: '#dfdad9',
  text: '#575279',
  textMuted: '#9893a5',
  textSecondary: '#797593',
  warning: '#ea9d34',
  warningAlt: '#d7827e',
});

// sRGB equivalents of the preset's OKLCH colors, for MUI's color helpers.
const MIRA_LIGHT_COLORS: ThemeColors = {
  ...fromScheme({
    bgDefault: '#ffffff',
    bgPaper: '#ffffff',
    composer: '#ffffff',
    error: '#e7000b',
    info: '#2563eb',
    infoAlt: '#60a5fa',
    mode: 'light',
    onAccent: '#fdf4ff',
    primary: '#a800b7',
    primaryAlt: '#d946ef',
    scrollbarThumb: '#9ca8ab',
    scrollbarTrack: '#ffffff',
    secondary: '#f4f4f5',
    secondaryAlt: '#ffffff',
    success: '#059669',
    surface: '#f4f4f5',
    text: '#090b0c',
    textMuted: '#67787c',
    textSecondary: '#67787c',
    warning: '#d97706',
    warningAlt: '#fbbf24',
  }),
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
  ...fromScheme({
    bgDefault: '#090b0c',
    bgPaper: '#161b1d',
    composer: '#161b1d',
    error: '#ff6467',
    info: '#60a5fa',
    infoAlt: '#93c5fd',
    mode: 'dark',
    onAccent: '#fdf4ff',
    primary: '#8a0194',
    primaryAlt: '#d946ef',
    scrollbarThumb: '#67787c',
    scrollbarTrack: '#090b0c',
    secondary: '#27272a',
    secondaryAlt: '#3f3f46',
    success: '#34d399',
    surface: '#27272a',
    text: '#f9fbfb',
    textMuted: '#9ca8ab',
    textSecondary: '#9ca8ab',
    warning: '#fbbf24',
    warningAlt: '#fcd34d',
  }),
  shadcn: {
    background: 'oklch(0.148 0.004 228.8)',
    foreground: 'oklch(0.987 0.002 197.1)',
    card: 'oklch(0.218 0.008 223.9)',
    cardForeground: 'oklch(0.987 0.002 197.1)',
    popover: 'oklch(0.218 0.008 223.9)',
    popoverForeground: 'oklch(0.987 0.002 197.1)',
    primary: 'oklch(0.452 0.211 324.591)',
    primaryForeground: 'oklch(0.977 0.017 320.058)',
    destructive: 'oklch(0.704 0.191 22.216)',
    destructiveForeground: 'oklch(0.704 0.191 22.216)',
    info: '#60a5fa',
    infoForeground: '#93c5fd',
    success: '#34d399',
    successForeground: '#6ee7b7',
    warning: '#fbbf24',
    warningForeground: '#fcd34d',
    border: 'oklch(1 0 0 / 10%)',
    secondary: 'oklch(0.274 0.006 286.033)',
    secondaryForeground: 'oklch(0.985 0 0)',
    muted: 'oklch(0.275 0.011 216.9)',
    mutedForeground: 'oklch(0.723 0.014 214.4)',
    accent: 'oklch(0.275 0.011 216.9)',
    accentForeground: 'oklch(0.987 0.002 197.1)',
    input: 'oklch(1 0 0 / 15%)',
    ring: 'oklch(0.56 0.021 213.5)',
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
