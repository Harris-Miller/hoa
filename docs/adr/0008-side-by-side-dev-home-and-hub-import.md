# HOA Dev has its own identity and home, and the Hub imports between them

`pnpm run tauri:build` and `pnpm run tauri:build:dev` used to produce the same application: same bundle identifier, same VS Code extension, same HOA home. Installing one replaced the other (issue #699).

## Two identities, two homes

|                         | HOA                        | HOA Dev                        |
| ----------------------- | -------------------------- | ------------------------------ |
| App identifier / binary | `com.hoa` / `desktop`      | `com.hoa.dev` / `hoa-dev`      |
| VS Code extension       | `harris-miller.hoa-vscode` | `harris-miller.hoa-vscode-dev` |
| HOA home                | `~/.hoa`                   | `~/.hoa-dev`                   |
| Hub                     | port 47821, `hub.json`     | port 47822, `hub-dev.json`     |
| Updater                 | on                         | off                            |

HOA Dev is every development build, packaged or live. The build target decides the home; `HOA_HOME` still replaces it, for isolated runs.

All development builds share `~/.hoa-dev/hoa.sqlite`. This replaces the per-Git-branch databases and `POST /bootstrap` of [ADR 0005](./0005-hub-owned-state-database.md). The trade-off: branches share one schema, so after running a branch that adds a migration, a branch without it refuses the database (`schema-too-new`) until it catches up or the development database is moved aside.

On first start HOA Dev seeds `~/.hoa-dev/settings.json` with an allowlist of preferences from `~/.hoa/settings.json`. Ports and machine state are not copied, and an existing file is never overwritten.

## The Hub imports, additively

A Hub can add another database's Projects, Workstreams, Tracked sessions and Session links to its own. The Hub stays the only writer of its database, and no client opens SQLite.

- The source is read from a consistent snapshot: `POST /snapshot` (same secret as `/clients`) from the Hub that owns it, else a read-only copy of the closed file. The source is never written to.
- The merge is one transaction and only adds. An existing row keeps its own metadata.
- A session removed on this side is recorded in `removed_sessions` and is not brought back.
- HOA Dev pulls from HOA once per desktop launch. HOA pulls from HOA Dev only when the user asks (Developer panel).
- HOA Dev also imports the retired per-branch databases left in `~/.hoa`, once each, and records the outcome in `legacy_branch_imports`. The files are left in place. They began as copies of production and existing rows win, so the Hub pulls production first; if production cannot be read for now (busy, incompatible or newer), they wait as failed imports until a retry or the next Hub start.

The import store ops and `POST /snapshot` are Hub protocol version 7.
