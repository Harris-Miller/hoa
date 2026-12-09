# Host architecture for a WorktreeService (issue #215): desktop (Tauri), VS Code, shared libs, ~/.hoa, telemetry

Repo: /Users/harris/Projects/agent-github-watcher/agent-orchestrator, branch `develop`, HEAD c9c90a89. Read-only research. Repo citations are `path:line` relative to the repo root. Issue #215 body (via `gh`): "Many apps create worktrees for the cwd's you work in but keep the chat sessions tied to the original cwd. Our app should have the same ability" (label `priority:high` today; an older repo note recorded it as priority:low). Web claims are labelled and linked.

---

## Q1. Is there any existing git or worktree code? What does the UI show for branches/git today?

### Takeaway

There is no git or worktree code anywhere in apps/ or libs/ (no `simple-git`, no `git` spawn, no Rust `git` call, no worktree Effect service). `.git` appears only as an `fd` exclude and as a commented-out Settings category. The UI shows no branch, status or diff. The only git-aware thing in the repo is the dev tooling (`HOA_DEV_BRANCH` picks a per-branch SQLite DB), which is not product code.

### Cited Findings

- Grep for `simple-git|child_process|Command::new|tauri_plugin_shell|ChildProcess` over `*.ts/tsx/rs/toml/package.json` (excluding node_modules, target, .agents) finds no git invocation. Every spawn is `node`, `claude`/`codex`/`cursor-agent` auth probes, `fd`/`fdfind`, `chmod`, keep-awake (`caffeinate`/`systemd-inhibit`), package managers, `npm`, and the hub launcher. — `libs/ui/src/host/vendorCliAuth.ts:98-138`, `libs/ui/src/host/fdListing.ts:101-105`, `libs/ui/src/host/keepAwake.ts:63-64`, `libs/hoa-home/src/antigravity.ts:28-30`, `libs/hub/src/launcher.ts:12`
- The word "worktree" occurs in the repo only in `docs/research/*` notes (peer-harness comparisons, T3 Code `t3_worktree_handoff`, AIR `sessionWorktrees`), in `AGENTS.md`/`CONTRIBUTING.md` (telling humans/agents to run the dev app from a separate clone or worktree), and in `apps/desktop/fixtures/claude_session_new_session_update_followup.json`. No source file mentions it. — `AGENTS.md` (the `tauri:dev` HOA rule), `CONTRIBUTING.md` ("run the dev app from a separate clone or git worktree"), `docs/research/2026-11-18-acp-jetbrains-air-capabilities.md:83,253-258,321`
- The ACP AIR extension has `sessionWorktrees` capability, `_meta.jetbrains.air.list.includeWorktrees` and a per-row `agentWorktree`. HOA's research note says it has no `agentWorktree` / `includeWorktrees` hits, i.e. HOA does not consume agent-reported worktrees. — `docs/research/2026-11-18-acp-jetbrains-air-capabilities.md:253-258,321`; HOA's list payload only sends `{ archived: 'all', limit }` in `libs/ui/src/host/sessionListScope.ts:52-60`
- `.git` handling: `fd` always gets `-E .git` so listings never descend into the VCS dir. — `libs/ui/src/host/fdListing.ts:18-27,46-52`
- The Settings category list has a commented-out `git` entry. — `libs/ui/src/settings/settingsCategories.ts:8`
- No branch/status/diff UI: `SessionHeader.tsx` has no git code; the cwd is shown only as a basename caption (`libs/ui/src/host/cwdCaption.ts:3-6`). The right pane is a disabled placeholder (existing note: `docs/research/research_notes/Agent harness right panel surfaces/hoa_feasibility.md:19`, "RIGHT_PANEL_ENABLED = false"). That note states "no git or gh code" and "git/gh need capability allow-list edits" (`hoa_feasibility.md:58,150`).
- Dev tooling only: live dev builds pick a per-Git-branch database from `HOA_DEV_BRANCH` (`libs/context-services/src/BuildTarget.ts:12`, `libs/ui/src/host/hubLauncher.ts:79-92`, `CONTRIBUTING.md` "Live development databases", which also says "Changes persist across commits, restarts, and worktrees on the same branch"). Two worktrees of one branch share a DB, so worktree use by HOA contributors is already a known pattern.
- `docs/agents/` has only `domain.md` and `issue-tracker.md`; no ADR covers git or worktrees (`docs/adr/0001-0006`, `apps/desktop/docs/adr/0001-0027`, `apps/vscode/docs/adr/0001-0006`).

### Inferences

- The feature is greenfield: both a git runner and a worktree domain model must be built; nothing to reuse except the spawn plumbing and `runCapturedProcess` (see Q2).
- Closest ancestor precedent: `fd` as a "hard dependency CLI" with a PATH probe + install UX gate (`libs/ui/docs/adr/0002-fd-hard-dependency.md`, `libs/ui/src/components/FdPrerequisiteGate.tsx` per the older note). A `git` prerequisite could follow that pattern but is softer (git is optional for non-repo folders).

### Gaps

- I did not search the website docs (`apps/website`) for git/worktree user docs beyond `contributing.md`.

---

## Q2. How do desktop and VS Code run subprocesses and spawn ACP agents? What is the host abstraction, and where would a shared WorktreeService live vs host-specific code?

### Takeaway

All subprocess work (agents, `fd`, auth probes, the hub launcher) is written once in `libs/ui` against Effect's portable `ChildProcessSpawner` (part of the `HostServices` aggregate). Each host provides a Live: Tauri via `@tauri-apps/plugin-shell` with a static command allow-list, VS Code via an IPC request to the extension host which calls Node `child_process.spawn` with no allow-list. So a shared `WorktreeService` should live in `libs/ui/src/host/` (or a new lib) as pure Effect code over `ChildProcessSpawner` + `FileSystem` + `Path`; the only host-specific work is (desktop) adding `git` to the Tauri capability scope and (VS Code) nothing for spawning, plus whatever UI/IDE integration is wanted.

### Cited Findings

**Host abstraction**

