# shadcn.io is the preferred, free-items-only source of components

shadcn.io is an independent registry (not shadcn/ui) of shadcn-style components, blocks and hooks. Verified 2026-12-11 from its `llms.txt`, `/license`, `/pricing` and `/terms` pages:

- **Account:** the registry URL (`https://www.shadcn.io/r/{name}.json`) rejects unauthenticated requests. A free account (Google or GitHub) provides a token (dashboard → account), sent as `Authorization: Bearer ${SHADCNIO_TOKEN}`. `components.json` registers `@shadcnio` that way; the token lives in a gitignored `.env.local`, never in git. Without the variable the CLI refuses to run; with a bad token it prints `Unauthorized`. The account now exists (token in the gitignored `libs/ui/.env.local`), so shadcn.io dry-runs can be run.
- **License:** free components, utilities and hooks are described in its Terms as open source: personal and commercial use, modification and redistribution allowed, attribution appreciated but not required. The `/license` page covers **Pro only** (blocks, premium templates, MCP server, premium animated pieces): Individual is non-commercial; Team and Organization allow commercial use; no redistribution. It says nothing about private repositories. Open-source templates carry their own licenses.
- **Decision:** prefer a free shadcn.io item over the official shadcn/ui one whenever shadcn.io offers the Base UI variant, so the #631 slices stay consistent with each other. Fall back to official shadcn/ui (ADR 0018) when shadcn.io has no free Base UI item. Use free items only. No Pro, no MCP server. Install the `@shadcnio/*` Base UI variant (default), never `radix/`, `aria/`, `ark/` or `ui-sdk/`. Check each item's own license/dependencies before copying.

## Source directories (component origin)

`src/ui/shadcn/` (official shadcn), `src/ui/shadcn-io/` (shadcn.io) and `src/ui/hoa/` (HOA-authored compositions) never share a file. HOA can edit copied components, and Oxlint and Oxfmt check them alongside the rest of the repository.

## Registry workflow

1. `pnpm --filter=@lib/ui exec shadcn add <item> --dry-run` (add `--view` for contents, `--diff` for changes). It prints file destinations and dependencies; nothing is written.
   1a. Check shadcn.io first; use the official item only when no free Base UI variant exists.
2. Confirm destinations are under `src/ui/shadcn/` and that no file already exists elsewhere (avoid duplicates). Observed 2026-12-11: `button`, `dropdown-menu`, `select` → `src/ui/shadcn/*.tsx`, dep `cn`; `sonner` → `sonner.tsx`, deps `sonner` and `next-themes` (a Next.js-oriented theme hook; handle when Sonner is adopted).
3. **Limitation:** `--path` does not change the destination for component items, so a `@shadcnio/*` item would land in `src/ui/shadcn/`, possibly clobbering an official file of the same name. Safe workflow: `--dry-run` first and stop if it reports `overwrite`; if the name is free, commit or stash first, install, move the new file to `src/ui/shadcn-io/` and fix its imports. Never install over an existing official file. Aliases: `#ui/shadcn/*` and `#ui/shadcn-io/*` resolve `.tsx` components, `#ui/hoa/components/*` resolves `.tsx` HOA components, and `#ui/hoa/*` resolves `.ts` utilities and hooks (e.g. `cn`).
4. Add missing dependencies via the pnpm catalog and `pnpm i`; never edit the lockfile.
5. Verify imports (`#ui/shadcn/*`, `#ui/shadcn-io/*`, `#ui/hoa/*` resolve through `libs/ui/package.json` `imports`) with `pnpm --filter=@lib/ui run typecheck`.

## Applied in #654

- Swapped to `src/ui/shadcn-io/`: `alert`, `checkbox`, `dialog`, `label`, `spinner`, `tabs`, `toggle`, `toggle-group`, `tooltip`. The official copies in `src/ui/shadcn/` were deleted. Installs write into `src/ui/shadcn/` and overwrite the official file, so each was moved to `shadcn-io/` by hand and its imports fixed.
- `preview-frame.tsx` (a dependency of the shadcn.io dialog) lives in `src/ui/hoa/components/`.
- New dependency `tailwind-variants` (pnpm catalog), used by the shadcn.io variants.
- Local edits: the previous `z-[1400]` on dialog and tooltip is kept so they stay above the MUI startup modal, and the files were adjusted to pass Oxlint (hoisting, memoized context values, explicit boolean checks).
- The `warning`, `success`, `info` and `destructive-foreground` tokens (needed by the shadcn.io alert variants) are CSS-only in `src/styles/globals.css`. They are not in `ThemeColors`/`Palette`, with the same values for every palette. This is a known deviation from the single-source theme rule.
- Also swapped to `src/ui/shadcn-io/`: `button`, `input`, `select`, `sheet`, `switch`, `textarea`. The official copies (including the pilot-customized button) were deleted, so `src/ui/shadcn/` no longer exists. Consumers' imports were rewritten to `#ui/shadcn-io/*`.
- Adjustments: the vendored files were reordered, memoized and given explicit boolean checks to pass Oxlint (behavior unchanged). The shadcn.io button keeps `data-slot="button"`, so the scoped Preflight stand-in in `globals.css` still applies. Its sizes are larger than the pilot's (`default`/`md` is `h-8`, previously `h-7`; `icon` is `size-8`, previously `size-7`), and `default`/`icon` are kept as aliases of `md`/`icon-md`. `z-[1400]` was not added to Select or Sheet: they only render on the settings route, never over a MUI modal. Add it if that changes.
