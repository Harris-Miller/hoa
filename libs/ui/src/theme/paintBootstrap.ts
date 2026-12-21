import { HOA_FONT_VARIABLES, SHADCN_CSS_VARIABLES } from './shadcnCssVariables.ts';
import { HOSTED_PRESET_THEME_FONT } from './themes.ts';

/** Blocking startup script. The paint cache is only a hint; loaded User settings remain authoritative. */
export const makePaintBootstrapScript = (legacyColorsJson = '{}'): string => `(() => {
  try {
    const legacyColors = ${legacyColorsJson};
    let raw = null;
    try { raw = localStorage.getItem('hoa-desktop-theme'); } catch {}
    let cached;
    try { cached = JSON.parse(raw || '{}'); } catch { cached = { theme: raw }; }
    if (!cached || typeof cached !== 'object') cached = {};
    const legacyId = cached.theme === 'original' ? 'default-dark' : cached.theme;
    const legacy = typeof legacyId === 'string' ? legacyColors[legacyId] : undefined;
    const kind = document.body && document.body.dataset.vscodeThemeKind;
    const host = typeof kind === 'string';
    const slot = cached.paintedSlot || (legacy && legacy.mode) || 'system';
    const dark = host ? kind !== 'vscode-light' && kind !== 'vscode-high-contrast-light' :
      slot === 'dark' || (slot !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const paletteId = dark ? (cached.darkTheme || (legacy && legacy.mode === 'dark' && legacyId) || 'default-dark') :
      (cached.lightTheme || (legacy && legacy.mode === 'light' && legacyId) || 'default-light');
    const palette = legacyColors[paletteId];
    const fallback = legacyColors[dark ? 'default-dark' : 'default-light'];
    const colors = palette && palette.mode === (dark ? 'dark' : 'light') ? palette.shadcn : fallback && fallback.shadcn;
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    if (host && cached.matchVscodeTheme !== false) {
      const style = getComputedStyle(root);
      const background = style.getPropertyValue('--vscode-sideBar-background').trim() || style.getPropertyValue('--vscode-editor-background').trim();
      if (background && CSS.supports('color', background)) root.style.backgroundColor = background;
      root.style.setProperty('${HOA_FONT_VARIABLES.family}', 'var(--vscode-font-family)');
      root.style.setProperty('${HOA_FONT_VARIABLES.size}', 'var(--vscode-font-size)');
      for (const variable of ${JSON.stringify([HOA_FONT_VARIABLES.chatSize, HOA_FONT_VARIABLES.chatSizeNarrow, HOA_FONT_VARIABLES.composerSize, HOA_FONT_VARIABLES.composerSizeNarrow])}) {
        root.style.setProperty(variable, 'var(--vscode-editor-font-size, var(--vscode-font-size))');
      }
      root.style.setProperty('${HOA_FONT_VARIABLES.mono}', 'var(--vscode-editor-font-family)');
      return;
    }
    if (host) {
      root.style.setProperty('${HOA_FONT_VARIABLES.chatSize}', '${HOSTED_PRESET_THEME_FONT.chatSizePx}px');
      root.style.setProperty('${HOA_FONT_VARIABLES.chatSizeNarrow}', '${HOSTED_PRESET_THEME_FONT.chatNarrowSizePx}px');
      root.style.setProperty('${HOA_FONT_VARIABLES.composerSize}', '${HOSTED_PRESET_THEME_FONT.composerSizePx}px');
      root.style.setProperty('${HOA_FONT_VARIABLES.composerSizeNarrow}', '${HOSTED_PRESET_THEME_FONT.composerNarrowSizePx}px');
    }
    if (!colors || typeof colors !== 'object') return;
    for (const [key, variable] of Object.entries(${JSON.stringify(SHADCN_CSS_VARIABLES)})) {
      const value = colors[key];
      if (typeof value === 'string' && CSS.supports('color', value)) root.style.setProperty(variable, value);
    }
    if (typeof colors.background === 'string' && CSS.supports('color', colors.background)) root.style.backgroundColor = colors.background;
  } catch {}
})();`;
