import './preview.css';
import { DEFAULT_DARK_THEME_ID, THEME_COLORS, THEME_IDS, THEME_LABELS, themes, ThemeShell } from '@lib/ui';
import type { ThemeId } from '@lib/ui';
import CssBaseline from '@mui/material/CssBaseline';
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
        <ThemeShell colors={THEME_COLORS[id]} theme={themes[id]}>
          <CssBaseline />
          <Story />
        </ThemeShell>
      );
    },
  ],
};

export default preview;
