# Tailwind and MUI coexist through cascade layers, without Preflight

While MUI and shadcn render together (#631), both hosts load `src/styles/globals.css`, which declares `@layer theme, base, mui, components, utilities;` first. `AppThemeProvider` wraps MUI in `StyledEngineProvider enableCssLayer` so MUI and Emotion styles land in `mui`; Tailwind utilities (a later layer) override MUI when a component asks for it. Allotment's stylesheet is unlayered, so it outranks every layer.

**Preflight is omitted.** Only `tailwindcss/theme.css` and `utilities.css` are imported. Preflight's resets (buttons, headings, lists, borders, images) would rewrite MUI and Allotment markup. Revisit when MUI is removed. `@source` lists `libs/ui/src` (in `globals.css`) and each host's own source (its `index.css`), because Tailwind's automatic detection ignores workspace packages.

**Minimal theme compatibility (#651).** `globals.css` defines no color tokens (the preset's palette would bypass `themes.ts`). `ShadcnThemeBridge` in `AppThemeProvider` publishes the active MUI palette as the shadcn variables (`--background`, `--primary`, `--border`, ...) on `<html>` and toggles `.dark`, so the visible shadcn control follows the active theme and host (including VS Code's host theme). A scoped `[data-slot='button']` base rule stands in for Preflight's button reset. Sidebar/chart tokens are unmapped until used.

Deferred to issue #652: the full semantic bridge, palette migration and web fonts (the VS Code CSP has no `font-src`, so bundled web fonts would be blocked). The preset's `body`/`html` base rules are not copied, so MUI's `CssBaseline` keeps owning page background, text and font.

## Consequences

- shadcn elements lack Preflight's `button`/`box-sizing` resets; MUI's `CssBaseline` supplies `box-sizing`. Any visual gap is reported rather than patched into vendored components.
- CSP: Tailwind emits a static stylesheet (`main.css`, already allowed via `webview.cspSource`); no new CSP directives.
