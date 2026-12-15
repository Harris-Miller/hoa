import Fade from '@mui/material/Fade';
import { alpha, createTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import { createElement } from 'react';

import { CheckGlyph, RadioGlyph } from './ControlGlyphs.tsx';
import { PALETTE_LIST } from './paletteColors.ts';
import type { ThemeColors, ThemeId } from './paletteColors.ts';
import { FONT_FAMILY_UI, PANEL_HEADER_HEIGHT, RADIUS } from './tokens.ts';

export * from './paletteColors.ts';

declare module '@mui/material/styles' {
  interface Palette {
    commandChip: { readonly background: string; readonly foreground: string };
    composerBackground: string;
    userMessageBackground: string;
  }
  interface PaletteOptions {
    commandChip?: { readonly background: string; readonly foreground: string };
    composerBackground?: string;
    userMessageBackground?: string;
  }
}

/** UI font a theme sets on MUI typography. */
export type ThemeFont = {
  readonly family: string;
  readonly sizePx: number;
};

/** Body size the typography variants are authored against; other sizes scale them. */
const BASE_FONT_SIZE_PX = 16;

export const DEFAULT_THEME_FONT: ThemeFont = { family: FONT_FAMILY_UI, sizePx: 16 };

export const createAppTheme = (c: ThemeColors, font: ThemeFont = DEFAULT_THEME_FONT): Theme => {
  const px = (size: number) => Math.round(size * (font.sizePx / BASE_FONT_SIZE_PX) * 100) / 100;
  const shadows = Array.from({ length: 25 }, (_, i) => {
    if (i === 0) return 'none';
    if (i <= 2) return c.mode === 'dark' ? '0 1px 2px rgb(0 0 0 / 0.3)' : '0 1px 2px rgb(0 0 0 / 0.05)';
    if (i <= 12) {
      return c.mode === 'dark'
        ? '0 16px 40px -18px rgb(0 0 0 / 0.8)'
        : '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)';
    }
    return c.mode === 'dark'
      ? '0 20px 60px rgb(0 0 0 / 0.5)'
      : '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)';
  }) as Theme['shadows'];
  const selected = alpha(c.textPrimary, 0.08);
  return createTheme({
    focusVisible: {
      outlineColor: 'transparent',
      outlineOffset: 0,
      boxShadow: `0 0 0 3px ${alpha(c.primaryMain, 0.5)}`,
    },
    // Above the Base UI dialog layer (z 1400) so MUI menus and pickers opened from inside one stay visible; Base UI
    // tooltips and menus sit at 1500, above MUI modals, and MUI tooltips above those.
    zIndex: { modal: 1450, snackbar: 1550, tooltip: 1600 },
    motion: { reducedMotion: 'system' as const },
    transitions: {
      duration: {
        complex: 250,
        enteringScreen: 150,
        leavingScreen: 100,
        short: 150,
        shorter: 150,
        shortest: 100,
        standard: 200,
      },
    },
    breakpoints: { values: { xs: 400, sm: 600, md: 900, lg: 1200, xl: 1536 } },
    components: {
      MuiAccordion: {
        defaultProps: {
          disableGutters: true,
          elevation: 0,
          square: true,
        },
        styleOverrides: {
          root: {
            '&::before': { display: 'none' },
            backgroundColor: 'transparent',
            borderBottom: `1px solid ${c.divider}`,
          },
        },
      },
      MuiAccordionDetails: {
        styleOverrides: {
          root: { padding: '4px 8px 8px' },
        },
      },
      MuiAccordionSummary: {
        styleOverrides: {
          content: { alignItems: 'center', gap: 8, margin: '4px 0' },
          root: { minHeight: 32, paddingLeft: 8, paddingRight: 8 },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            borderRadius: 4,
            fontSize: 12,
            lineHeight: 1.45,
            padding: '4px 10px',
            variants: [
              {
                props: { severity: 'info', variant: 'standard' },
                style: {
                  backgroundColor: c.alertInfoBg,
                  color: c.infoMain,
                },
              },
              {
                props: { severity: 'success', variant: 'standard' },
                style: {
                  backgroundColor: alpha(c.successMain, 0.14),
                  color: c.successLight,
                },
              },
              {
                props: { severity: 'warning', variant: 'standard' },
                style: {
                  backgroundColor: c.alertWarningBg,
                  color: c.warningLight,
                },
              },
              {
                props: { severity: 'error', variant: 'standard' },
                style: {
                  backgroundColor: alpha(c.errorMain, 0.14),
                  color: c.errorLight,
                },
              },
              ...(
                [
                  { main: c.infoMain, outlined: c.infoMain, severity: 'info' as const },
                  { main: c.successMain, outlined: c.successLight, severity: 'success' as const },
                  { main: c.warningMain, outlined: c.warningLight, severity: 'warning' as const },
                  { main: c.errorMain, outlined: c.errorLight, severity: 'error' as const },
                ] as const
              ).flatMap(({ main, outlined, severity }) => [
                {
                  props: { severity, variant: 'filled' as const },
                  style: { backgroundColor: main, color: c.onAccent },
                },
                {
                  props: { severity, variant: 'outlined' as const },
                  style: {
                    backgroundColor: 'transparent',
                    border: `1px solid ${main}`,
                    color: outlined,
                  },
                },
              ]),
            ],
          },
        },
      },
      MuiAppBar: {
        defaultProps: {
          color: 'default',
          elevation: 0,
        },
        styleOverrides: {
          root: {
            backgroundColor: c.bgPaper,
            backgroundImage: 'none',
            borderBottom: `1px solid ${c.divider}`,
            boxShadow: 'none',
            boxSizing: 'border-box',
            color: c.textPrimary,
            minHeight: PANEL_HEADER_HEIGHT,
          },
        },
      },
      MuiAutocomplete: {
        styleOverrides: {
          inputRoot: {
            padding: '0 28px 0 8px',
          },
          option: {
            '&[aria-selected="true"]': {
              backgroundColor: selected,
            },
            fontSize: 12,
            minHeight: 32,
          },
          paper: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: shadows[8],
          },
        },
      },
      MuiButtonBase: { defaultProps: { disableRipple: true } },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            '&.MuiButton-sizeLarge': {
              borderRadius: RADIUS.md,
              fontSize: 12,
              minHeight: 32,
              padding: '0 10px',
            },
            '&.MuiButton-sizeSmall': {
              borderRadius: RADIUS.md,
              fontSize: 12,
              minHeight: 24,
              padding: '0 8px',
            },
            borderRadius: RADIUS.md,
            fontSize: 12,
            fontWeight: 500,
            letterSpacing: 0,
            lineHeight: 1.625,
            minHeight: 28,
            minWidth: 0,
            padding: '0 8px',
            textTransform: 'none',
            variants: [
              {
                props: { color: 'primary', variant: 'contained' },
                style: {
                  '&:hover': {
                    backgroundColor: c.primaryContainedHover,
                  },
                  backgroundColor: c.primaryContained,
                  color: c.onAccent,
                },
              },
              {
                props: { color: 'secondary', variant: 'contained' },
                style: {
                  '&:hover': {
                    backgroundColor: c.secondaryContainedHover,
                  },
                  backgroundColor: c.secondaryContained,
                  color: c.shadcn.secondaryForeground,
                },
              },
              {
                props: { color: 'primary', variant: 'text' },
                style: {
                  '&:hover': {
                    backgroundColor: alpha(c.textPrimary, 0.06),
                  },
                  backgroundColor: 'transparent',
                  color: c.textPrimary,
                },
              },
              {
                props: { variant: 'outlined' },
                style: {
                  '&:hover': {
                    backgroundColor: alpha(c.textPrimary, 0.06),
                    borderColor: c.divider,
                  },
                  borderColor: c.divider,
                },
              },
            ],
          },
        },
      },
      // Beat MuiButton borderRadius so split/grouped buttons join flush.
      MuiButtonGroup: {
        styleOverrides: {
          grouped: {
            borderRadius: 0,
          },
          root: {
            borderRadius: 4,
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundColor: c.bgPaper,
            backgroundImage: 'none',
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: 'none',
          },
        },
      },
      MuiCheckbox: {
        defaultProps: {
          icon: createElement(CheckGlyph),
          checkedIcon: createElement(CheckGlyph, { checked: true }),
          indeterminateIcon: createElement(CheckGlyph, { mixed: true }),
        },
        styleOverrides: {
          root: { padding: 4 },
        },
      },
      MuiChip: {
        styleOverrides: {
          label: {
            paddingLeft: 8,
            paddingRight: 8,
          },
          root: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: 9999,
            color: c.textPrimary,
            fontSize: 10,
            fontWeight: 500,
            height: 20,
            variants: [
              {
                props: { size: 'small' },
                style: {
                  fontSize: 10,
                  height: 20,
                },
              },
              ...(
                [
                  { color: 'primary' as const, fill: c.primaryContained },
                  { color: 'success' as const, fill: c.successMain },
                  { color: 'warning' as const, fill: c.warningMain },
                  { color: 'error' as const, fill: c.errorMain },
                ] as const
              ).map(({ color, fill }) => ({
                props: { color, variant: 'filled' as const },
                style: {
                  backgroundColor: fill,
                  borderColor: fill,
                  color: c.onAccent,
                },
              })),
              ...(
                [
                  { border: c.successMain, color: 'success' as const, text: c.successLight },
                  { border: c.warningMain, color: 'warning' as const, text: c.warningLight },
                  { border: c.errorMain, color: 'error' as const, text: c.errorLight },
                ] as const
              ).map(({ border, color, text }) => ({
                props: { color, variant: 'outlined' as const },
                style: { borderColor: border, color: text },
              })),
            ],
          },
        },
      },
      MuiCircularProgress: {
        defaultProps: {
          size: 20,
          thickness: 4,
        },
      },
      MuiCssBaseline: {
        styleOverrides: {
          '::selection': {
            backgroundColor: alpha(c.primaryMain, 0.28),
          },
          '*': {
            scrollbarColor: `${c.scrollbarThumb} ${c.scrollbarTrack}`,
            scrollbarWidth: 'thin',
          },
          body: {
            backgroundColor: c.bgDefault,
            color: c.textPrimary,
            fontSize: font.sizePx,
          },
          'html, body, #root': {
            minHeight: '100%',
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.xl,
            boxShadow: shadows[24],
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: {
          root: { padding: '8px 12px' },
        },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: { padding: '8px 12px' },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: { fontSize: 14, fontWeight: 600, padding: '10px 12px' },
        },
      },
      MuiDivider: {
        styleOverrides: {
          root: {
            borderColor: c.divider,
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: c.bgPaper,
            backgroundImage: 'none',
            borderRight: 0,
            color: c.textPrimary,
            paddingTop: 8,
          },
        },
      },
      MuiFormControlLabel: {
        styleOverrides: {
          // Switch/Checkbox padding is 0 in this theme — restore label gap (matches Stack spacing={1}).
          root: { columnGap: 8, marginLeft: 0, marginRight: 8 },
        },
      },
      MuiFormHelperText: {
        styleOverrides: {
          root: { fontSize: 12, marginLeft: 0, marginTop: 4 },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            '&:hover': {
              backgroundColor: alpha(c.textPrimary, 0.06),
              color: c.textPrimary,
            },
            '&.MuiIconButton-sizeSmall': {
              height: 24,
              padding: 0,
              width: 24,
            },
            borderRadius: RADIUS.md,
            color: c.textMuted,
            height: 28,
            padding: 4,
            width: 28,
          },
        },
      },
      MuiInput: {
        defaultProps: {
          disableUnderline: true,
        },
      },
      MuiInputAdornment: {
        styleOverrides: {
          positionStart: {
            marginLeft: 0,
            marginRight: 4,
          },
        },
      },
      MuiInputBase: {
        styleOverrides: {
          adornedStart: {
            paddingLeft: 6,
          },
          input: {
            '&::placeholder': {
              color: c.textMuted,
              opacity: 1,
            },
            boxSizing: 'border-box',
            height: 20,
            padding: '4px 8px',
          },
          root: {
            '&:hover': {
              borderColor: alpha(c.textPrimary, 0.2),
            },
            '&.Mui-disabled': {
              backgroundColor: alpha(c.textMuted, 0.12),
              color: c.textMuted,
            },
            '&.Mui-focused': {
              borderColor: c.primaryMain,
              boxShadow: `0 0 0 3px ${alpha(c.primaryMain, 0.5)}`,
            },
            '&.MuiInputBase-sizeSmall': {
              minHeight: 24,
            },
            backgroundColor: 'transparent',
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.md,
            color: c.textPrimary,
            fontSize: 12,
            minHeight: 28,
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 2, height: 4 },
        },
      },
      MuiLink: {
        defaultProps: {
          underline: 'hover',
        },
        styleOverrides: {
          root: {
            color: c.primaryMain,
            textDecorationColor: alpha(c.primaryMain, 0.44),
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            '&:hover': {
              backgroundColor: alpha(c.textPrimary, 0.05),
            },
            '&.Mui-selected': {
              '&:hover': {
                backgroundColor: alpha(c.textPrimary, 0.1),
              },
              backgroundColor: selected,
              color: c.textPrimary,
            },
            borderRadius: RADIUS.md,
            minHeight: 32,
          },
        },
      },
      MuiListItemIcon: {
        styleOverrides: {
          root: { minWidth: 28 },
        },
      },
      MuiMenu: {
        defaultProps: { slots: { transition: Fade }, transitionDuration: { enter: 150, exit: 100 } },
        styleOverrides: {
          list: { padding: 4 },
          paper: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: shadows[8],
          },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: {
            fontSize: 12,
            minHeight: 28,
            borderRadius: RADIUS.md,
            paddingLeft: 8,
            paddingRight: 8,
            '&.Mui-selected, &.Mui-selected:hover': { backgroundColor: selected },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          input: {
            boxSizing: 'border-box',
            height: 20,
            padding: '4px 8px',
          },
          notchedOutline: {
            border: 0,
          },
          root: {
            '& .MuiOutlinedInput-inputAdornedStart': {
              paddingLeft: 0,
            },
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          outlined: {
            borderColor: c.divider,
          },
          root: {
            backgroundColor: c.bgPaper,
            backgroundImage: 'none',
          },
          rounded: {
            borderRadius: RADIUS.lg,
          },
        },
      },
      MuiPopover: {
        defaultProps: { slots: { transition: Fade }, transitionDuration: { enter: 150, exit: 100 } },
        styleOverrides: {
          paper: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: shadows[8],
          },
        },
      },
      MuiRadio: {
        defaultProps: {
          icon: createElement(RadioGlyph),
          checkedIcon: createElement(RadioGlyph, { checked: true }),
        },
        styleOverrides: { root: { padding: 4 } },
      },
      MuiSelect: {
        styleOverrides: {
          icon: {
            color: c.textMuted,
          },
          select: {
            alignItems: 'center',
            display: 'flex',
            minHeight: 20,
            padding: '0 28px 0 8px',
          },
        },
      },
      MuiSkeleton: {
        styleOverrides: {
          root: { borderRadius: 4 },
        },
      },
      MuiSnackbarContent: {
        styleOverrides: {
          root: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: shadows[6],
            color: c.textPrimary,
            fontSize: 12,
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          root: {
            overflow: 'visible',
            '& .MuiSwitch-input': {
              height: 28,
              left: -12,
              top: '50%',
              transform: 'translateY(-50%)',
            },
            '&.MuiSwitch-sizeMedium': {
              '& .MuiSwitch-switchBase': {
                '&.Mui-checked': { transform: 'translateX(11.4px)' },
                '&.Mui-checked .MuiSwitch-input': { transform: 'translate(-11.4px, -50%)' },
                padding: 1.3,
              },
              '& .MuiSwitch-input': { width: 52 },
              '& .MuiSwitch-thumb': { height: 14, width: 14 },
              height: 16.6,
              padding: 0,
              width: 28,
            },
            '&.MuiSwitch-sizeSmall': {
              '& .MuiSwitch-switchBase': {
                '&.Mui-checked': { transform: 'translateX(10px)' },
                '&.Mui-checked .MuiSwitch-input': { transform: 'translate(-10px, -50%)' },
                padding: 1,
              },
              '& .MuiSwitch-input': { width: 48 },
              '& .MuiSwitch-thumb': { height: 12, width: 12 },
              height: 14,
              padding: 0,
              width: 24,
            },
          },
          switchBase: {
            '&.Mui-checked': {
              '& + .MuiSwitch-track': {
                backgroundColor: c.primaryMain,
                opacity: 1,
              },
              color: c.onAccent,
            },
            color: c.textPrimary,
            top: 0,
          },
          thumb: {
            boxShadow: 'none',
          },
          track: {
            backgroundColor: c.switchTrackOff,
            borderRadius: 10,
            boxSizing: 'border-box',
            height: '100%',
            opacity: 1,
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            '&.Mui-selected': {
              color: c.primaryMain,
            },
            color: c.textSecondary,
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: 0,
            lineHeight: 1.15,
            minHeight: 32,
            minWidth: 0,
            padding: '0 10px',
            textTransform: 'none',
          },
        },
      },
      MuiTable: {
        defaultProps: {
          size: 'small',
        },
      },
      MuiTableCell: {
        styleOverrides: {
          head: {
            color: c.textSecondary,
            fontWeight: 600,
          },
          root: {
            borderBottom: `1px solid ${c.divider}`,
            color: c.textPrimary,
            fontSize: 12,
            fontWeight: 400,
            lineHeight: 1.45,
            padding: '6px 10px',
          },
          stickyHeader: {
            backgroundColor: c.bgPaper,
          },
        },
      },
      MuiTableContainer: {
        styleOverrides: {
          root: {
            backgroundColor: c.bgPaper,
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.lg,
            boxShadow: 'none',
          },
        },
      },
      MuiTableRow: {
        styleOverrides: {
          root: {
            '&:last-child > td': {
              borderBottom: 0,
            },
            '&.MuiTableRow-hover:hover': {
              backgroundColor: selected,
            },
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          indicator: {
            backgroundColor: c.primaryMain,
            height: 2,
          },
          root: {
            borderBottom: `1px solid ${c.divider}`,
            minHeight: 32,
          },
        },
      },
      MuiToolbar: {
        styleOverrides: {
          root: {
            // Override MUI default sm+ minHeight: 64 so chrome matches PANEL_HEADER_HEIGHT.
            '@media (min-width:600px)': {
              minHeight: PANEL_HEADER_HEIGHT,
            },
            minHeight: PANEL_HEADER_HEIGHT,
            paddingLeft: 12,
            paddingRight: 12,
          },
        },
      },
      MuiTooltip: {
        defaultProps: { slots: { transition: Fade }, enterDelay: 100 },
        styleOverrides: {
          arrow: {
            color: c.bgPaper,
          },
          tooltip: {
            backgroundColor: alpha(c.bgPaper, 0.98),
            border: `1px solid ${c.divider}`,
            borderRadius: RADIUS.md,
            boxShadow: shadows[2],
            padding: '6px 10px',
            color: c.textPrimary,
            fontSize: 12,
          },
        },
      },
    },
    palette: {
      composerBackground: c.composerBackground,
      userMessageBackground: c.userMessageBackground,
      commandChip: {
        background: c.commandChipBackground,
        foreground: c.commandChipForeground,
      },
      action: {
        active: c.textPrimary,
        disabled: c.textMuted,
        disabledBackground: alpha(c.textMuted, 0.12),
        focus: selected,
        hover: alpha(c.textPrimary, 0.05),
        selected,
      },
      background: {
        default: c.bgDefault,
        paper: c.bgPaper,
      },
      divider: c.divider,
      error: {
        contrastText: c.onAccent,
        dark: c.errorDark,
        light: c.errorLight,
        main: c.errorMain,
      },
      info: {
        contrastText: c.onAccent,
        dark: c.infoDark,
        light: c.infoLight,
        main: c.infoMain,
      },
      mode: c.mode,
      primary: {
        contrastText: c.onAccent,
        dark: c.primaryDark,
        light: c.primaryLight,
        main: c.primaryMain,
      },
      secondary: {
        contrastText: c.shadcn.secondaryForeground,
        dark: c.secondaryDark,
        light: c.secondaryLight,
        main: c.secondaryMain,
      },
      success: {
        contrastText: c.onAccent,
        dark: c.successDark,
        light: c.successLight,
        main: c.successMain,
      },
      text: {
        disabled: c.textMuted,
        primary: c.textPrimary,
        secondary: c.textSecondary,
      },
      warning: {
        contrastText: c.onAccent,
        dark: c.warningDark,
        light: c.warningLight,
        main: c.warningMain,
      },
    },
    shadows,
    shape: {
      borderRadius: 8,
    },
    typography: {
      body1: {
        fontSize: px(16),
        fontWeight: 400,
        lineHeight: 1.45,
      },
      body2: {
        fontSize: px(14),
        fontWeight: 400,
        lineHeight: 1.45,
      },
      button: {
        fontSize: px(12),
        fontWeight: 500,
        letterSpacing: 0,
        lineHeight: 1.45,
        textTransform: 'none',
      },
      caption: {
        fontSize: px(12),
        fontWeight: 400,
        lineHeight: 1.35,
      },
      fontFamily: font.family,
      fontSize: font.sizePx,
      fontWeightMedium: 500,
      h1: {
        fontSize: px(24),
        fontWeight: 600,
        lineHeight: 1.25,
      },
      h2: {
        fontSize: px(20),
        fontWeight: 600,
        lineHeight: 1.3,
      },
      h3: {
        fontSize: px(18),
        fontWeight: 600,
        lineHeight: 1.35,
      },
      h4: {
        fontSize: px(16),
        fontWeight: 600,
        lineHeight: 1.45,
      },
      h5: {
        fontSize: px(14),
        fontWeight: 600,
        lineHeight: 1.4,
      },
      h6: {
        fontSize: px(12),
        fontWeight: 600,
        lineHeight: 1.4,
      },
      overline: {
        fontSize: px(10),
        fontWeight: 700,
        letterSpacing: '0.04em',
        lineHeight: 1.5,
        textTransform: 'uppercase',
      },
      subtitle1: {
        fontSize: px(16),
        fontWeight: 400,
        lineHeight: 1.4,
      },
      subtitle2: {
        fontSize: px(14),
        fontWeight: 600,
        lineHeight: 1.45,
      },
    },
  });
};

export const themes: Record<ThemeId, Theme> = Object.fromEntries(
  PALETTE_LIST.map(p => [p.id, createAppTheme(p.colors)]),
) as Record<ThemeId, Theme>;

/** Default (Dark) theme — prefer `themes[themeId]` when selecting. */
export const theme = themes['default-dark'];
