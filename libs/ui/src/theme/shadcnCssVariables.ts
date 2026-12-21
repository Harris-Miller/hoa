import type { ThemeColors } from './paletteColors.ts';

export const SHADCN_CSS_VARIABLES = {
  background: '--background',
  foreground: '--foreground',
  card: '--card',
  cardForeground: '--card-foreground',
  popover: '--popover',
  popoverForeground: '--popover-foreground',
  primary: '--primary',
  primaryForeground: '--primary-foreground',
  secondary: '--secondary',
  secondaryForeground: '--secondary-foreground',
  muted: '--muted',
  mutedForeground: '--muted-foreground',
  accent: '--accent',
  accentForeground: '--accent-foreground',
  destructive: '--destructive',
  destructiveForeground: '--destructive-foreground',
  info: '--info',
  infoForeground: '--info-foreground',
  success: '--success',
  successForeground: '--success-foreground',
  warning: '--warning',
  warningForeground: '--warning-foreground',
  border: '--border',
  input: '--input',
  ring: '--ring',
} satisfies Record<keyof ThemeColors['shadcn'], string>;

/** HOA surface tokens beyond shadcn's set (composer field, command chip), published next to the shadcn variables. */
/** Host/preset font variables published by the bridge (and the paint bootstrap), consumed by `globals.css`. */
export const HOA_FONT_VARIABLES = {
  family: '--hoa-font-family',
  size: '--hoa-font-size',
  chatSize: '--hoa-chat-font-size',
  chatSizeNarrow: '--hoa-chat-font-size-narrow',
  composerSize: '--hoa-composer-font-size',
  composerSizeNarrow: '--hoa-composer-font-size-narrow',
  mono: '--hoa-font-mono',
} as const;

export const HOA_CSS_VARIABLES = {
  commandChipBackground: '--command-chip',
  commandChipForeground: '--command-chip-foreground',
  composerBackground: '--composer',
  userMessageBackground: '--user-message',
} satisfies Partial<Record<keyof ThemeColors, string>>;
