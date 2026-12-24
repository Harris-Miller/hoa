# HOA codebase: Project / session / cwd / ownership model, and what issue #215 (git worktree handling) would need to change

Repo snapshot: `develop` at c9c90a89 (after PR #610). Read-only research; no repo files edited. Paths are relative to `/Users/harris/Projects/agent-github-watcher/agent-orchestrator`. Issue/PR sources are on `Harris-Miller/hoa` (fetched with `gh`); there are no public URLs other than the ACP spec page.

Headline: HOA already stores session-to-Project membership as an explicit `project_id` foreign key and never re-derives it from cwd once set. The store's `cwd` column is separate and mutable. Nothing in the repo knows about git worktrees. The hard part is not ownership. It is that ACP ties a session to its original `cwd`, so a "switch cwd" operation has no protocol-native form.

## Q1. What did PR #610 ship, and can "move session to worktree" be done via fork/handoff or via additionalDirectories?

### Takeaway

PR #610 lets the user edit a session's Additional directories while it is open (close, then resume/load with the new list) and exposes the same list in Fork and Handoff. It does not let the user change a session's primary cwd. A fork can already take a new `cwd` in the lifecycle function but the UI never passes one. Handoff cannot target an arbitrary cwd, only a Project's cwd or the source's cwd.

### Cited Findings

- PR #610 "Update: Edit Additional directories on an open session, Fork and Handoff" closes #531. It adds a composer-strip "+N directories" button (`SessionDirectoriesButton`) and dialog on every non-Virtual session in desktop and VS Code. — `gh pr view 610 -R Harris-Miller/hoa`, files list includes `libs/ui/src/components/sessionChat/composer/SessionDirectoriesButton.tsx`, `ForkDialog.tsx`, `libs/ui/src/atoms/sessionDirectories.atoms.ts`.
- Save behaviour (PR body and ADR 0027): an open, idle session whose agent can reload does `session/close` (awaited), marks the session inactive, edits the Tracked session record, then `reopenSession` (resume/load, Selection kept). A busy, inactive or non-capable session gets a record-only edit that applies on next Activate (ADR 0024). — `apps/desktop/docs/adr/0027-open-session-directories-apply-by-reload.md`; code `libs/ui/src/atoms/sessionDirectories.atoms.ts:58-99`.
- Failure semantics: if reopen fails after close, the previous record is restored and reopened; if that also fails the session stays inactive. PR "Merge Danger" says the blast radius is session lifecycle and there is no rollback if reopen fails. — ADR 0027; PR 610 body.
- Prompt cache: a reload restarts the agent-side session and may lose the prompt cache. The dialog warns about this. The ADR says this is "best-effort, not verified per Agent". — ADR 0027.
- ACP only accepts `additionalDirectories` on `session/new`, `load`, `resume` and `fork`. A live session cannot change them. — ADR 0024 `apps/desktop/docs/adr/0024-session-directories-edit-on-next-activate.md`. Schema fields: `libs/effect-acp/src/schema/agent.ts:128` (new), `:148` (load), `:169` (fork), `:215-216` (resume).
- ACP spec: `cwd` "MUST be used for the session regardless of where the Agent subprocess was spawned", "MUST remain the base for relative-path resolution", and is part of the effective root set `[cwd, ...additionalDirectories]`. A changed `additionalDirectories` is allowed on load/resume "as long as the request `cwd` matches the session's `cwd`", implying cwd must stay the same. The page says nothing about `session/fork`. — [ACP session-setup](https://agentclientprotocol.com/protocol/session-setup) (via WebFetch summary; I did not read the page verbatim).
- The repo says the same: ACP treats cwd as part of the session's identity; it must remain the primary working directory on later load/resume. — `apps/desktop/docs/adr/0005-user-selected-session-cwd.md`; glossary "Session cwd" `apps/desktop/GLOSSARY.md:97-99`. The edit UI shows cwd read-only: "Only the Additional directories [are editable]. The Session cwd (the session's identity under ACP's cwd rule) ... shown read-only." — ADR 0024.
- Activation always sends the stored cwd: `resolveSessionCwd(existingSession?.cwd, historyEntry?.cwd)` then `resumeSession(..., cwd, directories)` or `loadSession(...)`. — `libs/ui/src/atoms/sessionLifecycle.ts:262,339-340`.
- Fork: `forkSession(registry, {launchTarget, sessionId, cwd, directories?})` calls `forkOnAgent(launchTarget, sessionId, arg.cwd, directories)`, tracks the result with `inheritFrom` the source (so it joins the source's Project) and `origin: 'fork'`, then Activates it. — `libs/ui/src/atoms/sessionLifecycle.ts:537-593`. The UI only passes the source session's own cwd: `requestFork` sends `cwd: sessionCwd` (`libs/ui/src/components/sessionChat/useSessionChatSurface.tsx:151-163`). `ForkDialog` edits only directories (`libs/ui/src/components/sessionChat/composer/ForkDialog.tsx`). Fork is gated by `sessionCapabilities.fork` (`libs/ui/src/host/agentCapabilities.ts:24,129`).
- Handoff: target location is either `{_tag:'Project', project}` (cwd and default directories come from that Project via `requireProjectReady`, and the target joins that Project) or `SourceProject` (cwd = source cwd). There is no arbitrary-path option. — `libs/ui/src/atoms/handoff.atoms.ts:~517-545`, `libs/ui/src/host/handoffLocation.ts:1-40`; modal picker is Project-only (`HandoffModal.tsx:292-321`, "Add Project..." at `:321`, `:365-379`). Target Project: `delivery.projectId ?? source's projectId` (`handoff.atoms.ts:~318-335`).
- Handoff needs the source agent to call the hub tool `submit_handoff`, and is gated by the experimental setting `appOrchestratedAgentsEnabled`. It creates a new session with a seed prompt. — `apps/desktop/GLOSSARY.md` "Handoff" entry; `libs/hub/src/tools.ts:32`.
- Glossary for "Additional directories" says they are inherited by a fork, a Handoff target and a spawned subagent. — `apps/desktop/GLOSSARY.md:101-103`.

### Inferences

- Option A (keep primary cwd, add worktree as an additional directory) is implementable today with PR #610's reload path and no new protocol. Costs: the agent's relative paths, git operations in its shell, and project-instruction loading (`CLAUDE.md` / `AGENTS.md`) still resolve against the original cwd; the worktree is just another allowed root. Whether each adapter runs shell commands in the primary cwd only is not verified here (gap). Also the prompt-cache reset warning from ADR 0027 applies.
- Option B (fork into a worktree cwd) is nearly free at the lifecycle layer (`forkSession` already takes `cwd` and inherits Project membership, so a fork into a worktree path would stay in the parent Project automatically). Missing: a UI to choose cwd, plus confirmation that each adapter's `session/fork` accepts a different cwd (ACP page is silent; unverified). The result is a new session id with copied history. The old session stays at the original cwd, which is "fork into worktree", not "move".
- Option C (Handoff into a worktree) would need a new location variant (arbitrary cwd inheriting the source's Project). As it stands, picking a worktree via "Add Project..." creates a different Project and the target would be owned by that Project, the opposite of the desired ownership.
- Option D (true move: rewrite the record's cwd and `resume`/`load` with the new cwd) is not supported by the ACP text cited above (cwd must match the session's cwd) and the repo treats cwd as identity. Treat as unsafe or adapter-specific unless an adapter is proven to accept it.

### Gaps

- Not verified whether `claude-agent-acp`, `codex-acp`, `cursor-agent acp` or `agy_acp_server` accept a different `cwd` on `session/fork` / `session/resume` / `session/load`. The repo ADRs assert it must match but I found no repo evidence of an adapter test. Would require reading the adapter source or a live probe.
- The ACP page did not mention `session/fork`; fork is marked "Unstable" in this repo's schema (`libs/effect-acp/src/schema/agent.ts` comment on `ForkSessionRequest`).

## Q2. Issues #215, #185, #28, #409, #302, #594, #518: the Sessions / Workstreams / Orchestration vision, and does "Workstream" overlap with "worktree"?

### Takeaway

#215 has no body beyond one sentence and no comments. Workstream is a user-named cross-Project grouping of sessions, not a filesystem concept, so it does not overlap with git worktrees. Orchestration is a plan/milestone runner that explicitly puts "Automatic worktree ... provisioning" out of scope, so worktree handling is unowned by any planned feature.

### Cited Findings

- #215 "Git worktree handling and automation" (OPEN): body is only "Many apps create worktrees for the cwd's you work in but keep the chat sessions tied to the original cwd. Our app should have the same ability". No comments, no labels returned. — `gh issue view 215 -R Harris-Miller/hoa`.
- #185 "Workstreams Page" (CLOSED; parent #424; blocked by #409): a Workstream is a user-named group of sessions for one body of work; sessions can span Projects and contextless directories; no root session; each session belongs to at most one Workstream and appears only on the Workstreams page while it does; completion is the user's call (archive); sessions owned by an Orchestration never appear there. Closing comment by the owner: "#442 is enough to close this. The part it didn't do was spun off into a different issue: #400". — `gh issue view 185`.
- #28 "Orchestration Page" (OPEN): Orchestrations each have a Conductor session, Workers, Validators, and a plan of Milestones and tasks. "Ownership. Build on HOA's Tracked sessions from #409. Assign each Conductor, Worker, and Validator to its Orchestration at creation. Their ownership is permanent." Users choose "a default Project or contextless directory and identify exceptions by Milestone or task". "Support independent runs in parallel with existing directories and checkouts." Out of Scope includes "Moving, adopting, or individually archiving Orchestration sessions" and "Automatic worktree or service provisioning, remote execution, scheduled runs...". — `gh issue view 28`. Related comments: #567, #569 (read-only hub MCP tools).
- Companion research agrees: "Use the directory already chosen for a task and show it in the launch review. Automated worktree provisioning ... are follow-on ideas." — `docs/research/2026-12-05-issue-28-orchestration-comparison.md:43`. It notes Orca's coordinator assigns workers to existing or separate worktrees (`:12`).
- #409 "Track only session created by App" (CLOSED): decision to keep Projects opt-in and track only sessions the user creates in-app or Imports from `session/list` for a Project cwd. `session/list` is called only from Import. Tracked session = durable per-launch-target-and-cwd record, the only source for Session History. It anticipates `~/.hoa/contextless/{dir_per_session}` for #400 as out of scope. — `gh issue view 409`.
- #302 "Set up Alpha releases" (CLOSED): gitflow, semantic-release from `v*` tags, versions never set by hand, first release 0.1.0, Alpha patch-only. Not relevant to worktree design except that any #215 PR follows `docs/gitflow.md` (title `<Tag>: <desc>`, branch from `develop`). — `gh issue view 302`; `CLAUDE.md` top-level instructions.
- #594 "Remove the legacy JSON import after the one-time SQLite migration" (CLOSED): the throwaway JSON importer is removed; no code path reads `projects.json`, `tracked-sessions.json`, `pinned-sessions.json` or `workstreams.json`; HOA "has no other user". — `gh issue view 594`. Confirmed in `libs/hoa-home/docs/adr/0012-project-identity-and-archive.md` ("their first-start import was removed in #594").
- #518 "Hub-owned SQLite state" (CLOSED): moves Projects, Tracked sessions, Pins, Workstreams into a hub-owned SQLite DB. Problem statement itself lists "Projects are identified by their path. A Project is a cwd, and a session belongs to a Project only by matching its cwd" as a defect it fixed, and the new model gives Projects stable ids. It also says that in live dev, "every commit and worktree on a branch shares one" branch database (this is about HOA's own dev DB, not user worktrees). — `gh issue view 518` (body lines on "Projects are identified by their path" and "Database selection").
- Glossary: "Workstream: A named, user-created collection of sessions (across Projects and launch targets). A session belongs to at most one Workstream." "Orphan: ... returns to the Sessions Page, under its cwd's Project." The Sessions Page lists only sessions no Workstream owns while Experimental: Workstreams is on. — `apps/desktop/GLOSSARY.md:515-540`; `libs/ui/GLOSSARY.md:343-344`.
- `workstreams` table has `default_cwd` and `default_additional_directories` columns, but I found no code reading or writing them outside the migration. — `libs/hub/src/database/migrations.ts:44-54` (grep over `libs`/`apps` for `default_cwd`/`defaultCwd` returned only that line).
- Three-pages vision per memory notes: Sessions / Workstreams / Orchestration pages with isolated session ownership (#185/#28/#409). — user memory `three-pages-vision.md` (not independently re-verified beyond the issues above).
- The user's memory notes say pre-alpha: no migrations or back-compat; #518 follow-up; JSON import throwaway (#594). — `MEMORY.md` entries "Pre-alpha scope", "0.1.0 after #518".

### Inferences

- "Workstream" and "worktree" are orthogonal. A Workstream is membership (`sessions.workstream_id`), independent of `project_id` and cwd (`libs/hub/src/database/migrations.ts:59-78`). A worktree is a filesystem location. The only touchpoint is a possible future "Workstream default cwd" (unused columns exist) and Orchestration's per-task directory choice, which would be a natural consumer of app-managed worktrees but is explicitly deferred in #28.
- Because Orchestration ownership is "permanent, assigned at creation" and Workstream ownership is a separate exclusive-membership table, worktree-to-Project ownership should be a third, independent axis (Project membership) and not be modelled via either of those.
- Naming collision risk: the user-facing term "Workstream" may be confused with worktree in docs/UI; keep "worktree" strictly the git concept.

### Gaps

- #215 has no maintainer design notes, so the user's four wishes (a)-(d) have no prior in-repo spec. I did not find a #400 body read (only referenced). #424 (parent) was not read.
- I did not read #567/#569 bodies. #569 (hub MCP read tools) is relevant to option (c) below.

## Q3. How is a session attributed to a Project today (exact cwd match? list filtered by cwd? persisted mapping)? Single-cwd vs multi-cwd Projects?

### Takeaway

Attribution is a persisted foreign key (`sessions.project_id`) set once at track time (caller-supplied, inherited, or inferred by exact cwd match) and never re-derived from cwd afterward. Inference by cwd is exact string equality (after trailing-separator normalisation) and falls back to nothing, so a worktree-cwd session with no explicit project would be projectless/unmatched today. `session/list` is not used for attribution; it is only used by Import, one exact cwd at a time.

### Cited Findings

- Schema: `projects(id, name, kind 'directory'|'workspace', cwd, workspace_file, dirs_key, ordinal, pinned_at, archived_at, created_at)` with unique index `(cwd, dirs_key)` for directory Projects and unique `workspace_file` for Workspace projects; `project_directories(project_id, ordinal, path)`; `sessions(launch_target, session_id, cwd, revision, project_id → projects, workstream_id → workstreams, project_membership IN ('project','unmatched_legacy','projectless'), origin IN ('unknown','created','imported','handoff','fork'), payload JSON, ...)` with `CHECK ((project_membership='project') = (project_id IS NOT NULL))`. Only one migration exists, `0001_initial`. — `libs/hub/src/database/migrations.ts:9-110`.
- Glossary: "Project: A named, stable identity for a directory and its default Additional directories, or a Workspace project. Projects can share a name or cwd; identical directory and Additional-directory sets identify one Project." — `apps/desktop/GLOSSARY.md:133-135`. "Project membership ... The stored `projectId` decides which Project a session reads as; the session's cwd is never used to guess it once it has one. A Handoff target or fork inherits its source's membership." — `apps/desktop/GLOSSARY.md:285-286`.
- ADR: "A Tracked session stores its Project and optional Workstream membership, so renames and directory edits do not move sessions between Projects." — `libs/hoa-home/docs/adr/0012-project-identity-and-archive.md`.
- How a new session gets its Project (`projectOfNewSession`): (1) the caller's `projectId` (Virtual session's chosen Project, Handoff destination, Import's Project); (2) `inheritFrom` the source's row (Handoff/fork); (3) VS Code: `ensureWorkspaceProject(cwd)` get-or-create when cwd equals the window's Workspace cwd; (4) else `inferProject(projects, entry, {windowOnly})`. — `libs/ui/src/atoms/trackSession.ts:51-71`.
- `inferProject`: Workspace project by workspace file; else directory Projects with `project.cwd === record.cwd` (exact equality), matching the same Additional-directory set, else the one with none, else (desktop only) the first at that cwd. No prefix/parent/git-root logic. — `libs/ui/src/host/projectResolution.ts:73-94`. `projectOfRecord` uses the stored `projectId` if present, else `inferProject` — `:100-106`. Paths compare exact after trailing-separator normalisation (no symlink/case folding). — `libs/hoa-home/docs/adr/0007-projects-replace-tracked-cwds.md` (marked superseded for storage but the exact-compare rule is carried in `normalizeProjectPath`; `libs/hub/src/store/hubStore.ts:264,286`).
- Store: `createTrackedSession` accepts `membership: project | inherit | (none -> projectless)`; `inherit` copies the source's `project_id` and membership and workstream. — `libs/hub/src/store/hubStore.ts:420-480`. `updateTrackedSession` rewrites `payload` and `cwd` with an optimistic `revision` check but does not touch `project_id`. — `libs/hub/src/store/hubStore.ts:493-500`. The wire ops list has no "set session project" verb; Project ops are create/ensure/rename/pin/archive/setProjectDirectories/setProjectWorkspaceFile. — `libs/hub/src/storeProtocol.ts:~195-300` (`archiveProject`, `ensureProject`, `setProjectDirectories`, `setProjectWorkspaceFile`, `updateTrackedSession`, `adoptSession`, `orphanSession`).
- Project uniqueness: `findCollision({cwd, dirsKey})` — two Projects can share a cwd if their Additional-directory sets differ. — `libs/hub/src/store/hubStore.ts:185-191,264-278`.
- Scope of listing: desktop `Projects` scope shows rows whose `projectId` names a ready, unarchived Project; VS Code `Cwd` scope shows rows whose `projectId === windowProjectId`; `Skip` shows none. — `libs/ui/src/host/sessionListScope.ts:23-38`. A row with a null/unknown project id is invisible on desktop ("A session that matches no Project has no group (it is not listed, searchable or adoptable either)", ADR 0022).
- `session/list` use: only the Import panel, one exact cwd (the Project's cwd, or VS Code's Workspace cwd), merged across launch targets. — `libs/ui/src/atoms/importSessions.atoms.ts:343`, `libs/ui/src/host/sessionListScope.ts:64-65`, `ImportSessionsPanel.tsx:44-77`. Imported rows get the confirming Project (`importSessions.atoms.ts:~185-191`). Desktop ADR 0022 says Import on a Workspace project lists only its first folder.
- AIR session-index extension: the agent can report `agentWorktree` per row and accept `includeWorktrees` in `_meta.jetbrains.air.list` plus a `sessionWorktrees` capability, but HOA reads neither ("No `agentWorktree` / `includeWorktrees` hits"). — `docs/research/2026-11-18-acp-jetbrains-air-capabilities.md:83,255,258,321`.
- Multi-cwd vs single-cwd: a "Project with a single cwd" = a directory Project (`kind='directory'`, one `cwd`, optional default Additional directories in `project_directories`). A multi-folder Project = a Workspace project (`kind='workspace'`, a `.code-workspace` file) whose session cwd is the file's first `file:` folder and the rest are Additional directories. — `libs/ui/src/host/projectResolution.ts:43-53`; ADR 0022. Additionally a directory Project may have default Additional directories; this makes it "single cwd, several directories" and is distinct from a Workspace project. Wishes (a) therefore applies cleanly to directory Projects, and needs a rule for whether a Project with default Additional directories and a Workspace project count.
- VS Code: window Project is exactly the directory Project at the Workspace cwd with an empty default-directory set; the window lists rows by that Project id, "whether or not that Project is archived on desktop". A session started in a different VS Code window opened on a worktree folder would take `ensureProject(cwd=worktreePath)`, creating a separate Project. — `apps/vscode/docs/adr/0006-select-project-by-exact-identity.md`; `libs/ui/src/atoms/trackSession.ts:19-46`.

### Inferences

- Because membership is stored, "Project owns all sessions created on worktrees of that cwd" can be implemented at the single point where a new session picks its Project (`projectOfNewSession` / `inferProject`), with no schema change: add a "worktree path resolves to parent Project" step before or after exact matching. The same function covers desktop create, Import, Fork and VS Code.
- The VS Code branch (`ensureWorkspaceProject`) runs before `inferProject` and keys purely on the window cwd, so a VS Code window opened directly on a worktree folder would create a new Project at the worktree path unless that code asks "is this cwd a worktree of an existing Project?". This is the main place requirement (b) differs between hosts.
- A persisted `worktree path -> projectId` mapping is optional when resolving is deterministic via `git worktree list` / the common git dir; it becomes necessary only if (i) the worktree is deleted or unreadable while sessions remain (the stored `project_id` already preserves ownership for existing rows), or (ii) app-managed worktrees need metadata (branch, created-by-session, cleanup state).
- Import is cwd-exact, so sessions an agent or other tool created in a worktree cwd will not appear when importing the parent Project, unless Import is extended to also list each known worktree's cwd (and `session/list` supports a different cwd per call, which `listSessionsPayload` already takes as a parameter).

### Gaps

- I did not verify what `normalizeProjectPath` does exactly (trailing separators only vs more). Not read.
- Did not confirm how the Virtual session picks `projectId` when the user chooses a raw directory via the New session launcher (`virtualSession.atoms.ts:~849-960`); skimmed only.

## Q4. Which agent provider adapters ship, and how are they spawned?

### Takeaway

Four launch targets: Codex and Claude via Node ACP adapters downloaded by the user into `~/.hoa/providers/<id>/runtime/<version>/`, plus beta-gated Cursor (native `cursor-agent acp`) and Antigravity (managed `agy_acp_server`). The provider subprocess is not started in the session cwd; the session cwd travels in the ACP request. So worktree switching is a per-session ACP parameter, not a process-spawn concern.

### Cited Findings

- `AgentLaunchTarget = 'antigravity-acp' | 'claude-agent-acp' | 'codex-acp' | 'cursor-acp'`; Antigravity and Cursor are enabled only when compile-time `HOA_ANTIGRAVITY_BETA` / `HOA_CURSOR_BETA` is `'true'` (historical: the Antigravity flag was later removed, Antigravity is now always on); Claude and Codex are always on. — `libs/ui/src/host/agentLaunchTarget.ts:9-44`.
- Glossary: ACP adapter = stdio process for `codex-acp` and `claude-agent-acp`; Provider runtime = user-downloaded npm install under `~/.hoa/providers/<id>/runtime/<version>/`; Vendor CLI (`codex`, `claude`, `cursor-agent`) must be on PATH; Native ACP agent = Cursor (`cursor-agent acp`) or Managed ACP Agent (Antigravity `agy_acp_server`). — `apps/desktop/GLOSSARY.md:350-395`; ADR 0013 `apps/desktop/docs/adr/0013-native-cli-acp-launch-targets.md`; ADR 0017 on user-installed runtimes.
- Spawn: `makeVendorCliAdapterCommand` passes the vendor CLI path in an env var (`CLAUDE_CODE_EXECUTABLE`, `CODEX_PATH`) to the Node adapter; Cursor is `ChildProcess.make('cursor-agent', ['acp', ...])`; Antigravity uses the pinned command from `current.json` with a controlled env (`GEMINI_HOME`, `BROWSER` helper). — `libs/ui/src/host/acpLaunchCommand.ts:41-52,84-97,101-130,134-162`.
- Glossary "Host cwd": "The Tauri host process current working directory ... Used for provider launch ... not a session's project context." — `apps/desktop/GLOSSARY.md:400-402`. ACP spec: cwd "MUST be used for the session regardless of where the Agent subprocess was spawned" ([ACP session-setup](https://agentclientprotocol.com/protocol/session-setup)).
- Capability flags are read once at initialize: `sessionAdditionalDirectories`, `sessionClose`, `sessionFork`, `sessionResume` (resume disabled for `neverResume` providers such as Cursor), etc. — `libs/ui/src/host/agentCapabilities.ts:22-56,125-133`. Fork, Archive, Rename are refused by the Harness when capabilities lack them. — ADR 0013 amendment.
- One agent connection per launch target serves sessions across many cwds ("lets one agent connection own sessions across multiple projects"). — ADR 0005.
- VS Code runs only in local windows (remote windows get a static message). — `apps/vscode/docs/adr/0005-local-windows-only.md`. Relevant to worktrees: `git worktree` and `~/.hoa/worktrees` assume a local filesystem.

### Inferences

- Because a single agent connection serves many cwds, and cwd arrives per `session/new|load|resume|fork`, no provider restart is needed to put a new session in a worktree; app-side worktree creation is provider-independent, which matches wish (d).
- Each of the four adapters would need individual checks for behaviour when `cwd` differs from the original on load/resume/fork (gap above). Cursor never resumes (always `session/load`), so Cursor's behaviour would differ.

### Gaps

- Did not inspect the adapter packages themselves (not in repo; downloaded at runtime). No evidence about their worktree features (e.g. Claude Code's `--worktree`, Codex app worktrees). That is likely covered by another researcher.

## Q5. How are session cwd and additionalDirectories stored and passed to ACP new / load / resume / fork?

### Takeaway

cwd is stored twice (SQL `sessions.cwd` column plus `payload.cwd` in the Tracked session JSON) and is passed unchanged from the record/live snapshot on every ACP lifecycle call. Additional directories live only in the record `payload` (`additionalDirectories`, `directoriesEdited`, `workspaceFile`) and are sent only to agents advertising the capability.

### Cited Findings

- Record shape: `TrackedSessionPayload = Struct({cwd, sessionId}) + open Record<string, unknown>` (carries `additionalDirectories`, `directoriesEdited`, `workspaceFile`, `_meta.archived`, handoff lineage, system prompt snapshot...). — `libs/hub/src/storeProtocol.ts:53-58`. `StoreTrackedSession` returns `cwd`, `projectId`, `projectMembership`, `workstreamId`, `origin`, `revision`, etc. — `:60-80`.
- `createTrackedSession` writes `cwd` from `record.cwd`; `ordinal` is a per-(launch target, cwd) count. — `libs/hub/src/store/hubStore.ts:453-470`. `updateTrackedSession` sets `cwd = payload.cwd` under a revision check. — `:493-500`.
- ACP schemas: `NewSessionRequest/LoadSessionRequest/ForkSessionRequest/ResumeSessionRequest` all have `cwd: string` (required) and `additionalDirectories?: string[]`; `ListSessionsRequest` has optional `cwd`. — `libs/effect-acp/src/schema/agent.ts:126-230`.
- Activate: cwd = live session cwd, else history row cwd (`resolveSessionCwd`); directories = `resolveSessionDirectories` (edited record wins; unedited Workspace-file sessions re-read the file via `currentWorkspaceDirectories`, "the cwd itself never changes"); `resume` when the agent supports it and a local transcript exists, otherwise `load`. — `libs/ui/src/atoms/sessionLifecycle.ts:180-200,262,306-340`; ADR 0004, ADR 0026.
- Directories inheritance: fork inherits source directories unless overridden; Handoff target inherits source's edited marker; spawned subagent starts in caller's cwd or an absolute `cwd` the agent passes, plus optional `additionalDirectories`. — `sessionLifecycle.ts:537-562`; `libs/ui/src/host/handoffLocation.ts:44-56`; `libs/ui/src/host/spawnSubagentHandler.ts:35-62`; `libs/hub/src/tools.ts:50-56` (tool description).
- New-session path: Virtual session holds `cwd`, `additionalDirectories`, `projectId`, `workspaceFile` in a blob; on first prompt it materializes via `session/new` and tracks with the Virtual's Project. — `libs/ui/src/atoms/virtualSession.atoms.ts:98,144-151,309,1353-1359` (fields); ADR 0011 `apps/desktop/docs/adr/0011-virtual-session-deferred-create.md`.
- PR #610 reload of directories edits the record then calls `reopenSession`. — `libs/ui/src/atoms/sessionDirectories.atoms.ts:58-99`.

### Inferences

- Changing a stored session's cwd would be a record edit plus reopen, structurally identical to the PR #610 flow; the code path exists but would send a cwd that differs from the one the agent session was created with, which the ACP spec text suggests is not guaranteed to work.
- Per-session worktree metadata (branch, worktree path, source-checkout path) would fit in the open `payload` without a migration, or as new columns via a second migration if queried. Pre-alpha means the schema (`0001_initial`) may even be edited in place per repo policy, though the DB has a `schema-too-new` guard and a maintainer database already exists; see persistence below.

### Gaps

- Not read: `historyEntryFromNew`, `normalizeSessionDirectories`, `resolveSessionDirectories` internals.

## Q6. Where would a persisted worktree-to-Project mapping live; what constraints does the Effect-based persistence layer impose?

### Takeaway

The Hub-owned SQLite database (`~/.hoa/hoa.sqlite`, branch DBs in dev) is the only durable store for Projects and sessions. A mapping belongs there as a table or column added through a new bundled Effect SQL migration plus Hub store ops over the `/clients` WebSocket. App-managed worktrees on disk would live under `~/.hoa/worktrees`, which does not exist today.

### Cited Findings

- Hub is the sole owner of the DB; clients never open it; typed request/response + change notifications over `/clients`; migrations are TypeScript modules in `libs/hub/src/database/migrations.ts` run with Effect SQL `Migrator` and bundled into `hub.mjs`; a DB with a newer migration id is refused (`schema-too-new`). — `docs/adr/0005-hub-owned-state-database.md`; `docs/adr/0006-hub-store-over-clients.md`; `libs/hub/src/database/migrations.ts:1-5,109-114`.
- Adding a store op means: schema in `libs/hub/src/storeProtocol.ts` (ops table ~`:195-300`), handler in `libs/hub/src/store/hubStore.ts` (e.g. `ensureProject` at `:285`, `updateTrackedSession` at `:493`), and a client call via `libs/ui/src/host/hubStore.ts`. Protocol version must be bumped on wire changes (`PROTOCOL_VERSION`, 5 to 6 in #518); version skew is an exact-match refusal. — `gh issue view 518` body ("Version skew"); `docs/adr/0003-shared-mcp-hub-detached-from-clients.md`.
- Package law: "The Hub owns database I/O under the HOA home. Other home filesystem access goes through `@lib/hoa-home`; apps must not perform ad-hoc FileSystem I/O against that tree." Id-derived path segments must pass an allowlist schema or be hashed. — `libs/hoa-home/GLOSSARY.md` "Package law". A `~/.hoa/worktrees/<...>` directory would need a `@lib/hoa-home` path helper (see `libs/hoa-home/src/home.ts`, `providers.ts`) and an allowlist-checked segment (e.g. Project id + hashed branch).
- Dev DB per Git branch: `hoa-<slug>-<hash>.sqlite`; changes persist across commits. — `CONTRIBUTING.md` live-dev DB section; `docs/adr/0005-hub-owned-state-database.md`. So a developer adding a migration on a feature branch gets a separate DB; the maintainer's production DB would run migrations forward on next start (no back-compat needed pre-alpha, but `schema-too-new` blocks downgrades).
- Pre-alpha policy: "No migration" ADRs (root ADR 0001 rename-to-hoa-no-migration; #409 "accepted, pre-alpha, no migration"). #594 removed the importer. Per user memory, back-compat/migrations are not required. — `docs/adr/0001-rename-to-hoa-no-migration.md`; `gh issue view 409`; `MEMORY.md`.
- Effect conventions: Effect code follows `node_modules/effect/AGENTS.md`; tests use `@effect/vitest` `it.effect`; new user-facing actions need an Analytics event from the closed catalog `libs/ui/src/analytics/catalog.ts` (event properties allowlisted, never paths/ids); private data in logs wrapped in `Redacted`. — `CLAUDE.md` (Telemetry, Effect tests sections). Worktree paths and branch names are paths/titles, so must not appear in analytics properties.
- Agent-to-app notification channel: the Hub MCP server is injected into every session; tools are `submit_handoff`, `list_subagent_targets`, `spawn_subagent`, `cancel_subagent`, `wait_subagent`; calls are routed by per-session bearer credential to the owning Harness client, and adding a tool needs protocol schemas in `@lib/hub/protocol`, a `Tool.make` in `libs/hub/src/tools.ts`, and a Harness handler in `HUB_TOOL_HANDLERS`. Hub tools are pre-approved for the Claude adapter. — `libs/hub/src/tools.ts:32-75`; `docs/adr/0003-shared-mcp-hub-detached-from-clients.md` (Consequences). #569 (read-only hub MCP tools exposing HOA state) is a related open issue per #28 comments.
- Hub tool handlers receive a `caller` identifying the session; `spawn_subagent` validates absolute paths without NUL. — `libs/ui/src/host/spawnSubagentHandler.ts:35-62`.
- Existing git awareness: none in app code. A repo-wide search for "worktree" in `apps`, `libs`, `docs`, `scripts` found only research docs, the AIR capability notes, CONTRIBUTING's dev-DB/tauri:dev warning, and a fixture. No `git` invocation for repo detection was found in the files I read (not an exhaustive grep for `git`).
- `~/.hoa` layout today: `settings.json`, `providers/<launchTarget>/...`, `hoa.sqlite`, `sql-backups/`, `logs/`, `antigravity-acp/` (per glossary); `~/.hoa/contextless/` is proposed in #409/#400 but out of scope. — `libs/hoa-home/GLOSSARY.md`; `gh issue view 409`.

### Inferences

- Minimal schema for (a): none beyond an inference step, since membership already persists. A new `worktrees` table (`path`, `project_id`, `branch`, `managed_by_app`, `created_at`) is needed only for app-managed worktrees (d) and for showing/cleaning them up. If added, it should follow the existing id/ordinal/archived conventions and cascade-delete with the Project like `project_directories`.
- For (c), the cleanest existing seam is a new Hub MCP tool such as "report worktree"/"enter_worktree" that the agent calls, handled in the Harness. But ACP's cwd rule means the app could only record the association (session X is now operating in /path/wt, still owned by Project P) or fork/reopen; it could not change the live session's cwd. Agents that create worktrees themselves (Claude Code, Codex) may also move their own shell cwd without telling ACP; whether they emit any session update about it is not found in the repo (AIR `agentWorktree` row meta is the only related signal, and HOA does not read it).
- (d) should be implemented as a Hub or Harness-side Effect service with git commands via the Host `ChildProcessSpawner` (the same service used to spawn providers), gated by the Host services abstraction so it works in both Tauri and VS Code webview contexts; VS Code webview uses Host IPC to the extension host (ADR `apps/vscode/docs/adr/0004-workspace-folder-via-host-ipc.md`). Need to confirm that git exec is available through VS Code's Host services (ADR `libs/context-services/docs/adr/0007-widen-host-services-vscode-extension.md` not read).
- Desktop file access is scoped: Workspace-file reading "outside the home-scoped desktop filesystem" fails (ADR 0022). Detecting worktrees of a Project outside the home directory may be blocked by the Tauri shell/FS scope unless a git helper goes through a permitted path. Not verified.

### Gaps

- Did not read `libs/ui/src/host/hubStore.ts` (client side) or `libs/context-services/docs/adr/0007`. Did not verify whether Host services can run `git` in VS Code and Tauri (capability/scope config in `apps/desktop/src-tauri/capabilities`).
- No evidence in the repo of how `~/.hoa/worktrees` was imagined (the path is the user's wish; not in repo).

## Can / can't / shouldn't / where the complexity lies (synthesis for #215)

(a) Project with a single cwd owns sessions on its worktrees

- Can: attribution is stored (`sessions.project_id`) and set at creation in one function (`libs/ui/src/atoms/trackSession.ts:51-71` plus `inferProject`, `libs/ui/src/host/projectResolution.ts:73-94`). Add worktree-aware resolution there; fork/handoff already inherit membership (`hubStore.ts:437-443`).
- Can't (without more): Import, which lists exact cwd only (`importSessions.atoms.ts:343`), and Session list scope for VS Code (`Cwd` scope, `window project id`).
- Shouldn't: rely on cwd-prefix matching or path heuristics (the repo explicitly moved away from path-derived membership, #518 and ADR 0012); resolve through git (`git worktree list` / common dir) and persist the result in the row.
- Complexity: defining "Project with a single cwd" (directory Project with no default Additional directories? any directory Project? Workspace projects?), multiple Projects at one cwd (`dirs_key` identity allows this; which one owns?), archived Projects, worktrees of a repo whose root is not the Project cwd (Project at a subfolder of a monorepo), and sessions whose worktree has since been deleted.

(b) Both apps/desktop and apps/vscode

- Can: the logic sits in the shared `libs/ui` layer; both hosts use it.
- Complexity: VS Code's `ensureWorkspaceProject` runs first and creates a Project per window cwd (`trackSession.ts:19-46`); a window opened on a worktree must resolve to the parent Project instead of creating a new one, and its list scope (`Cwd` / `windowProjectId`) must then include sessions with other cwds. VS Code is local-only. Desktop file scope may limit git detection outside home.

(c) Agent notifies the app that work is in a worktree, app switches session cwd

- Can: add a Hub MCP tool (pattern in `libs/hub/src/tools.ts`, `docs/adr/0003`); record association or metadata; or offer the user a Fork-into-worktree.
- Can't (protocol): change the cwd of a live ACP session. ACP says cwd stays the session's base and must match on load/resume ([ACP session-setup](https://agentclientprotocol.com/protocol/session-setup)); repo ADRs 0005 and 0024 say the same.
- Shouldn't: rewrite `sessions.cwd` and reopen with a different cwd, unless each adapter is proven to accept it.
- Complexity: turn in flight, reload cost (prompt cache, ADR 0027), no rollback on failed reopen, agents that create worktrees themselves, and the added-directory alternative being only partially equivalent.

(d) App-managed worktrees under `~/.hoa/worktrees`, independent of providers

- Can: provider-independent because cwd is a per-session ACP parameter and the agent subprocess is not spawned in it. Storage: new `@lib/hoa-home` path helper plus Hub tables via a new migration (`0002_...`) and Hub store ops.
- Shouldn't: do ad-hoc FS access in apps (package law); put paths, branch names or ids in analytics (allowlist rule); skip the Analytics catalog entry for user-facing actions.
- Complexity: git execution via Host services in both hosts, branch/worktree naming and collision (allowlist or hash for path segments), cleanup/lifecycle (when the session is archived/deleted), `.git`-file based worktrees plus tooling that assumes `.git` is a directory, and Orchestration (#28) explicitly deferring "automatic worktree provisioning", so a #215 design should leave a seam (task cwd) for it. Workstream is not involved.

Unverified items that would most change the plan: (1) adapter behaviour when cwd differs on `session/fork` / `resume` / `load`; (2) whether Host services can run git in both Tauri (shell scope) and VS Code; (3) whether agents emit any signal when they move into a worktree.
