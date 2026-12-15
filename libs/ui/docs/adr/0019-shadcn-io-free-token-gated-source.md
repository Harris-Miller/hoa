# shadcn.io is the only source of copied components

shadcn.io is an independent registry (not shadcn/ui) of shadcn-style components, blocks and hooks. Verified 2026-12-11 from its `llms.txt`, `/license`, `/pricing` and `/terms` pages:

- **Account:** the registry URL (`https://www.shadcn.io/r/{name}.json`) rejects unauthenticated requests. A free account (Google or GitHub) provides a token (dashboard → account), sent as `Authorization: Bearer ${SHADCNIO_TOKEN}`. `components.json` registers `@shadcnio` that way; the token lives in a gitignored `.env.local`, never in git. Without the variable the CLI refuses to run; with a bad token it prints `Unauthorized`. The account now exists (token in the gitignored `libs/ui/.env.local`), so shadcn.io dry-runs can be run.
- **License:** free components, utilities and hooks are described in its Terms as open source: personal and commercial use, modification and redistribution allowed, attribution appreciated but not required. The `/license` page covers **Pro only** (blocks, premium templates, MCP server, premium animated pieces): Individual is non-commercial; Team and Organization allow commercial use; no redistribution. It says nothing about private repositories. Open-source templates carry their own licenses.
- **Decision:** install every copied component from shadcn.io (`@shadcnio/*`, https://www.shadcn.io), never from official shadcn/ui, so the #631 slices stay consistent with each other. Official shadcn/ui is not a fallback: shadcn.io has an installable item for every official component except the `form`, `data-table` and `typography` guides (checked 2026-12-14), which are patterns, not components. If an item is missing, build a HOA composition in `src/ui/hoa/components/` instead. Use free items only. No Pro, no MCP server. Install the `@shadcnio/*` Base UI variant (default), never `radix/`, `aria/`, `ark/` or `ui-sdk/`. Check each item's own license/dependencies before copying.

## Source directories (component origin)

All copied components (from shadcn.io) live flat in `src/ui/`, one file per component; `src/ui/hoa/` holds HOA-authored compositions and utilities. Origin is not encoded in the path (flattened in #654). HOA can edit copied components, and Oxlint and Oxfmt check them alongside the rest of the repository.

## Registry workflow

1. `pnpm --filter=@lib/ui exec shadcn add <item> --dry-run` (add `--view` for contents, `--diff` for changes). It prints file destinations and dependencies; nothing is written.
   1a. Always install `@shadcnio/<item>`, never the unprefixed official item.
2. Confirm destinations are under `src/ui/` and that no file already exists elsewhere (avoid duplicates). Observed 2026-12-11: `button`, `dropdown-menu`, `select` → `src/ui/shadcn/*.tsx`, dep `cn`; `sonner` → `sonner.tsx`, deps `sonner` and `next-themes` (a Next.js-oriented theme hook; handle when Sonner is adopted).
3. **Overwrites:** installs land in `src/ui/` (the `components.json` aliases), so a `@shadcnio/*` item overwrites an existing file of the same name, including its dependencies (e.g. the shadcn.io `dialog` rewrites `button`). Run `--dry-run` first, commit or stash before installing, and review `git diff` for HOA-local edits to keep. Aliases: `#ui/*` resolves `.tsx` components, `#ui/hoa/components/*` resolves `.tsx` HOA components, and `#ui/hoa/*` resolves `.ts` utilities and hooks (e.g. `cn`).
4. Add missing dependencies via the pnpm catalog and `pnpm i`; never edit the lockfile.
5. Verify imports (`#ui/*`, `#ui/hoa/*` resolve through `libs/ui/package.json` `imports`) with `pnpm --filter=@lib/ui run typecheck`.

## Applied in #654

- Swapped to the shadcn.io versions: `alert`, `checkbox`, `dialog`, `label`, `spinner`, `tabs`, `toggle`, `toggle-group`, `tooltip`. Installs overwrite the official file in place.
- `preview-frame.tsx` (a dependency of the shadcn.io dialog) lives in `src/ui/hoa/components/`.
- New dependency `tailwind-variants` (pnpm catalog), used by the shadcn.io variants.
- Local edits: the previous `z-[1400]` on dialog and tooltip is kept so they stay above the MUI startup modal, and the files were adjusted to pass Oxlint (hoisting, memoized context values, explicit boolean checks).
- The `warning`, `success`, `info` and `destructive-foreground` tokens (needed by the shadcn.io alert variants) are CSS-only in `src/styles/globals.css`. They are not in `ThemeColors`/`Palette`, with the same values for every palette. This is a known deviation from the single-source theme rule.
- Also swapped to the shadcn.io versions: `button`, `input`, `select`, `sheet`, `switch`, `textarea`. The official copies (including the pilot-customized button) were deleted, and `src/ui/shadcn/` and `src/ui/shadcn-io/` no longer exist: components are flat in `src/ui/` (`#ui/*`).
- Adjustments: the vendored files were reordered, memoized and given explicit boolean checks to pass Oxlint (behavior unchanged). The shadcn.io button keeps `data-slot="button"`, so the scoped Preflight stand-in in `globals.css` still applies. Its sizes are larger than the pilot's (`default`/`md` is `h-8`, previously `h-7`; `icon` is `size-8`, previously `size-7`), and `default`/`icon` are kept as aliases of `md`/`icon-md`. `z-[1400]` was not added to Select or Sheet: they only render on the settings route, never over a MUI modal. Add it if that changes.
