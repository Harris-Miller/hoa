# Contributing to HOA

Thanks for helping out. This guide covers setting up the repo, running the apps locally, and getting a pull request merged. For what HOA does, see the [README](./README.md) and the [docs site](https://harris-miller.github.io/hoa/).

Using a coding agent? It reads [`AGENTS.md`](./AGENTS.md) (`CLAUDE.md` is a symlink to it), which holds the same rules in more detail. Everything here applies to agent-written changes too.

## Prerequisites

| Requirement                                                                                   | Notes                                                                                                                                  |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Node.js 26.14+** and **npm**                                                                | CI uses Node 26. The apps need Node.js 22.16+ at runtime. npm is required to check for and download managed Claude and Codex runtimes. |
| **pnpm**, at the version in `package.json` → `devEngines.packageManager`                      | Install pnpm before running the setup commands.                                                                                        |
| **Rust** and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS | Only for the desktop app. Not needed for the VS Code extension, the website or tests.                                                  |
| **VS Code 1.140+**                                                                            | Only for the VS Code extension.                                                                                                        |
| An account with at least one agent provider (Codex or Claude)                                 | To actually run agents.                                                                                                                |

## Setup

```sh
git clone https://github.com/Harris-Miller/hoa.git   # or your fork
cd hoa
git checkout develop
pnpm install        # also runs `prepare` (patches TypeScript for @effect/tsgo)
pnpm run local-ci   # sanity check: should pass on a fresh clone
```

## Repo layout

A [Turborepo](https://turborepo.com/) + pnpm workspaces monorepo.

| Path                                                | What it is                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `apps/desktop`                                      | Tauri + React desktop app (the Agent Harness)                                               |
| `apps/vscode`                                       | VS Code extension: the same app in the Secondary Side Bar                                   |
| `apps/website`                                      | VitePress docs site, deployed to GitHub Pages                                               |
| `libs/ui`                                           | Shared React UI and Harness application state used by both apps                             |
| `libs/effect-acp`                                   | Effect library for the [Agent Client Protocol](https://agentclientprotocol.com/)            |
| `libs/mock-acp-agent`                               | Scripted mock ACP agent for deterministic tests ([README](./libs/mock-acp-agent/README.md)) |
| `libs/hoa-home`                                     | HOA's on-disk home (`~/.hoa`): settings, Projects, provider runtimes                        |
| `apps/hub`                                          | Standalone Node application for the machine-wide Hub                                        |
| `libs/orchestration`                                | Portable Agent Harness, Hub protocol schemas and telemetry keys                             |
| `libs/context-services`                             | Portable host abstractions (Effect services)                                                |
| `libs/context-services-{node,tauri,vscode-webview}` | Live implementations of those services per host                                             |
| `libs/analytics-posthog`                            | PostHog implementation of product Analytics                                                 |
| `tooling/`                                          | Shared Oxlint, tsconfig and Vitest config, and the root Storybook                           |
| `docs/`                                             | System-wide ADRs, research notes, and dev guides                                            |

[`GLOSSARY-MAP.md`](./GLOSSARY-MAP.md) indexes each package's `GLOSSARY.md` and explains how the packages relate. Read the relevant glossary before you work in a package.

## Adding shadcn components

Copied components live in `libs/ui/src/ui/` (components) and `libs/ui/src/ui/hoa/` (HOA-authored) (see `libs/ui/docs/adr/0018`–`0020`). Always preview first: `pnpm --filter=@lib/ui exec shadcn add <item> --dry-run`, check destinations and dependencies, then install, then `pnpm --filter=@lib/ui run typecheck`. Copied components are linted and formatted with the rest of the repository. shadcn.io items need a free account token in `libs/ui/.env.local` (`SHADCNIO_TOKEN`).

## Running locally

### Desktop app

```sh
pnpm run tauri:dev
```

Frontend changes (`apps/desktop/src`, `libs/*`) hot-reload; Rust changes (`apps/desktop/src-tauri`) rebuild and restart the app.

> [!WARNING]
> **Don't use a `tauri:dev` HOA to have agents edit this same checkout.** Every edit an agent makes triggers a reload or a Rust rebuild, which restarts the app and kills the agent sessions mid-turn. To work on HOA with HOA, run the dev app from a separate clone or git worktree, or use a built app (`pnpm run tauri:build`, or an installed release).

`pnpm run tauri:build` produces an installable bundle (it also packages the VS Code extension, which the desktop app ships with). `pnpm run tauri:build:dev` builds **HOA Dev**, a separate application that installs beside HOA (identifier `com.hoa.dev`, extension `harris-miller.hoa-vscode-dev`, home `~/.hoa-dev`, no updater): a development build (frontend and extension webview built in development mode, debug Rust in `src-tauri/target-dev`), stamped `X.Y.Z-local.<unix seconds>` (`X.Y.Z` is the latest `v*` release tag; fetch tags first) instead of `0.0.0`, so it sorts above that release and the app offers to update a VS Code extension installed from an earlier local build.

### HOA Dev and its database

Every development build (live `tauri:dev` / `vscode:dev`, and packaged `tauri:build:dev`) is **HOA Dev**: its home is `~/.hoa-dev`, separate from an installed HOA's `~/.hoa`, and all branches share `~/.hoa-dev/hoa.sqlite` ([ADR 0008](./docs/adr/0008-side-by-side-dev-home-and-hub-import.md)). On launch the desktop app adds production's Projects and sessions to it; production is never written to. The Developer panel's Hub tab shows what was imported from the per-branch databases earlier builds left in `~/.hoa`.

Because the database is shared, a branch without a migration that another branch already applied refuses it as too new. Switch back, or close all HOA Dev windows, wait for the Hub to exit and move `~/.hoa-dev/hoa.sqlite` and its `-wal` and `-shm` files aside.

The development Hub listens on 47822; override it with `devHubPort` in `~/.hoa-dev/settings.json`.

### Live-app testing with the mock ACP agent

Drive the real desktop app against the [scripted mock ACP agent](./libs/mock-acp-agent/README.md): no provider credentials, no downloaded runtime, and no shared state with your HOA.

```sh
pnpm run tauri:build:e2e                      # once per change: debug build, no bundle (needs Rust)
pnpm run tauri:e2e                            # launch an isolated run (add -- --scenario=<name>, --param=key=value, --keep)
```

`tauri:build:e2e` builds the frontend with `vite --mode e2e`, which bakes in the test-only `mock-acp` launch target (`HOA_MOCK_ACP`), and builds Rust in the debug profile, which compiles in the MCP bridge (`.mcp.json` drives it; it binds the first free port from 9223, so parallel runs and a `tauri:dev` app each get their own). The bridge listens on loopback only; a packaged HOA Dev starts it only with `--mcp-bridge` or `HOA_MCP_BRIDGE=1`. Neither is in a release build: `vite build` drops the mock launch code, and release Cargo builds omit the bridge. The binary is `apps/desktop/src-tauri/target/debug/desktop` and uses its own identifier `com.hoa.e2e`. Its window is created at startup (`create_isolated_windows` in `src-tauri/src/lib.rs`) with a WebView profile derived from `HOA_HOME`, so each run gets fresh `localStorage`/IndexedDB (macOS 14+: profile id; Windows/Linux: `HOA_HOME/webview`).

Each `tauri:e2e` run is isolated under `~/.hoa-test/run-<id>/` (inside your home because the app's file scope is `$HOME`):

- `HOA_HOME` points the app and its Hub at `run-<id>/.hoa`: settings, database, Hub discovery file. It replaces `~/.hoa` for the app and the Hub (the Hub already honoured it).
- `settings.json` pins a free `hubPort` and `devHubPort` (reserved together, so distinct), enables only Mock ACP, so runs never share a Hub with each other or an installed HOA. The ports are released just before the app starts; if something grabs one in that window the launcher notices (a pinned port listening with no discovery file in the run home), stops the app and exits non-zero rather than test against another Hub.
- `run-<id>/workspace` is a fresh git folder to open as a Project. In the app: New Project, Choose…, tick Show hidden, open `.hoa-test`, the run folder and `workspace`.
- Mock session and message ids are fixed by the scenario, so assert on text. The app still generates its own ids.

Quit the app (or Ctrl+C the launcher) to clean up: the launcher waits up to 40 seconds for the Hub to exit on idle, checks its ports are closed and deletes `run-<id>`. It prints `Cleanup verified` on success; `--keep` leaves the run. If cleanup fails or the launcher crashes, the run remains and the next `tauri:e2e` retries after the Hub port closes.

Known gaps: the launcher refuses to run on macOS before 14, which has no WebView profile support (storage would be shared); `HOA_HOME` redirects the Rust-side provider paths too, but not the provider-runtime shell scopes in `capabilities/*.json`, so only the mock provider works under an isolated home; the mock agent starts with the `node` on `PATH`; the port reservation is narrowed and detected, not eliminated. **Windows is untested**: the per-run WebView data directory, `taskkill /T /F` app cleanup and normal-exit cleanup have not been run on Windows, only the command construction is unit-tested; the app does not kill its child process tree there (`kill_process_tree` is Unix-only), so a mock agent child may outlive a normal exit.

### VS Code extension

```sh
pnpm run vscode:dev    # terminal 1: extension host + webview watchers
pnpm run vscode:open   # terminal 2: launch an Extension Development Host
```

Or press **F5 → Run Extension** in VS Code.

Without watchers running, `pnpm run vscode:build:dev` then `pnpm run vscode:open` runs a development-mode build.

See [`apps/vscode/DEVELOPMENT.md`](./apps/vscode/DEVELOPMENT.md) for debugging, reload rules and installing a `.vsix`.

### Website

```sh
pnpm run website                            # build + preview at http://localhost:4173/
pnpm --filter=@apps/website dev             # hot reload
```

Pages live in `apps/website/content/`. See [`apps/website/README.md`](./apps/website/README.md).

### Storybook

```sh
pnpm run storybook   # http://localhost:6006
```

One Storybook (`tooling/storybook`) renders every `*.stories.tsx` under a package's `src/` in `apps/*` and `libs/*`; new stories need no config edit. Stories get the app theme and global styles, and the toolbar's Theme item switches presets (default `default-dark`), so stories never wrap themselves. The preview binds a fake Host whose filesystem serves an empty settings document, so atom-backed stories render with defaults. Tailwind scans `libs/ui/src` (via `globals.css`) and `apps/*/src`; a story in another lib needs a matching `@source` line in `tooling/storybook/.storybook/preview.css` if it uses Tailwind classes not already scanned. Stories are never imported by app code, so they stay out of production builds.

### Environment and beta flags

Each app's committed `.env.development` sets dev defaults, including the beta-agent flag `HOA_CURSOR_BETA`. Put personal overrides and secrets in a gitignored `.env` next to it (for example `POSTHOG_PROJECT_TOKEN`). Never commit a `.env`.

### Observability (optional)

Dev builds export OpenTelemetry logs and traces to `http://127.0.0.1:4318`. To see them, run the bundled Grafana stack:

```sh
docker compose up -d   # Grafana at http://localhost:3000
```

Product analytics go to a PostHog you run yourself; with no token set they are a no-op. See [`docs/local-posthog.md`](./docs/local-posthog.md) and [`docs/observability-debugging.md`](./docs/observability-debugging.md).

The MCP servers in `.mcp.json` and `.codex/config.toml` (Tauri, Grafana, Tempo, Chrome DevTools, PostHog, Storybook) are for coding agents and expect these local services; the Storybook one needs `pnpm run storybook` running on port 6006. You don't need them to contribute.

## Making a change

### Branches

The repo uses gitflow ([`docs/gitflow.md`](./docs/gitflow.md)):

- **`develop`** is the default branch. Branch from it and open your PR **into `develop`**.
- **`main`** is the release branch. Only release PRs from `develop` merge into it.

Name your branch after what it does, with the issue number if there is one (for example `fix-subagent-tracking-459`).

### Issues

Bugs and features are tracked in [GitHub Issues](https://github.com/Harris-Miller/hoa/issues). For anything bigger than a small fix, open or comment on an issue first so we can agree on the approach.

### Architecture changes

[`docs/architecture/README.md`](./docs/architecture/README.md) lists the protected areas of HOA's architecture and a checklist for spotting a change to one: who owns processes and state, the Hub as state authority, ACP as the agent boundary, the Host services seam, Harness state discipline, and what is stored where. Most features work inside these areas and need nothing extra.

If your change alters one of them, agree on the approach before you build it: in the issue for a human contributor, or in the approved plan for a coding agent. If you discover partway through that you need such a change, pause and get the plan updated first. Update `docs/architecture/` in the same PR. Work under epic #647 (Hub-owned sessions) is already approved for the changes it describes.

### Before you open a pull request

```sh
pnpm run lint       # Oxlint with --fix
pnpm run fmt        # Oxfmt, whole repository
pnpm run local-ci   # lint:check + fmt:check + typecheck + test — must pass
```

CI runs `local-ci` and builds the website on every PR. If you changed `package.json` dependencies, run `pnpm install` and commit the updated `pnpm-lock.yaml`; never edit the lockfile by hand.

### Open as a draft

Open every PR as a **Draft** (`gh pr create --draft`, or "Create draft pull request" in the web UI). Mark it ready for review once CI is green and you have reviewed your own diff. Coding agents must never mark a PR ready; a human does.

### Pull request title

The PR title becomes the squash commit on `develop`, and release CI reads it to decide the next version and write the release notes. It must look like:

```
<Tag>: <Short description>
```

| Tag        | Use for                                    | Triggers a release |
| ---------- | ------------------------------------------ | ------------------ |
| `New`      | A new feature                              | yes                |
| `Update`   | A change to an existing feature            | yes                |
| `Fix`      | A bug fix                                  | yes                |
| `Breaking` | A change that breaks settings or user data | yes                |
| `Docs`     | Documentation only                         | no                 |
| `Build`    | Build, CI, or release tooling              | no                 |
| `Upgrade`  | Dependency upgrades                        | no                 |
| `Chore`    | Refactors, tests, and other internal work  | no                 |

For example: `Fix: Keep queued prompts after a turn is cancelled`. The `PR title` check fails until the title matches. If the PR is related to an issue, the PR body must start with `Closes #123` (one line per issue; use `Refs #123` only when the PR resolves part of it).

Never bump a version yourself: versions come from git tags at release time ([`apps/desktop/docs/alpha-release.md`](./apps/desktop/docs/alpha-release.md)).

## Conventions

The full list is in [`AGENTS.md`](./AGENTS.md). The ones reviewers check most:

- **Effect everywhere.** Read `node_modules/effect/AGENTS.md` before writing Effect code. Tests that run an Effect use `it.effect` from `@effect/vitest`, never `async` + `Effect.runPromise`.
- **Domain language.** Use the terms in the package's `GLOSSARY.md` in code, UI copy, issues and PRs.
- **Decisions as ADRs.** System-wide ADRs live in [`docs/adr/`](./docs/adr/), package-scoped ones in each package's `docs/adr/`. If your change contradicts an ADR, say so in the PR.
- **One theme source.** Preset colors come from `libs/ui/src/theme/paletteColors.ts`, and VS Code Host colors come from `vscodeTheme.ts`. Components use Tailwind semantic classes backed by the CSS variables `ShadcnThemeBridge` publishes, with no fallbacks.
- **Telemetry.** New user-facing actions get an Analytics event from the catalog in `libs/ui/src/analytics/catalog.ts`. Never put prompt text, paths, titles or ids in events or unredacted logs.
- **Cross-platform.** HOA runs on macOS and Windows. Build paths with `join()` / `resolve()`, in tests too.
- **No migrations yet.** Until Beta, settings and on-disk formats can change without migration code.

## License

By contributing, you agree that your contributions are licensed under the repository's [ISC License](./LICENSE).
