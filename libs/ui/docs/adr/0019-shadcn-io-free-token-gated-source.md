# shadcn.io is the only source of copied components

shadcn.io is an independent registry (not shadcn/ui) of shadcn-style components, blocks and hooks. Verified 2026-12-11 from its `llms.txt`, `/license`, `/pricing` and `/terms` pages:

- **Account:** the registry URL (`https://www.shadcn.io/r/{name}.json`) rejects unauthenticated requests. A free account (Google or GitHub) provides a token (dashboard → account), sent as `Authorization: Bearer ${SHADCNIO_TOKEN}`. `components.json` registers `@shadcnio` that way; the token lives in a gitignored `.env.local`, never in git. Without the variable the CLI refuses to run; with a bad token it prints `Unauthorized`. The account now exists (token in the gitignored `libs/ui/.env.local`), so shadcn.io dry-runs can be run.
- **License:** free components, utilities and hooks are described in its Terms as open source: personal and commercial use, modification and redistribution allowed, attribution appreciated but not required. The `/license` page covers **Pro only** (blocks, premium templates, MCP server, premium animated pieces): Individual is non-commercial; Team and Organization allow commercial use; no redistribution. It says nothing about private repositories. Open-source templates carry their own licenses.
- **Decision:** install every copied component from shadcn.io (`@shadcnio/*`, https://www.shadcn.io), never from official shadcn/ui, so the #631 slices stay consistent with each other. Official shadcn/ui is not a fallback: shadcn.io has an installable item for every official component except the `form`, `data-table` and `typography` guides (checked 2026-12-14), which are patterns, not components. If an item is missing, build a HOA composition in `src/components/` instead. Use free items only. No Pro, no MCP server. Install the `@shadcnio/*` Base UI variant (default), never `radix/`, `aria/`, `ark/` or `ui-sdk/`. Check each item's own license/dependencies before copying.

## Source directories (component origin)

All copied components (from shadcn.io) live flat in `src/ui/`, one file per component; HOA-authored compositions live in `src/components/` and utilities in `src/ui/hoa/`. Origin is not encoded in the path (flattened in #654). HOA can edit copied components, and Oxlint and Oxfmt check them alongside the rest of the repository.

The Fast Refresh lint rule (`react/only-export-components`) permits primitive constants alongside component exports with `allowConstantExport: true`. Shared helpers such as `badgeVariants`, `buttonVariants` and `toggleVariants` live in `src/ui/*-variants.tsx`. Variants used only by their own component stay private to that module.

## Registry workflow

1. `pnpm --filter=@lib/ui exec shadcn add <item> --dry-run` (add `--view` for contents, `--diff` for changes). It prints file destinations and dependencies; nothing is written.
   1a. Always install `@shadcnio/<item>`, never the unprefixed official item.
2. Confirm destinations are under `src/ui/` and that no file already exists elsewhere (avoid duplicates). Observed 2026-12-11: `button`, `dropdown-menu`, `select` → `src/ui/shadcn/*.tsx`, dep `cn`; `sonner` → `sonner.tsx`, deps `sonner` and `next-themes` (a Next.js-oriented theme hook; handle when Sonner is adopted).
3. **Overwrites:** installs land in `src/ui/` (the `components.json` aliases), so a `@shadcnio/*` item overwrites an existing file of the same name, including its dependencies (e.g. the shadcn.io `dialog` rewrites `button`). Run `--dry-run` first, commit or stash before installing, and review `git diff` for HOA-local edits to keep. Aliases: `#ui/*` resolves `.tsx` components and variant-only modules (e.g. `#ui/button-variants`), and `#ui/hoa/*` resolves `.ts` utilities and hooks (e.g. `cn`).
4. Add missing dependencies via the pnpm catalog and `pnpm i`; never edit the lockfile.
5. Verify imports (`#ui/*`, `#ui/hoa/*` resolve through `libs/ui/package.json` `imports`) with `pnpm --filter=@lib/ui run typecheck`.

## Applied in #654

- Swapped to the shadcn.io versions: `alert`, `checkbox`, `dialog`, `label`, `spinner`, `tabs`, `toggle`, `toggle-group`, `tooltip`. Installs overwrite the official file in place.
- `preview-frame.tsx` (a dependency of the shadcn.io dialog) lives in `src/components/` (it is HOA-authored composition support, not a copied component).
- New dependency `tailwind-variants` (pnpm catalog), used by the shadcn.io variants.
- Local edits: overlays use shadcn's stock `z-50` (no MUI to stack against; a popup opened from a dialog mounts later and stacks above it), and the files were adjusted to pass Oxlint (hoisting, memoized context values, explicit boolean checks).
- The `warning`, `success`, `info` and `destructive-foreground` tokens used by alert variants come from each theme through `ShadcnThemeBridge` (ADR 0021).
- Also swapped to the shadcn.io versions: `button`, `input`, `select`, `sheet`, `switch`, `textarea`. The official copies (including the pilot-customized button) were deleted, and `src/ui/shadcn/` and `src/ui/shadcn-io/` no longer exist: components are flat in `src/ui/` (`#ui/*`).
- Adjustments: the vendored files were reordered, memoized and given explicit boolean checks to pass Oxlint (behavior unchanged). The shadcn.io button keeps `data-slot="button"`, so the scoped Preflight stand-in in `globals.css` still applies. Its sizes are larger than the pilot's (`default`/`md` is `h-8`, previously `h-7`; `icon` is `size-8`, previously `size-7`), and `default`/`icon` are kept as aliases of `md`/`icon-md`. Sheet has no `z-[1400]` (it only renders on the settings route).

## Applied in #657 (transcript)

- Installed from shadcn.io (dry-run first): `message`, `bubble`, `marker`, `trace`. `trace` overwrote `collapsible.tsx` (adds animated height, `keepMounted` by default and `CollapsibleIndicator`; the one other user, `NavSection`, now passes `keepMounted={false}` to keep unmounting closed sections). Reasoning, Tool, Plan and Subagent are Trace compositions, built in `components/sessionChat/transcript/` (no separate install).
- **Not adopted, with evidence** (`--dry-run --diff`, 2026-12-16):
  - `message-scroller`: needs the new `@shadcn/react` dependency and direct `MessageScrollerItem` rows. Integrating its anchoring with Work regions, lineage blocks and the permission card needs further evaluation. `useTranscriptScroll` (pin until the user scrolls up) is kept; there is no jump-to-latest control.
  - `attachment`: cannot cover `TranscriptImageTile` (host `file://` thumbnail hydration, lightbox fallback, `openChatLink`).
  - `code-block` as installed (and `tool`/`subagent`, which only pull it in): `@tanstack/highlight` plus 86 CSS variables. Its `button.tsx`/`spinner.tsx` overwrites were formatting-only. Superseded below.
- **Code Block, trimmed** (reverses the `code-block` non-adoption above, once tool output moved to the Reasoning/Tool/Terminal patterns): `src/ui/code-block.tsx` is hand-copied from `@shadcnio/base/code-block` (the CLI hung in a non-interactive shell) and keeps only `CodeBlock` and `CodeBlockContent`. Header, actions, copy button, footer, line numbers and the highlighter (`@tanstack/highlight`, 86 CSS variables) are left out, so tool commands and results render as plain text; add them from the registry when needed. It needs the `scroll-fade-x`/`scroll-fade-y` utilities from `@shadcnio/scroll-fade`, which sit in `globals.css`. `tool`, `terminal` and `reasoning` are metadata-only registry items (Trace, plus Code Block for the first two), so there is nothing to install for them.
- Closed Trace content is unmounted (`keepMounted={false}`) at every transcript call site, so collapsed tool results and Work regions cost nothing in long histories.

## Applied in #658 (pending interactions)

- Installed from shadcn.io: `questionnaire`, `item` and `separator`. `questionnaire` adds the `@shadcn/react` dependency (pnpm catalog), adopted for its headless `Questionnaire` primitives (the shadcn.io wrapper sits in `src/ui/questionnaire.tsx`). The `button.tsx`/`spinner.tsx` overwrites were formatting-only and reverted, as were the theme CSS variables the install adds.
- **Not adopted:** `message-scroller` from `@shadcn/react` stays out (see #657).

## Applied in #662 (developer panel)

- `badge` is the shadcn.io `@shadcnio/badge` item (`tailwind-variants`, adds `info`/`success`/`warning` variants plus `size`/`pill`), replacing an earlier copy of the official shadcn/ui badge. Default text is `text-xs` (was `0.625rem`) and the radius `rounded-4xl` (still a pill at `h-5`).
