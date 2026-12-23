# Projects are keyed by the git repo's primary checkout root

A folder inside a git repo (a linked worktree, a subfolder of it or of the primary checkout, the primary checkout itself) belongs to the Project at the repo's **primary checkout root** (parent of the `.git` common dir). The session keeps the folder it was given as its cwd. This holds on both hosts and for every path a Project is made from or looked up by; a folder outside git, one git cannot answer for, a bare repo, a submodule and a Workspace project are not mapped. A Project is matched on (root, the same set of Additional directories); Additional directories are never mapped. Context: issue #215 (reworked after the first attempt, PR #640, was reverted); see **Worktree ownership** in the desktop glossary.

## Exception: relocated Projects

**Relocate Project** puts a Project at exactly the folder the user picked, even a subfolder or linked worktree of a repo, and keeps its id and name. The Hub marks it (`meta` key `relocated-project:<id>`), and Worktree consolidation never moves or merges it away. A new path-made Project still maps to the repo root. The VS Code window lookup prefers a Project at the exact Workspace cwd before the repo root ([VS Code ADR 0006](../../apps/vscode/docs/adr/0006-select-project-by-exact-identity.md)).

## Consequences

- **The Hub runs a temporary consolidation** (**Worktree consolidation**, `libs/hub/src/worktreeConsolidation.ts`, removed before the first beta, #645) on every start, in the background. It moves or merges the Projects earlier versions made at a worktree or repo subfolder into the root Project, using `git` through `node:child_process` (the hub inherits the client's PATH). All writes are hub-internal; no store request was added for it. Clients drop a Project id that disappears from the list on `projectsChanged`.
- **Merging is irreversible**: it re-parents the sessions and deletes the merged Project. A one-time backup (`sql-backups/pre-worktree-consolidation.sqlite`) is written before the first change; if it fails, the run is skipped. A Project git cannot answer for, a missing folder and any Project with Additional directories are skipped and retried next start.
- **`orphanSession` takes the Project a Project-less session returns under**, so Unlink and Delete Workstream no longer refuse such a session (it gets the Project at its folder's repo root, created when needed).

## Alternatives considered

- **In-memory grouping in the client** (group worktree Projects in the Sessions panel without changing the data): every consumer (archive, pickers, launcher, failure row, VS Code window) needed its own grouping lookup, and each lookup ran git on the client's sync path. Rejected: the first attempt's grouping logic was the main source of regressions.
- **A client-run migration**: two windows (or desktop and VS Code) could run it at once, and the VS Code extension host's PATH may lack git. Rejected for the hub, which owns the database and runs once.
- **Mapping to a relative folder in the repo** (a worktree subfolder maps to the same subfolder of the primary checkout): needs per-package Project organization for monorepos, tracked in #646. Rejected for now: every path maps to the root.
