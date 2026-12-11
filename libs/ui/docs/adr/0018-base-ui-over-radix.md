# shadcn components run on Base UI, not Radix

The MUI migration (#631) adopts shadcn/ui with preset `b2Cjy1qnw` (style `base-mira`, Base UI). shadcn offers each component on Base UI or Radix; the preset's `--base base` selects Base UI, and `components.json` records `"style": "base-mira"`.

## Considered options

- **Radix UI:** rejected. It is the older shadcn default, but the parent decision is "adopt shadcn defaults" for this preset, and mixing two headless foundations would mean two focus, portal and positioning models in one app. The parent spec also rules out a second interaction foundation when a Base UI composition exists.
- **Both:** rejected for the same reason; shadcn.io (ADR 0019) offers Radix variants (`@shadcnio/radix/*`), which we do not install.

## Consequences

- Base UI (`@base-ui/react`, MIT) is a runtime dependency of `libs/ui`; `class-variance-authority`, `cn` and `tw-animate-css` come with the shadcn setup.
- `cn` is shadcn's own package (`cn`, MIT), which the registry's components import directly, so `ui/shadcn/` stays unmodified CLI output. HOA code imports `cn` from `cn` too. `components.json`'s `utils` alias (`#ui/hoa/cn`) points at `src/ui/hoa/cn.ts`, a one-line re-export of the package, so the alias names a real file without a second implementation.
- Registry items that import `@radix-ui/*` are not accepted; use the Base UI variant or a composition.
