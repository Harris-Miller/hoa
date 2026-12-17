# Tailwind and MUI coexist through cascade layers, without Preflight

While MUI and shadcn render together (#631), both hosts load `src/styles/globals.css`, which declares `@layer theme, base, mui, components, utilities;` first. `AppThemeProvider` wraps MUI in `StyledEngineProvider enableCssLayer` so MUI and Emotion styles land in `mui`; Tailwind utilities (a later layer) override MUI when a component asks for it. Allotment's stylesheet is unlayered, so it outranks every layer.

**Preflight is omitted.** Only `tailwindcss/theme.css` and `utilities.css` are imported. Preflight's resets (buttons, headings, lists, borders, images) would rewrite MUI and Allotment markup. Revisit when MUI is removed. `@source` lists `libs/ui/src` (in `globals.css`) and each host's own source (its `index.css`), because Tailwind's automatic detection ignores workspace packages.

**Theme compatibility.** `globals.css` defines no color tokens, including the semantic `--destructive-foreground`, `--info`, `--success` and `--warning` (+ `-foreground`) roles: they are required `ThemeColors.shadcn` fields set by every theme. `ShadcnThemeBridge` in `AppThemeProvider` publishes the resolved semantic colors as shadcn variables on `<html>` and toggles `.dark`. MUI consumes the same resolved colors. A scoped `[data-slot='button']` base rule stands in for Preflight's button reset. Sidebar and chart tokens are unmapped until used.

The preset's `body`/`html` base rules are not copied, so MUI's `CssBaseline` keeps owning page background, text and font. The VS Code CSP permits the bundled Inter font. The source geometry comparison and remaining host checks are recorded in [the geometry audit](../theme-geometry-audit.md).

## Consequences

- shadcn elements lack Preflight's `button`/`box-sizing` resets; MUI's `CssBaseline` supplies `box-sizing`.
- CSP: Tailwind emits a static stylesheet (`main.css`, already allowed via `webview.cspSource`); no new CSP directives.

## Behavior changes and compatibility adjustments (#651)

Reported against the shadcn defaults and the prior MUI-only rendering:

- **MUI now renders in the `mui` layer.** Unlayered CSS beats every layer regardless of specificity, so any unlayered rule that previously lost to a later Emotion style now wins. Layered Tailwind utilities beat MUI on purpose.
- **VS Code `body`.** `sidebarViewProvider.ts` `shellStyles` was unlayered and would now beat the layered `CssBaseline` `body` rule (changing background and font size). Its `body` rule now sits in `@layer base` (layer order declared first in the same `<style>`), so `CssBaseline` still wins as before. Verify live.
- **Allotment.** Its stylesheet is unlayered, so it outranks MUI-layer `sx` rules that target its internal classes. `allotmentSashSx` sets custom properties on an ancestor and is unaffected; a direct `& .split-view-...` override would lose.
- **No Preflight.** shadcn controls lack its element resets; scoped `[data-slot=…]` rules in `globals.css` compensate (see above). #655 extended them: the button reset also covers `toggle`, `tooltip-trigger`, `dropdown-menu-trigger`, `collapsible-trigger` and `dialog-close` (a Base UI trigger's `data-slot` replaces the one of the Button/Toggle it renders as); `checkbox` and `dialog-footer` get `border-style: solid`; and `cursor: pointer` now applies to any `button[data-slot]`, not only `[data-slot='button']`. Other shadcn components may need a similar scoped reset when adopted.
- **Accessibility.** The shadcn button keeps Base UI focus and disabled semantics (`disabled` is asserted in `HubTab.test.tsx`); focus-ring appearance is unverified until live.
- **Host compatibility.** The VS Code CSP allows bundled font data and the webview's font resources.
- **Overlay stacking (#656).** MUI `theme.zIndex` is `modal: 1450`, `snackbar: 1550`, `tooltip: 1600` so MUI modals (pickers, config menus) render above Base UI dialogs (`z-[1400]`). Base UI popups opened from a dialog (tooltip, popover, dropdown menu, select) are `z-[1500]`. Parent Base UI dialogs hide (`open={false}`) while a separate MUI/host picker is up; form state lives outside the dialog. On return, focus lands on the dialog's first tabbable element, not the control that opened the picker.
- **Further scoped resets (#656).** The button reset also covers `toggle-group-item` and `popover-trigger`; `dialog-footer` border reset; dialogs that can outgrow the viewport add `max-h-[calc(100svh-2rem)] overflow-y-auto` to `DialogContent`.

## Verification status

Done: `pnpm run local-ci`, both Vite builds, the built CSS contains the layer declaration and button reset and no Preflight.
Not done (needs a live host): visual check of MUI and shadcn controls, focus ring, Allotment drag and persistence, the VS Code `body` layering, CSP errors in the webview console. shadcn.io `--dry-run` also not done (needs an account token, ADR 0019).

## Behavior changes and compatibility adjustments (#657)

- **Disclosure.** Work regions, segments, tool calls and handoff markers use Trace/Base UI collapsibles: the chevron sits after the label (was before), and height animates (respects `prefers-reduced-motion`). The sticky open Work header and scroll-back-on-collapse are kept.
- **User message.** Uses Bubble (`muted`), still tinted by `palette.userMessageBackground` so the VS Code `chat.requestBackground` mapping is preserved. Agent messages use the borderless `ghost` Bubble.
- **Copy** control is the shadcn `IconTooltipButton`; text is still read at click time and written through the Host clipboard. Links stay `span role=link` (never `<a href>`).
- **Reset.** `trace-collapsible-trigger` joins the button reset; `trace-collapsible-content-inner`, `marker` and `bubble-content` get `border-style: solid`.
- **Markdown** keeps `react-markdown` and its MUI-`sx` prose styles; only link colour moved to Tailwind. Restyling prose is a follow-up.
- **Left on MUI** (own slices): elicitation summary, request error, session failure rows and the lineage blocks; the transcript root is a `ul` so their `li` stay valid.
- **Unverified live:** focus rings and the shimmer on running trace lines in both hosts; sticky header on a real scroll.
