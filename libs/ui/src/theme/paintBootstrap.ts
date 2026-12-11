/** Blocking startup script. The paint cache is only a hint; loaded User settings remain authoritative. */
export const makePaintBootstrapScript = (legacyColorsJson = '{}'): string => `(() => {
  try {
    const legacyColors = ${legacyColorsJson};
    const raw = localStorage.getItem('hoa-desktop-theme');
    let cached;
    try { cached = JSON.parse(raw || 'null'); } catch { cached = { theme: raw }; }
    if (!cached || typeof cached !== 'object') return;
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
    const colors = (dark ? cached.darkColors : cached.lightColors) ||
      (palette && palette.mode === (dark ? 'dark' : 'light') ? palette.shadcn : fallback && fallback.shadcn);
    const root = document.documentElement;
    root.classList.toggle('dark', dark);
    if (host && cached.matchVscodeTheme !== false) {
      const style = getComputedStyle(root);
      const background = style.getPropertyValue('--vscode-sideBar-background').trim() || style.getPropertyValue('--vscode-editor-background').trim();
      if (background && CSS.supports('color', background)) root.style.backgroundColor = background;
      return;
    }
    if (!colors || typeof colors !== 'object') return;
    for (const [key, variable] of Object.entries({background:'--background',foreground:'--foreground',card:'--card',cardForeground:'--card-foreground',popover:'--popover',popoverForeground:'--popover-foreground',primary:'--primary',primaryForeground:'--primary-foreground',secondary:'--secondary',secondaryForeground:'--secondary-foreground',muted:'--muted',mutedForeground:'--muted-foreground',accent:'--accent',accentForeground:'--accent-foreground',destructive:'--destructive',border:'--border',input:'--input',ring:'--ring'})) {
      const value = colors[key];
      if (typeof value === 'string' && CSS.supports('color', value)) root.style.setProperty(variable, value);
    }
    if (typeof colors.background === 'string' && CSS.supports('color', colors.background)) root.style.backgroundColor = colors.background;
  } catch {}
})();`;
