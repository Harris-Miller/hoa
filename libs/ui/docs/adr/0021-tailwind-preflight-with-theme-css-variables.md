# Tailwind with Preflight; themes publish semantic colors as CSS variables

Both hosts load `src/styles/globals.css`, which declares `@layer theme, base, components, utilities;`, imports Tailwind Preflight into `base` and leaves Allotment's stylesheet unlayered so it outranks every layer. `@source` lists `libs/ui/src` there and each host's own source in its `index.css`, because Tailwind's automatic detection ignores workspace packages.

Every theme (palettes, Catppuccin flavors, VS Code Host) sets the full, required `ThemeColors.shadcn` set explicitly. `ShadcnThemeBridge` publishes it as CSS variables on `<html>`, toggles `.dark`, and publishes the font as `--hoa-font-family` / `--hoa-font-size` (a Host theme's font, else Inter at 16px), which `body` reads so VS Code font matching stays live. Components use Tailwind semantic classes (`bg-background`, `text-muted-foreground`). HOA-only surfaces (composer, command chip, user message) are separate `ThemeColors` fields published next to them.

## Considered Options

- **MUI and Tailwind coexisting through cascade layers, without Preflight** (#651–#657). Dropped when MUI, Emotion, `createTheme` and `CssBaseline` were removed (#663): the `mui` layer, `StyledEngineProvider`, the scoped `[data-slot]` reset stand-ins and the MUI-shaped flat palette (`bgDefault`, `primaryMain`, …) that `withShadcnColors` derived the shadcn set from all went with it.
- **Deriving shadcn tokens from a smaller set in the bridge.** Rejected: a derived default hides a missing token and lets call sites diverge from the theme.

## Consequences

- CSP: Tailwind emits one static stylesheet (`main.css`, already allowed via `webview.cspSource`); no new directives.
- The VS Code sidebar tint that VS Code paints behind the webview is no longer shown through, because `html`/`body` now paint `--background`.
- A new themed color is a required field on `ThemeColors`, set in every theme and mapped in `shadcnCssVariables.ts` and the `globals.css` `@theme` block.
