import './preview.css';
// Subpath imports on purpose: the `@lib/ui` barrel loads Atoms that need a bound host runtime.
import { DEFAULT_DARK_THEME_ID } from '@lib/ui/theme-id';
import { ThemeShell } from '@lib/ui/theme-shell';
import { THEME_COLORS, THEME_IDS, THEME_LABELS, themes } from '@lib/ui/themes';
import type { ThemeId } from '@lib/ui/themes';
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
