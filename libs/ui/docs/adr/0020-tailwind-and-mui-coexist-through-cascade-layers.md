# Tailwind and MUI coexist through cascade layers, without Preflight

> **Superseded by the MUI removal (#663).** MUI, Emotion, `createTheme`, `CssBaseline`, the `mui` layer and `StyledEngineProvider` are gone. `globals.css` now declares `@layer theme, base, components, utilities;` and imports Tailwind Preflight into `base`; Allotment stays unlayered. See [Behavior changes (#663)](#behavior-changes-and-compatibility-adjustments-663). The sections below are historical.

While MUI and shadcn render together (#631), both hosts load `src/styles/globals.css`, which declares `@layer theme, base, mui, components, utilities;` first. `ThemeShell` (rendered by `AppThemeProvider`) wraps MUI in `StyledEngineProvider enableCssLayer` so MUI and Emotion styles land in `mui`; Tailwind utilities (a later layer) override MUI when a component asks for it. Allotment's stylesheet is unlayered, so it outranks every layer.

**Preflight is omitted.** Only `tailwindcss/theme.css` and `utilities.css` are imported. Preflight's resets (buttons, headings, lists, borders, images) would rewrite MUI and Allotment markup. Revisit when MUI is removed. `@source` lists `libs/ui/src` (in `globals.css`) and each host's own source (its `index.css`), because Tailwind's automatic detection ignores workspace packages. Storybook (`tooling/storybook`) is a third consumer: it has its own `@source` in `.storybook/preview.css` and decorates stories with `ThemeShell`.

**Theme compatibility.** `globals.css` defines no color tokens, including the semantic `--destructive-foreground`, `--info`, `--success` and `--warning` (+ `-foreground`) roles: they are required `ThemeColors.shadcn` fields set by every theme. `ShadcnThemeBridge` in `ThemeShell` publishes the resolved semantic colors as shadcn variables on `<html>` and toggles `.dark`. MUI consumes the same resolved colors. A scoped `[data-slot='button']` base rule stands in for Preflight's button reset. Sidebar and chart tokens are unmapped until used.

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

- **Disclosure.** Work regions, segments, tool calls and handoff markers use Trace/Base UI collapsibles: the chevron sits after the label (was before), and height animates (respects `prefers-reduced-motion`). Work headers scroll with their content; collapsing a region no longer scrolls back to its header.
- **User message.** Uses Bubble (`muted`), still tinted by `palette.userMessageBackground` so the VS Code `chat.requestBackground` mapping is preserved. Agent messages use the borderless `ghost` Bubble.
- **Copy** control is the shadcn `IconTooltipButton`; text is still read at click time and written through the Host clipboard. Links stay `span role=link` (never `<a href>`).
- **Reset.** `trace-collapsible-trigger` joins the button reset; `trace-collapsible-content-inner`, `marker` and `bubble-content` get `border-style: solid`.
- **Markdown** keeps `react-markdown` and its MUI-`sx` prose styles; only link colour moved to Tailwind. Restyling prose is a follow-up.
- **Left on MUI** (own slices): elicitation summary, request error, session failure rows and the lineage blocks; the transcript root is a `ul` so their `li` stay valid.
- **Unverified live:** focus rings and the shimmer on running trace lines in both hosts.

## Behavior changes and compatibility adjustments (#658)

Pending interactions (permission, URL and form elicitation cards, the dock, the transcript summary and the playground tab) moved to shadcn. Form elicitation uses the `Questionnaire` from `@shadcn/react` 0.3.1.

- **Linear flow, no review step.** The tabbed form and its Review tab are gone. Multi-question forms run Previous / Skip / Next / Submit with a "Question N of M" progress line; a single question shows `Submit` only.
- **Auto-advance.** 200 ms after picking a single choice or a boolean, only when there is no "Other" text, no note and it is not the last question. Multi, text, number and secret never advance; the last question is always submitted explicitly. Navigating, typing, unmounting or clicking the already chosen row cancels a pending advance.
- **Boolean** is Yes/No radios (digits 1 and 2), storing a real boolean. It starts unanswered unless the schema has a `default`; a required boolean has no Skip and sends `false` only when the user picks No; an optional one is omitted from the response after Skip.
- **Optional questions must be skipped.** The primitive blocks Next/Submit on an unanswered optional item until Skip is pressed. The hint then reads "Answer or skip" (never "Required"); Skip on the last question submits.
- **Keyboard.** Digits pick choices (`shortcuts="numbers"`; shortcuts are a form `onKeyDown` that skips text inputs, so the Composer keeps its keys). Esc is card-scoped: in a text box it focuses the question, a second Esc cancels. Enter with focus on the question itself (the initial focus) acts as Next/Submit when the question is satisfied; the primitive ignores it there. A card with no supported field is focusable and Esc cancels it.
- **Cancel is an X** icon button in the card header; **Decline** is a ghost button beside the actions.
- **A Codex note without a selection** counts as an answer for a required choice, as before migration.
- **Spike findings (`@shadcn/react` 0.3.1).** `item`/`onItemChange` drive it controlled; controlled `checked`/`value` feed its answer status, and validity (`invalid`, `required`) is ours via `canAcceptElicitation`. The registry install overwrote `button.tsx` and `spinner.tsx` with formatting-only changes, which were reverted, and the theme CSS variables it added to `globals.css` were reverted (themes stay the single source, above).

## Behavior changes and compatibility adjustments (#663)

MUI is removed from both hosts, Storybook and the test setup.

- **Base styles.** Preflight is imported (layer `base`); `html`/`body` take `--background`/`--foreground`; the scoped `[data-slot]` reset stand-ins are deleted (only the `button[data-slot]` cursor rules remain). `CssBaseline` is gone.
- **Font.** MUI typography is gone. `ShadcnThemeBridge` publishes `--hoa-font-family` and `--hoa-font-size` from the effective theme (a Host theme's `font-family`/`font-size`, else Inter at 16px), and `body` reads them, so VS Code font matching stays live. Presets are unchanged.
- **Theme.** `createAppTheme`, `themes`, `theme`, `muiThemeOf` and the MUI `Palette` augmentation are deleted. `ThemeShell` takes `colors` + `font`. `userMessageBackground` is the `--user-message` variable (`bg-user-message`). Palettes and saved/unset defaults are untouched; `alpha`/`darken`/`lighten` for Host colors are now `theme/colorMath.ts` (unparseable colors pass through instead of throwing).
- **Removed.** The developer panel's "MUI playground" tab (a showcase of MUI components), `LucideMuiIcon`, `ControlGlyphs`, and the MUI geometry/focus tests (shadcn focus rings are covered by Base UI/shadcn defaults).
- **VS Code shell.** The inline `@layer` declaration and `body` rule in `sidebarViewProvider.ts` are deleted; `globals.css` owns them.
- **VS Code sidebar background.** The shell's `body { background: transparent }` is gone. `html`/`body` now paint `--background`, which in a Host theme is the sidebar color (`sideBar.background`, else `editor.background`), so the visible result matches; only a sidebar tint that VS Code applies _behind_ the webview (not exposed as a CSS variable) is no longer shown through.
- **First-paint font.** The paint bootstrap sets `--hoa-font-family`/`--hoa-font-size` to `var(--vscode-font-family)`/`var(--vscode-font-size)` when matching the VS Code theme, replacing the deleted shell `body` font rule, so there is no font flash before `ShadcnThemeBridge` mounts. `--user-message` is only used inside the transcript (after mount), so it is not bootstrapped.
- **Not restored.** The MUI playground only showcased MUI components (no app diagnostics). The MUI geometry/focus/switch tests asserted MUI theme overrides that no longer exist. `colorMath` targets VS Code's hex/`rgb()` values; other formats pass through unchanged by design.