- `HostServices` = `Analytics | AtomicFile | BundledResource | ChildProcessSpawner | Clipboard | FileDialog | FileSystem | HttpClient | Notifier | OpenUrl | OpenFile | OS | Path | VscodeExtension`; "desktop: Tauri services; VS Code: IPC Live". — `libs/context-services/src/HostServices.ts:1-26`
- Glossary: "Live Adapters stay in Host packages; Effect-only helpers those Adapters share (no Host SDK) may live in [context-services]"; shared packages depend only on portable tags. — `libs/context-services/GLOSSARY.md` ("Host services")
- Desktop composes `TauriServices.layer` (`ChildProcessSpawnerLive`, `FileSystemLive`, `PathLive`, `OSLive`, ...). — `libs/context-services-tauri/src/TauriServices.ts:31-60`
- VS Code composes `makeHostServicesLive(client)`, including `makeChildProcessSpawnerLive(client)`. — `libs/context-services-vscode-webview/src/makeHostServicesLive.ts:9,62`
- ADR 0009: the Atom runtime and a `ManagedRuntime` are parameterized with the portable Host services Layer at `createHostRuntime`; `hostRun*` helpers exist. — `apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md`, `libs/ui/src/createHostRuntime.ts`
- ADR 0002 (desktop): no `node:*` imports in `apps/desktop/src`; host capabilities go through portable services or explicit Tauri IPC. — `apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md`
- The mutually-exclusive-options rule applies to the `makeHostServicesLive` style factory (overloads/discriminated unions), per `AGENTS.md` "Coding Style".

**Desktop (Tauri) subprocesses**

- Tauri `ChildProcessSpawnerLive` uses `Command.create(scopeName, args, { cwd, encoding:'raw', env })` from `@tauri-apps/plugin-shell`; piped commands are unsupported; `extendEnv` merges `OS.env()`; spawned pids are registered with Rust `track_child_process` so WebView reload/exit reaps orphans. — `libs/context-services-tauri/src/ChildProcessSpawnerLive.ts:1-10,117-155,170-190`
- Spawning is gated by a static capability allow-list. `shell:allow-execute` and `shell:allow-spawn` list exactly: bun, brew, choco, claude, codex, cursor-agent, fd, fdfind, chmod, node, port, scoop, unzip, winget, plus pinned entries (`caffeinate`, `systemd-inhibit`, three `npm` forms with arg validators). There is no `git`. — `apps/desktop/src-tauri/capabilities/default.json:53-128` (`fd` at 62-63 and 81-82, npm validators at 101-126)
- A test pins several of those strings to TS constants (`tauriShellScope.test.ts`), including the `.hoa` dirname in Rust. A new `git` entry (or constrained Rust command) should add similar pins. — `libs/ui/src/host/tauriShellScope.test.ts:1-80`
- Desktop already uses constrained Rust commands where the shell scope is too loose: `spawn_antigravity_provider`, `atomic_replace_provider_state`, `detect_vscode`, `install_bundled_vscode_extension`, `vscode_installed_extension_version`, with the rule "the webview supplies no executable path or arguments". `lib.rs` uses `std::process::Command` for the VS Code CLI. — `apps/desktop/src-tauri/src/lib.rs:172-223,251-272,274-403,476-489`
- `tauri-plugin-shell`, `tauri-plugin-fs` etc. are already enabled; Cargo has no `git2`/`gix` crate. — `apps/desktop/src-tauri/Cargo.toml:21-39`
- Desktop `fix_path_env::fix()` loads the login-shell PATH on GUI launch (so `git` on PATH resolves). — `apps/desktop/src-tauri/src/lib.rs:440-441`
- Unix-only tree kill (`pgrep`/`kill -9`; "Unix only — desktop target"). — `apps/desktop/src-tauri/src/lib.rs:405-422`

**VS Code subprocesses**

- The webview cannot spawn. `makeChildProcessSpawnerLive(client)` sends a Host IPC `Spawn` request; the extension host's `Spawn` handler calls Node `spawn(resolved.command, args, { cwd, env, stdio })` with the webview-supplied command and args (only `ANTIGRAVITY_ACP_SPAWN_NAME` is remapped). No allow-list; stdout/stderr/exit pushed back as IPC messages. Piped commands unsupported. — `apps/vscode/src/host/hostFulfillment.ts:273-328`, `libs/context-services-vscode-webview/src/ChildProcessSpawnerLive.ts:91-100`
- The extension host also fulfills `FsMkdir`, `FsRemove`, `FsStat`, `FsReadFile*`, `FsWriteFile*`, `FsExists`, `FsCopyFile` via Node `fs/promises` on arbitrary absolute paths, and `OsSnapshot` returns `homedir`, `platform`, `env`, `cwd`. — `apps/vscode/src/host/hostFulfillment.ts:120-181,251-272`
- Process lifetime: `ProcessTracker` kills tracked children when a webview disposes / on `deactivate`. — `apps/vscode/src/host/processTracker.ts`, `apps/vscode/src/extension.ts:37-39`, `apps/vscode/src/sidebarViewProvider.ts:90-94`
- Local windows only: any `vscode.env.remoteName` makes the sidebar a static message, no Host IPC, hub or spawn. — `apps/vscode/docs/adr/0005-local-windows-only.md`, `apps/vscode/src/remoteWindow.ts:2-3`

**How agents are spawned (same code on both hosts)**

- `makeAcpLaunchCommand` builds an Effect `ChildProcess.make(...)` (`node <adapter entry>`, `cursor-agent acp`, or the logical `agy_acp_server`) with piped stdio; it resolves vendor CLIs via `requireExecutableOnPath`. The process cwd is not the session cwd. The session cwd is passed in ACP `session/new|load|resume` and must be absolute. — `libs/ui/src/host/acpLaunchCommand.ts:75-135`, `libs/ui/src/atoms/virtualSession.atoms.ts:391-393,451-459`, `apps/desktop/docs/adr/0005-user-selected-session-cwd.md`
- One agent connection can hold sessions in many cwds ("lets one agent connection own sessions across multiple projects") — so a session pointed at a worktree cwd needs no extra process. — `apps/desktop/docs/adr/0005-user-selected-session-cwd.md`

**Reusable subprocess helpers (shared)**

- `runCapturedProcess(command, args, {cwd})` returns `{exitCode, stdout, stderr}` over `ChildProcessSpawner`, with a 100 ms post-exit drain (Tauri queues never end on close). — `libs/ui/src/host/runCapturedProcess.ts:6-52`
- NUL-delimited `fd` stdout parsing (`parseNulPaths`) and a prerequisite probe pattern (`nodePrerequisite.ts` probes `node --version`, typed `ToolStatus`, 10 s timeout). — `libs/ui/src/host/fdListing.ts:64-76`, `libs/ui/src/host/nodePrerequisite.ts:21-80`
- Missing-executable detection treats Tauri's "program not allowed" as Missing. — `libs/ui/src/host/nodePrerequisite.ts:45-46`

