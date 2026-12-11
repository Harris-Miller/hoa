# Tailwind and MUI coexist through cascade layers, without Preflight

While MUI and shadcn render together (#631), both hosts load `src/styles/globals.css`, which declares `@layer theme, base, mui, components, utilities;` first. `AppThemeProvider` wraps MUI in `StyledEngineProvider enableCssLayer` so MUI and Emotion styles land in `mui`; Tailwind utilities (a later layer) override MUI when a component asks for it. Allotment's stylesheet is unlayered, so it outranks every layer.

**Preflight is omitted.** Only `tailwindcss/theme.css` and `utilities.css` are imported. Preflight's resets (buttons, headings, lists, borders, images) would rewrite MUI and Allotment markup. Revisit when MUI is removed. `@source` lists `libs/ui/src` (in `globals.css`) and each host's own source (its `index.css`), because Tailwind's automatic detection ignores workspace packages.

**Minimal theme compatibility (#651).** `globals.css` defines no color tokens (the preset's palette would bypass `themes.ts`). `ShadcnThemeBridge` in `AppThemeProvider` publishes the active MUI palette as the shadcn variables (`--background`, `--primary`, `--border`, ...) on `<html>` and toggles `.dark`, so the visible shadcn control follows the active theme and host (including VS Code's host theme). A scoped `[data-slot='button']` base rule stands in for Preflight's button reset. Sidebar/chart tokens are unmapped until used.

Deferred to issue #652: the full semantic bridge, palette migration and web fonts (the VS Code CSP has no `font-src`, so bundled web fonts would be blocked). The preset's `body`/`html` base rules are not copied, so MUI's `CssBaseline` keeps owning page background, text and font.

## Consequences

- shadcn elements lack Preflight's `button`/`box-sizing` resets; MUI's `CssBaseline` supplies `box-sizing`. Any visual gap is reported rather than patched into vendored components.
- CSP: Tailwind emits a static stylesheet (`main.css`, already allowed via `webview.cspSource`); no new CSP directives.

## Behavior changes and compatibility adjustments (#651)

Reported against the shadcn defaults and the prior MUI-only rendering:

- **MUI now renders in the `mui` layer.** Unlayered CSS beats every layer regardless of specificity, so any unlayered rule that previously lost to a later Emotion style now wins. Layered Tailwind utilities beat MUI on purpose.
- **VS Code `body`.** `sidebarViewProvider.ts` `shellStyles` was unlayered and would now beat the layered `CssBaseline` `body` rule (changing background and font size). Its `body` rule now sits in `@layer base` (layer order declared first in the same `<style>`), so `CssBaseline` still wins as before. Verify live.
- **Allotment.** Its stylesheet is unlayered, so it outranks MUI-layer `sx` rules that target its internal classes. `allotmentSashSx` sets custom properties on an ancestor and is unaffected; a direct `& .split-view-...` override would lose.
- **No Preflight.** shadcn controls lack its element resets; the scoped `[data-slot='button']` rule is the only compensation (see above). Other shadcn components may need a similar scoped reset when adopted.
- **Accessibility.** The shadcn button keeps Base UI focus and disabled semantics (`disabled` is asserted in `HubTab.test.tsx`); focus-ring appearance is unverified until live.
- **Host compatibility.** No new CSP directive; web fonts are excluded (no `font-src` in the VS Code CSP).

## Verification status

Done: `pnpm run local-ci`, both Vite builds, the built CSS contains the layer declaration and button reset and no Preflight.
Not done (needs a live host): visual check of MUI and shadcn controls, focus ring, Allotment drag and persistence, the VS Code `body` layering, CSP errors in the webview console. shadcn.io `--dry-run` also not done (needs an account token, ADR 0019).
