/** Blocking startup script. The paint cache is only a hint; loaded User settings remain authoritative. */
export const paintBootstrapScript = `(() => {
  try {
    const cached = JSON.parse(localStorage.getItem('hoa-desktop-theme') || 'null');
    if (!cached || typeof cached !== 'object') return;
    const kind = document.body && document.body.dataset.vscodeThemeKind;
    const host = typeof kind === 'string';
    const dark = host ? kind !== 'vscode-light' && kind !== 'vscode-high-contrast-light' :
      cached.paintedSlot === 'dark' || (cached.paintedSlot !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const colors = dark ? cached.darkColors : cached.lightColors;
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
