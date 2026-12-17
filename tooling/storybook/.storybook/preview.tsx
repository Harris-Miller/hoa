import './preview.css';
import { DEFAULT_DARK_THEME_ID, ShadcnThemeBridge, THEME_COLORS, THEME_IDS, THEME_LABELS, themes } from '@lib/ui';
import type { ThemeId } from '@lib/ui';
import { StyledEngineProvider, ThemeProvider } from '@mui/material/styles';
import type { Preview } from '@storybook/react-vite';

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'App theme',
      toolbar: {
        title: 'Theme',
        icon: 'paintbrush',
        dynamicTitle: true,
        items: THEME_IDS.map(id => ({ value: id, title: THEME_LABELS[id] })),
      },
    },
  },
  initialGlobals: { theme: DEFAULT_DARK_THEME_ID },
  decorators: [
    (Story, context) => {
      const id = context.globals.theme as ThemeId;
      return (
        // Mirrors AppThemeProvider minus the host atoms; `enableCssLayer` keeps MUI in the `mui` layer (ADR 0020).
        <StyledEngineProvider enableCssLayer>
          <ThemeProvider noSsr theme={themes[id]}>
            <ShadcnThemeBridge colors={THEME_COLORS[id]} />
            <Story />
          </ThemeProvider>
        </StyledEngineProvider>
      );
    },
  ],
};

export default preview;