**The Hub is a third place (Node, machine-wide)**

- `libs/hub` is a Node process (`@effect/platform-node`, `node:sqlite`) shared by desktop and every local VS Code window, owns the Hub store, started detached by `hub-launcher.mjs`; bundled as Tauri resource and inside the VSIX. Clients speak typed store requests over `/clients` WebSocket. — `docs/adr/0003-shared-mcp-hub-detached-from-clients.md`, `docs/adr/0005-hub-owned-state-database.md`, `docs/adr/0006-hub-store-over-clients.md`, `libs/hub/package.json:19-26`, `libs/hub/src/storeProtocol.ts:196-262`
- Hub package law: the Hub owns DB I/O under the HOA home; other home access goes through `@lib/hoa-home`. The Hub has no existing subprocess code except the launcher. — `libs/hoa-home/GLOSSARY.md` ("Package law"), `libs/hub/src/launcher.ts:12-41`

### Inferences

- **Shared (recommended):** a `WorktreeService` (Effect `Context.Service`, or plain functions) in `libs/ui/src/host/` next to `fdListing.ts`/`runCapturedProcess.ts`, depending only on `ChildProcessSpawner`, `FileSystem`, `Path`, `OS`. Pure parsers (`git worktree list --porcelain -z` output, branch/path naming, safe-segment checks) go in a pure module and test with `it.effect` + a mock spawner (`libs/ui/src/atoms/mockHostLayer.testing.ts:18,73-74` already stubs `ChildProcessSpawner`). Path rules that must be shared with the hub (repo root key, normalization) belong beside `libs/hoa-home/src/projectPaths.ts` (which deliberately "imports nothing, so the hub bundles it alone", `projectPaths.ts:1-4`).
- **Host-specific, desktop:** add `git` to `shell:allow-execute`/`shell:allow-spawn` (loose `{args:true}` like `fd`) or, safer, constrained Rust commands/arg validators (as done for `npm`). `args:true` for `git` would let a compromised webview run arbitrary git (e.g. `-c core.sshCommand`/aliases/hooks to run code); this is the same trust level as the existing `node`/`claude`/`bun` entries (`default.json:56-65`) so it is consistent but worth stating. Add a scope pin test.
- **Host-specific, VS Code:** nothing required to spawn; `Spawn` already runs any command. IDE interop (SCM repo detection, "Open worktree") is optional (Q4).
- **Alternative (shouldn't be the default):** put git in the Hub (Node, full access, one implementation, no Tauri scope). Cons: widens the Hub's remit beyond "state + tool routing" (ADR 0003/0005), adds a typed protocol surface and protocol-version bump (clients require exact match, ADR 0005), and a git operation initiated by one client would run in a process that outlives clients. It may still be the right home for the _ownership resolution_ (repo-root to Project) since that is store-adjacent.
- **Complexity hot spots:** (1) Tauri scope/Windows spawn semantics (`git` vs `git.exe` command naming, `.cmd` shims); (2) piped commands unsupported (so no `git ... | ...`; argv only); (3) the 100 ms drain hack and unterminated Tauri stdout queues for long outputs; (4) cancellation/timeouts for `git worktree add` on big repos (checkout may take long; kill path is Unix-only on desktop).

### Gaps

- I did not verify behavior of `Command.create('git', ...)` on Windows in this repo (no test); `findExecutableOnPath` expects `.exe/.cmd` candidates on win32 (`libs/ui/src/host/findExecutableOnPath.ts:17-24`) but there is no existing Windows git coverage.
- I did not run any command; findings are from reading source.

---

## Q3. How is `~/.hoa` used today? Is there an existing convention for app-managed directories?

### Takeaway

`~/.hoa` is the product home, owned through `@lib/hoa-home` (TS) with the same dirname constant duplicated in Rust and pinned by a test. Today it holds `settings.json`, `hoa*.sqlite` (hub-owned), `sql-backups/`, `logs/`, and `providers/<launch-target>/` (runtimes, `current.json`, caches). There is no `worktrees/` directory yet, but "fixed names + allowlisted id segments" is the stated convention that a `worktrees/<repo-key>/<name>` layout would have to follow.

### Cited Findings

- `HOA_HOME_DIRNAME = '.hoa'`; `resolveHome` = `os.homedir()` + `.hoa` via the portable `OS`/`Path`. — `libs/hoa-home/src/home.ts:9-16`; duplicated in Rust and checked by test. — `apps/desktop/src-tauri/src/lib.rs:11-13`, `libs/ui/src/host/tauriShellScope.test.ts:74-80`
- The hub uses its own `hubHome()` (`HOA_HOME` env override else `~/.hoa`). — `libs/hub/src/home.ts:1-5`
- Actual contents on this machine: `hoa.sqlite`, per-branch `hoa-<branch>-<hash>.sqlite`, `logs/`, `providers/`, `settings.json`, `sql-backups/` (ls of `~/.hoa`). `hub.log` goes to `~/.hoa/logs/` (`libs/hub/src/launcher.ts:31-39`); backups in `sql-backups/` (`libs/hub/src/database/backups.ts:13`).
- Providers layout: `providers/<launch target>/` with `runtime/<version>/`, `current.json`, `config-option-index.json`, Antigravity `home/` and `browser-helper`. — `libs/hoa-home/GLOSSARY.md` ("Provider directory", "Antigravity ACP home")
- Package law: "Other home filesystem access goes through `@lib/hoa-home`; apps must not perform ad-hoc `FileSystem` I/O against that tree"; "A path segment that comes from an id ... must pass an allowlist schema, or be hashed. Reject a value that fails the schema. Do not strip characters (`sanitize-filename`) ... Do not use `encodeURIComponent`. ... All other paths in the HOA home are fixed names." — `libs/hoa-home/GLOSSARY.md` ("Package law"); examples `isSafeRuntimeVersion`, `LaunchTargetSchema`
- Rust re-validates paths before touching the home (`is_safe_segment`, `is_provider_current_json`) and VS Code mirrors it (`isProviderCurrentJsonPath`). — `apps/desktop/src-tauri/src/lib.rs:117-121,232-249`, `apps/vscode/src/host/providerStatePath.ts:9-17`
- Desktop FS scope: `fs:allow-home-read-recursive` and `fs:allow-home-write-recursive` over `$HOME`, plus temp write; so the webview can already create/read/remove under `~/.hoa/worktrees`. Outside `$HOME` is not readable by desktop (workspace-file resolution note: "outside the home-scoped desktop filesystem"). — `apps/desktop/src-tauri/capabilities/default.json:15-18`, `apps/desktop/docs/adr/0022-workspace-project-is-a-virtual-cwd.md` ("Unresolvable file")
- VS Code extension-host FS is unrestricted Node `fs`. — `apps/vscode/src/host/hostFulfillment.ts:120-181`
- The hub DB tables relevant to ownership: `projects` (id, kind `directory|workspace`, `cwd`, `dirs_key`, unique `(cwd, dirs_key)` for directory Projects) and `sessions` (PK `(launch_target, session_id)`, `cwd NOT NULL`, `project_id` nullable FK, `project_membership`, `workstream_id`, `origin IN ('unknown','created','imported','handoff','fork')`, `payload` JSON). — `libs/hub/src/database/migrations.ts:15-35,59-79`; only one migration `0001_initial` exists (`migrations.ts`, `MIGRATIONS` record near the file end).
- ADR 0001: HOA rename, "no migration"; project memory notes pre-alpha scope (no migrations/back-compat) and a 0.1.0 release planned after #518. — `docs/adr/0001-rename-to-hoa-no-migration.md`; auto-memory `pre-alpha-scope`, `release-0-1-0-after-518`.
- Existing precedent for an app-owned cwd under the home: `cwdCaption` special-cases `/.hoa/contextless/` as a "contextless" label (legacy; only referenced in code by `libs/ui/src/host/cwdCaption.ts:3-6` and the hoa-home ADR 0008). — `libs/hoa-home/docs/adr/0008-tracked-sessions-store-replaces-session-index.md`

### Inferences

- A `worktrees/` subtree must be added through `@lib/hoa-home` (e.g. `worktreesRootDir()`, `repoWorktreeDir(repoKey, name)`), with the repo key hashed or schema-checked (the package law forbids stripping/encoding). Because git itself creates the directory (`git worktree add <path>`), the "fixed names + allowlisted segments" rule applies to the path HOA computes before handing it to git; Rust/VS Code do not need path-validators for the _git_ command, but a `remove` path argument should be validated to be under `~/.hoa/worktrees/` before `git worktree remove --force` or `rm -rf`.
- Because `~/.hoa/worktrees/...` is under `$HOME`, desktop FS scope covers it; it fits desktop's home-scoped FS (an advantage over user-chosen sibling directories, which may be outside `$HOME`).
- The hub holds only state; worktree _metadata_ (which worktree belongs to which Project/session) may be derivable from git itself (`git worktree list`), so persistent HOA state may not be needed beyond the session row's `project_id` + `cwd`. Whether to store a worktree table in the hub is a design choice, and a migration `0002` would bump the schema (hub refuses newer schemas, `docs/adr/0005`).
- Note the user's "single cwd" constraint: the `projects` unique index is `(cwd, dirs_key)`, so "the Project whose single cwd is the main repo" = directory Project with `dirs_key = ''` (no Additional directories). That wording matches `inferProject`'s preference (Section Q5).

### Gaps

- No design doc for HOA-managed directories beyond providers/logs; the "contextless" root is vestigial and unexplained in source.

---

## Q4. VS Code specifics: workspace folders, what breaks for a worktree outside the open folders, and VS Code's built-in worktree support

### Takeaway

HOA's own file/spawn/git access in VS Code is Node-based and does not depend on workspace folders, so a worktree outside the open folders works for the agent and for `git`. What changes is HOA's VS Code scoping: the window is bound to its first workspace folder and shows only sessions whose stored `projectId` equals the window Project, so worktree sessions appear in a window only if they were stamped with that Project. VS Code itself has first-class git worktree support (Repositories view, `Repository.createWorktree`/`deleteWorktree` in the built-in git extension API v1, `git.detectWorktrees`), which HOA could interoperate with but does not use today.

### Cited Findings

**How HOA's VS Code app gets workspace folders**

- Host IPC `WorkspaceFolders` request and `WorkspaceFoldersChanged` push return `file:`-scheme folder paths (non-file schemes dropped) plus the `.code-workspace` path. — `apps/vscode/src/host/hostFulfillment.ts:31-48,338`, `apps/vscode/src/host/fileWorkspaceFolderPaths.ts:5-17,23-25`, `apps/vscode/src/sidebarViewProvider.ts:80-88`
- Workspace cwd = first folder; other folders become Additional directories; OS snapshot `cwd` is the extension-host process cwd, never overloaded. — `apps/vscode/docs/adr/0004-workspace-folder-via-host-ipc.md`, `apps/vscode/GLOSSARY.md` ("Workspace cwd")
- First-folder change/add/remove restarts the extension host (so the webview boots fresh); documented from VS Code source, "not observed in a running VS Code". — `apps/vscode/docs/adr/0004-workspace-folder-via-host-ipc.md` ("One folder to two")
- The window's Project is the directory Project at the Workspace cwd with no default Additional directories; it is get-or-created when a session is first tracked; membership is by Project id; VS Code lists only rows whose `projectId === windowProjectId`. — `apps/vscode/docs/adr/0006-select-project-by-exact-identity.md`, `libs/ui/src/host/sessionListScope.ts:26-38`, `libs/ui/src/atoms/trackSession.ts:20-40,69`
- `session/list` (Import) is cwd-only, run per Project cwd. — `apps/desktop/docs/adr/0022-workspace-project-is-a-virtual-cwd.md` ("Listing"), `libs/ui/src/host/sessionListScope.ts:63-64`

**What the VS Code app does that touches files/URIs**

- `OpenFile`: `vscode.workspace.fs.stat(uri)`; a directory → `revealInExplorer`; a file → `vscode.open` with optional selection. The error is deliberately sanitized. — `apps/vscode/src/host/hostFulfillment.ts:215-233`
- `FileDialogPickFiles` uses `vscode.window.showOpenDialog`; the only other `vscode.*` API usage is workspace folders/file, window focus, openExternal, `closeSidebar`. There is **no use** of `vscode.git`/`extensions.getExtension`, no SCM provider, no file watchers, no `vscode.workspace.fs` outside `OpenFile`, and no workspace-trust handling (grep for `vscode.git|getExtension|isTrusted|untrusted|workspaceTrust` in `apps/vscode/src` and `package.json` finds none). `package.json` has no `capabilities.untrustedWorkspaces`/`virtualWorkspaces` declaration, `activationEvents: []`. — `apps/vscode/src/host/hostFulfillment.ts:106-119,244-250`, `apps/vscode/package.json:90-120`

**VS Code built-in git worktree support (web research, labelled as such)**

- Official docs: create via Source Control Repositories view > More Actions > Worktrees > Create Worktree, picking a branch and a location; VS Code "creates a new folder for the worktree at the specified location"; open via "Open Worktree in New/Current Window" or by opening the folder directly (detected as a worktree of the existing repository); each worktree appears as its own repository entry; by default only worktrees created in VS Code are listed, enable `git.detectWorktrees` (limit `git.detectWorktreesLimit`, default 50) to scan for others; "Git: Migrate Worktree Changes..." moves uncommitted changes into the primary worktree and "doesn't merge commits"; "Git: Delete Worktree..." removes the working directory not the branch, from the primary repo folder, with Force Delete if changes exist. — [Git branches and worktrees in VS Code](https://code.visualstudio.com/docs/sourcecontrol/branches-worktrees) (page fetched via summarizing fetch tool)
- The docs page names no default worktree location and does not cover multi-root/workspace behavior or any extension API. (Same source; reported by the fetch tool.)
- Settings in the git extension's NLS: `git.detectWorktrees` ("Controls whether to automatically detect Git worktrees."), `git.detectWorktreesLimit`, `git.worktreeIncludeFiles` (patterns copied into new worktrees), `git.worktreeSymlinkFolders`; commands Create/Delete/Migrate/Open/Open in New Window/Copy Worktree Path; no worktree-location setting present. — [microsoft/vscode extensions/git/package.nls.json](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/git/package.nls.json)
- Public git extension API (`extensions/git/src/api/git.d.ts`, only `getAPI(version: 1)`) exposes: `RepositoryKind = 'repository' | 'submodule' | 'worktree'`, `Repository.kind`, `RepositoryState.worktrees: Worktree[]` where `Worktree = { name, path, ref, main, detached }`, `Repository.createWorktree(options?: { path?, commitish?, branch?, noTrack? }): Promise<string>`, `Repository.deleteWorktree(path, options?: { force?, label? }): Promise<void>`, and error codes `WorktreeContainsChanges`, `WorktreeAlreadyExists`, `WorktreeBranchAlreadyUsed`. No doc comments, no "proposed" markers in the fetched content. — [git.d.ts](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/git/src/api/git.d.ts)
- `git.openRepository` opens a repository outside the workspace folders via `model.openRepository(path, { openIfClosed: true, openIfParent: true })`. — [commands.ts](https://raw.githubusercontent.com/microsoft/vscode/main/extensions/git/src/commands.ts) (fetch read only the first 100k of ~200k characters; the createWorktree implementation/default path was not in the read portion)
- VS Code's own Agents window (public preview) can start each Copilot/Claude/Codex session in its own git worktree (v1.127-1.131 per a secondary source; location and naming not stated). — [DEV Community article](https://dev.to/leobaniak/copilot-in-vs-code-gives-each-agent-session-its-own-git-worktree-3j5n) (secondary source, not official); the release-notes search also surfaced a Worktree Cleanup page in the Agents window in 1.145/1.150 Insiders notes — [1.145 Insiders](https://code.visualstudio.com/updates/v1_145), [1.150 Insiders](https://code.visualstudio.com/updates/v1_150) (only the search-result summaries were read, not the pages; treat as unverified)
- Worktrees were first headlined in VS Code 1.103 (July 2025) per the release notes title in search results ("Check out multiple branches simultaneously with Git worktrees"). — [v1.103 notes](https://code.visualstudio.com/updates/v1_103) (search snippet only)
- The repo's extension declares `engines.vscode ^1.146.0` and CONTRIBUTING says VS Code 1.140+, so the worktree API (which predates both) is available on every supported VS Code. — `apps/vscode/package.json` (`engines`), `CONTRIBUTING.md` Prerequisites. (The API's exact introduction version was not verified.)

**Git CLI facts relevant to a WorktreeService** ([git-worktree manual](https://git-scm.com/docs/git-worktree), fetched)

- `git worktree list --porcelain` is a stable script format and "recommended ... with `-z`" so paths with newlines parse; records start with `worktree <path>`, then `HEAD`, `branch refs/heads/...`, or `detached`/`bare`, ended by an empty line. (The manual page does not state the git version that added `-z`.)
- `add` refuses a branch already checked out in another worktree, or a path already assigned but missing, unless `--force`; `--lock` locks without a race.
- `remove` only removes clean worktrees (no untracked files, no modified tracked files) unless `--force`; submodule worktrees need `--force`; locked ones need `--force` twice; the main worktree can't be removed. `prune` removes admin data for missing working trees; `repair` re-links moved main/linked trees; `lock` is for worktrees on non-always-mounted media.
- `worktree.useRelativePaths=true` implies `extensions.relativeWorktrees` and is incompatible with older Git. `extensions.worktreeConfig` makes older git refuse the repo.

### Inferences

- **What works unchanged outside open workspace folders:** agent spawn with cwd = worktree (Node spawn, ACP cwd is just a path); HOA's `FsStat/FsReadFile` etc. (Node fs); `git` run with `cwd`; opening a file inside the worktree via `vscode.open` (VS Code can open any file URI in an editor tab, though it will not be in the Explorer tree); `OpenFile` of a worktree _directory_ calls `revealInExplorer`, which only works for folders inside the workspace, so a worktree outside the open folders will not reveal (not verified in a running VS Code; mark as likely). A more useful action is `vscode.openFolder` (new window) or `workspace.updateWorkspaceFolders` (adds a folder; if it is the first folder it restarts the extension host, see ADR 0004), neither of which HOA uses today.
- **What is limited/needs handling:** (1) **Membership/visibility.** The VS Code window only lists rows with `projectId === windowProjectId` (`sessionListScope.ts:38`). Worktree sessions created from that window and stamped with the window Project will appear there; sessions created on desktop in a worktree cwd will appear in the window only if stamped with the main-repo Project. A window opened _on the worktree folder_ gets a different Workspace cwd and therefore (via `ensureProject`, `trackSession.ts:32`) a _new_ Project at the worktree path, splitting the sessions unless worktree-to-main-repo resolution is added to the window's Project selection (`inferProject(..., { windowOnly: true })`). (2) **SCM/diff/watchers:** HOA has no SCM view or watchers, so nothing of HOA's breaks. VS Code's own SCM view will not show a worktree repo unless it is opened/detected (`git.detectWorktrees` default is off per docs: only worktrees created in VS Code are listed; `git.openRepository` can open an external one). Agent edits made in a folder VS Code has not opened produce no SCM decorations and are not diffable in the Changes UI. (3) **Workspace Trust:** the extension declares no trust capabilities; VS Code's default for an extension without `capabilities.untrustedWorkspaces` is to be disabled in untrusted workspaces. That default is documented VS Code behavior but not cited in this pass. A worktree folder outside a trusted workspace is a separate trust scope if opened as its own window (not verified). (4) **Remote windows** are unsupported entirely (ADR 0005), so worktrees on a remote filesystem are out of scope for v1.
- **Interop options:** (a) **Ignore VS Code git** and run `git worktree` directly (simplest, same implementation as desktop; VS Code will notice nothing until the folder is opened); (b) **Use `vscode.git` API** for create/list/delete when running in VS Code (VS Code then lists them as repositories and `git.worktreeIncludeFiles`/symlink settings are honored), through a new extension-host Host IPC verb; cost: a second implementation, a hard dependency on the built-in git extension being enabled, API v1 only and undocumented comments, and VS Code, not HOA, picks defaults (location prompt). (c) **Read-only interop:** list via `RepositoryState.worktrees` to discover VS Code-created worktrees (which may live anywhere) for ownership resolution; `git worktree list` from any worktree already returns them, so (c) is unnecessary for discovery. Recommendation: (a) for create/remove, `git worktree list` for discovery; (b)/(c) only if the "Open worktree in VS Code" UX is wanted.
- **Do not** make `~/.hoa/worktrees` mandatory in VS Code: users who already use VS Code's Create Worktree will have worktrees in arbitrary locations; discovery by `git worktree list` handles both.

### Gaps

- Default location VS Code uses for "Create Worktree" is not stated in the fetched sources (the commands.ts fetch did not reach the implementation); not established here.
- Not verified: (i) whether `revealInExplorer` on a path outside workspace folders silently no-ops; (ii) the Workspace Trust default for an extension with no declaration; (iii) the version that introduced the git extension worktree API and whether `createWorktree`'s `path` option can point outside the workspace; (iv) the 1.150/1.145 Agents-window Worktree Cleanup claims (search snippets only). The research tool could not run VS Code.
- No source on how VS Code's Agents window records session-to-worktree ownership.

---

## Q5. Ownership: how would "sessions on worktree branches owned by the Project whose single cwd is the main repo" fit the current Project/session model?

### Takeaway

Ownership is already stored per session, not derived from cwd: the sessions table has independent `cwd` and `project_id`, `createTrackedSession` accepts an explicit `{ _tag: 'project', projectId }`, and "the session's cwd is never used to guess [the Project] once it has one". So a worktree session can already belong to the main-repo Project if created with that membership. What is missing is (a) the cwd (worktree path) as a first-class create input in the UI that keeps the Project's id (editing cwd by hand clears `projectId`), (b) worktree to repo-root resolution for _inference_ (Import, unmatched legacy, windows opened on a worktree), and (c) an Import path (`session/list` is per cwd).

### Cited Findings

- Glossary: "The stored `projectId` decides which Project a session reads as; the session's cwd is never used to guess it once it has one. A Handoff target or fork inherits its source's membership." — `apps/desktop/GLOSSARY.md` ("Project membership")
- `projectOfRecord`: stored `projectId` wins, else `inferProject` by exact cwd equality (`project.cwd === record.cwd`) with matching additional-directory set, falling back to any directory Project at that cwd (desktop) or only a no-extra-dirs Project (`windowOnly`, VS Code). — `libs/ui/src/host/projectResolution.ts:73-106`
- Path comparison is exact string equality after trailing-separator normalization only. — `libs/hoa-home/src/projectPaths.ts:11-17`, `libs/ui/src/host/projectResolution.ts:87`
- Creating a session picks `{ project, projectless, inherit }` membership. — `libs/hub/src/storeProtocol.ts:106-112` (`StoreMembershipInput`), `createTrackedSession` at `storeProtocol.ts:233-243`
- UI: a Virtual session's cwd edited by hand clears its `projectId` ("no longer names the Project it was picked from"); picking a Project sets cwd + `projectId`. — `libs/ui/src/atoms/virtualSession.atoms.ts:934-935,947-959,849-851`
- Project uniqueness: unique `(cwd, dirs_key)` for directory Projects; `dirs_key=''` means no default Additional directories. — `libs/hub/src/database/migrations.ts:15-35`, `libs/hoa-home/src/projectPaths.ts:47-52`
- Handoff targets and forks already can sit in a Project distinct from their cwd, e.g. "A Handoff target joins the Project the user picked as its destination". — `docs/adr/0006-hub-store-over-clients.md`, `libs/ui/src/host/handoffLocation.ts:1-30`
- Workstreams can span Projects and have planned default cwd (#566); "Orphan" returns a session "under its cwd's Project" per glossary (path wording; the code path `orphanFromWorkstream` was not read). — `apps/desktop/GLOSSARY.md` ("Orphan"), `libs/hub/src/database/migrations.ts:41-50` (`default_cwd`)

### Inferences

- Minimal model: keep Project = main repo path; new worktree session = `createTrackedSession { membership: project(mainRepoProjectId), cwd: worktreePath }`. The existing store and listing (`isReadyProjectRecord` is by `projectId`) need no schema change. Complexity lies in the UI/atom flow (cwd and Project selected independently, the "cwd edited by hand clears projectId" rule), session activation/Bind keys (cwd is part of the Bind key, `virtualSession.atoms.ts:200-244`), and Session History grouping/captions (`cwdCaption` shows only the basename, so a worktree's directory name should be human-friendly).
- Automatic ownership of _foreign_ sessions (created outside HOA or on a worktree created by another tool) needs a resolver: `git rev-parse --git-common-dir` / `git worktree list` on the cwd to find the main worktree path, then `inferProject` against Projects. This requires git on the Import/boot path and is where path normalization hurts (see Q6).
- Worktree sessions disappearing from Import: `session/list` takes one cwd, so importing for a Project would need to list the main cwd _and_ each worktree path (from `git worktree list`) and attribute rows to the Project, analogous to how Workspace projects "stamp" first-folder rows (ADR 0022 "Listing").

### Gaps

- Not read: `workstreams.atoms.ts` orphan implementation, Import atoms (`importSessions.atoms.ts`), and how sessions are grouped in `groupAndSortSessionsForNav.ts` for rows whose cwd differs from the Project cwd.
- `trackedSessions.ts` rule for a stored row whose `projectId` Project is archived/missing: only the `projectOfRecord` doc was read.

---

## Q6. Windows/macOS path concerns noted in repo rules

### Takeaway

The repo rule is: unit tests must build paths with `join()`/`resolve()` so they pass on Windows and macOS, preserving raw segments only for traversal tests. The source has several Windows-aware helpers, but Project identity compares exact strings, which git output (forward slashes, symlink-resolved) will violate.

### Cited Findings

- AGENTS.md rule: "Cross-platform paths in unit tests: Build file paths and expected paths with platform-aware helpers such as `join()` and `resolve()` ... Preserve raw path segments when testing traversal or other intentionally malformed paths." — `AGENTS.md` ("Coding Style"). Example of host-agnostic checks pinned in TS: `tauriShellScope.test.ts:60-72` joins with `'/'` for the npm validator regex (the validator uses `[^\n]*/\.hoa/` with forward slashes; on Windows the install `--prefix` would also need forward slashes) — `apps/desktop/src-tauri/capabilities/default.json:117-119`.
- Windows-aware path code: `isAbsoluteProjectPath` accepts POSIX root, UNC and `C:\`/`C:/`; `normalizeProjectPath` keeps a `C:\` drive root separator; `defaultProjectName` splits on both separators. — `libs/hoa-home/src/projectPaths.ts:11-34`; ACP cwd check `isAbsoluteCwd` handles `\\\\` and drive letters. — `libs/ui/src/atoms/virtualSession.atoms.ts:391-393`
- Windows executable resolution adds `.exe/.cmd` candidates. — `libs/ui/src/host/findExecutableOnPath.ts:17-24`; Tauri VS Code detection uses `code.cmd` on Windows. — `apps/desktop/src-tauri/src/lib.rs:305-327`
- Desktop tree-kill is Unix-only. — `apps/desktop/src-tauri/src/lib.rs:405-422`
- Shell scope allows `$USERPROFILE`/`C:/...` roots only for `fs:allow-exists` probes of tool paths. — `apps/desktop/src-tauri/capabilities/default.json:19-36`
- The shell plugin invokes the allow-listed `cmd` name; the `npm` entries show per-argument `validator` regexes. — `default.json:101-126`
- Hub discovery file mode 0600 "is not enforced" on Windows. — `docs/adr/0003-shared-mcp-hub-detached-from-clients.md`
- Git side (manual, [git-worktree](https://git-scm.com/docs/git-worktree)): `worktree list --porcelain -z` is recommended because paths may contain newlines; worktree admin links use absolute paths unless `worktree.useRelativePaths`.

### Inferences

- Likely pitfalls (not verified by running): git prints paths with forward slashes on Windows (`C:/Users/...`) while HOA stores `fsPath`/OS paths with backslashes; Windows drive-letter case and macOS `/tmp`->`/private/tmp` or `/var`->`/private/var` symlink resolution can make `git worktree list` paths differ from the stored Project cwd, defeating `project.cwd === record.cwd`. A canonicalization seam (realpath + separator normalization + case-folding on win32/macOS) is needed before any repo-root comparison, and tests must use `join()`/`resolve()` per AGENTS.md.
- Long paths on Windows (`~/.hoa/worktrees/<repo>/<name>` plus deep repo trees can exceed 260 chars; git's `core.longpaths`) are a risk for the `~/.hoa/worktrees` location. This is general git/Windows knowledge, not sourced here.
- Tauri shell scope entries for `git` are argv-based, so no shell quoting problem; Windows `git.exe` resolved via PATH from `fix_path_env` is no-op on Windows ("No-op on Windows", `lib.rs:440`).

### Gaps

- No Windows machine/CI evidence for git behavior was gathered; repo CI config was not read.

---

## Q7. Analytics/telemetry/test requirements for a new "create worktree" user action

### Takeaway

Per AGENTS.md and root ADR 0004, a create-worktree action needs: a new closed-catalog event builder (names/properties allowlisted, no paths/branch names), one `trackEvent` pipe stage next to the action's root span (success-only), `Redacted` for paths/branch names in logs, a root span, `it.effect` tests with the recording Analytics layer, and an update to the catalog canary test. Remove/discover are not "user actions" requiring events unless user-triggered.

### Cited Findings

- AGENTS.md "Telemetry": new user-facing actions get an Analytics event from the closed catalog `libs/ui/src/analytics/catalog.ts` via `trackEvent` as one extra `pipe` stage next to the action's root span (success only); add a builder to the catalog; never call `makeAnalyticsEvent` elsewhere or add a free-form event; event properties allowlisted only (launch target, counts, closed unions; never prompt text, titles, paths, URLs, ids, option names or agent text); exception: when the event needs data computed inside the action, call `captureEvent` mid-generator, after the last failure point, still built from the catalog; new Effects follow existing span and log conventions (user action roots get a root span, private data in logs wrapped in `Redacted`); unit tests never provide a real analytics or OTLP layer, use the recording layer. — `AGENTS.md` ("Telemetry"), `docs/adr/0004-analytics-events-separate-from-otlp.md`
- Catalog conventions: snake_case `object_action` past tense; builders take narrow typed inputs, e.g. `sessionForked = onLaunchTarget('session_forked')`, `projectCreated(kind: 'directory' | 'workspace_file')`, `sessionDirectoriesChanged(directoryCount)`. — `libs/ui/src/analytics/catalog.ts:1-12,19-21,64-82`
- `trackEvent(event, didAct?)` is the pipe stage; `captureEvent` is the mid-generator form. — `libs/ui/src/analytics/trackEvent.ts:9-21`
- Pattern at an atom root: `forkSession(...).pipe(trackEvent(sessionForked(arg.launchTarget), Boolean), rootSpan('forkSessionAtomFn', arg))`; archive: `archiveProject(...).pipe(trackEvent(projectArchived()), rootSpan('archiveProjectAtomFn'))`. — `libs/ui/src/atoms/sessionLifecycle.atoms.ts:38-40,70-77,89`; mid-generator example: `yield* captureEvent(sessionCreated(launchTarget))` — `libs/ui/src/atoms/virtualSession.atoms.ts:871`
- Tests: recording layer `libs/ui/src/analytics/recordingAnalytics.testing.ts`; a canary test plants a free-text marker (`CANARY-free-text-marker`) in cwd/title fields the triggers can see and asserts it reaches no event; new triggers should be added to its setup. — `libs/ui/src/analytics/analytics.test.ts:1-60`, `docs/adr/0004-analytics-events-separate-from-otlp.md`
- Logs/privacy: private data wrapped in `Redacted` at source (cwd already done: `Effect.annotateLogs({ cwd: Redacted.make(cwd) })`). — `libs/ui/src/atoms/virtualSession.atoms.ts:454,806`, `docs/adr/0002-private-data-redacted-at-source.md`; the Tauri spawner logs a command as `Redacted.make(...)` and masks `Redacted` args. — `libs/context-services-tauri/src/ChildProcessSpawnerLive.ts:122-123,140`
- Effect tests: use `it.effect` from `@effect/vitest`, never `Effect.runPromise` in async `it`; prefer `layer(...)`; never assert on logs; never provide OTLP layers. — `AGENTS.md` ("Effect tests")
- Other mandatory checks from AGENTS.md for any change: Oxlint `--fix` per package, `pnpm run fmt`, `pnpm run local-ci`; PR title `<Tag>: <desc>` with `Closes #215`; theme tokens must be required fields (any new color); no `<TextField label>` (wrap in `<FieldLabel>` or use `placeholder` + `aria-label`); mutually exclusive options as overloads/discriminated unions; don't hand-edit `pnpm-lock.yaml` or `.agents/`; the Hub's exact protocol match applies if a new hub store op is added (`docs/adr/0005`, `0006`; `libs/hub/src/storeProtocol.ts`).
- Glossary/ADR homework: new terms (e.g. Worktree, Worktree root) belong in the relevant `GLOSSARY.md` (`apps/desktop`, `libs/ui`, `libs/hoa-home`), and a decision like "where worktrees live" merits an ADR (`docs/adr/` system-wide or `libs/hoa-home/docs/adr/`), per the AGENTS.md "Domain docs" pointer (`docs/agents/domain.md`).

### Inferences

- **Concrete "create worktree" checklist:**
  1. Catalog builder, e.g. `worktreeCreated = (launchTarget?) => makeAnalyticsEvent('worktree_created', {...})` with only closed-union properties (for example `source: 'new_session' | 'manual'`, `base: 'new_branch' | 'existing_branch'`, host: already in the event envelope? Not verified). No branch name, no path, no repo name, no Project id. One event per user action, success only.
  2. Atom `worktreeCreateAtomFn` (or part of the new-session flow) `.pipe(trackEvent(worktreeCreated(...)), rootSpan('createWorktreeAtomFn'))`; if worktree creation is a sub-step of `session_created`, either fold in a boolean property on `sessionCreated` (changing a shared builder) or use a separate event after the last failure point with `captureEvent`. Decision for the maintainer.
  3. `Redacted` for repo path, worktree path, branch name in logs/annotations and in the Spawner's `command` line (already `Redacted.make` of the whole string, but `ChildProcess.make` args that contain paths should be wrapped in `Redacted` per `ChildProcessSpawnerLive.ts:140`'s `Redacted.isRedacted(arg)` handling).
  4. Tests: pure parser tests (plain `it`), service tests with `it.effect` + mock spawner; atom test with the recording Analytics layer asserting exactly one `worktree_created` event on success and none on failure; extend the canary test with a worktree path/branch marker.
  5. Optional events for remove/open-in-IDE actions follow the same rule (`worktree_removed`, `worktree_opened`) if they are user actions; not implied by the issue.
- Because both hosts share `libs/ui` atoms, one catalog entry and one atom serve both apps; the `Analytics` host service is already composed in both Hosts. — `libs/context-services-tauri/src/TauriServices.ts:36-45`, `libs/context-services/src/Analytics.ts`

### Gaps

- Whether `makeAnalyticsEvent` automatically stamps the host (desktop vs vscode) as an envelope property was not read (`makeAnalyticsLive(buildTarget, 'desktop')` in TauriServices suggests it does; `libs/analytics-posthog/src/PosthogAnalyticsLive.ts` not read).

---

## Summary view: can / can't / shouldn't / where complexity lies

**Can**

- Run `git` from shared code in both hosts through `ChildProcessSpawner` (VS Code today; desktop after adding `git` to `capabilities/default.json`).
- Put worktrees under `~/.hoa/worktrees` on desktop (covered by `fs:allow-home-write-recursive`) and VS Code (Node fs).
- Attach a worktree-cwd session to the main-repo Project via existing `createTrackedSession { membership: project }`; no hub schema change is needed for the basic model.
- Reuse `runCapturedProcess`, `fdListing`-style NUL parsing, `nodePrerequisite` probe, `trackEvent`/catalog, `hoa-home` path law.
- Interoperate with VS Code through its built-in git extension API v1 (`createWorktree`, `deleteWorktree`, `RepositoryState.worktrees`) if desired.

**Can't (today / without work)**

- Nothing: no git, worktree, branch or diff code exists; no UI surface for branches.
- Desktop cannot spawn `git` until the Tauri shell scope is edited; the scope is static (not user-configurable).
- Piped/shell commands: both spawners reject `PipedCommand`.
- Remote VS Code windows: unsupported (ADR 0005).
- Import (`session/list`) is single-cwd; worktree sessions are only found by also listing each worktree cwd.

**Shouldn't**

- Don't derive ownership by exact cwd string match for worktrees (git paths differ in separator, symlink resolution, case).
- Don't make VS Code's git extension a hard dependency or its worktree location HOA's source of truth (users create worktrees anywhere; discovery via `git worktree list`).
- Don't strip/encode ids into path segments under `~/.hoa` (package law); hash or allowlist the repo key.
- Don't put git in the Hub by default (broadens the Hub's remit and forces a protocol bump).
- Don't run `git worktree remove --force` or delete directories without validating the path is under `~/.hoa/worktrees` (or otherwise verified as a git worktree of the Project).

**Where complexity lies**

1. Canonical path identity across Windows/macOS/git output (Project matching, de-duplication, stored `cwd`).
2. Session/Project/cwd decoupling in the Virtual session flow (cwd edited by hand clears `projectId`; Bind key includes cwd; Import is cwd-keyed; VS Code window scoping by `windowProjectId` splits when a window is opened on a worktree).
3. Lifecycle: removal safety (dirty trees, locked worktrees, branches checked out elsewhere), pruning of stale admin entries, active sessions on a removed worktree.
4. Desktop spawn gating and Windows semantics; long-running `git worktree add` cancellation (Unix-only tree kill).
5. Telemetry/privacy: events must carry no branch/path, logs must `Redacted` them.
6. VS Code-only polish: SCM/Explorer visibility of an out-of-workspace worktree, `revealInExplorer` limits, Workspace Trust (all unverified here).
