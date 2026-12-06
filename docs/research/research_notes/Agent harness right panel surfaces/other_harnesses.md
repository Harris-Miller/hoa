# Right-panel / side-panel surfaces in other third-party AI coding-agent harnesses (as of 2026-12-05)

Scope: harnesses other than T3 Code, Orca, ChatGPT/Codex app and Claude apps. Screenshot ground truth (user-supplied) shows an "Open a surface" launcher with Browser, Terminal, Files, Diff, Pull request, Linked items, Device, Side chat (keyboard letters B/T/F/D/P/L/M/S) and a dock-position toggle (bottom/right) plus expand. Findings below are mapped to the canonical list: Diff/Changes, Files, Terminal, Browser/Preview, Side chat, Device/Simulator, Pull request, Source control, Checks/CI, Plan/Tasks, Artifacts/Page, Linked items.

Method note: many fetches went through a small summarizing model; where a page did not state something I say "not stated". All dates are as reported by the cited pages. "Inferred" items are labelled.

## Which harnesses were selected, and what is the popularity evidence?

### Takeaway

Eight harnesses with a real multi-surface side panel were verified: VS Code Agents window (Copilot), Google Antigravity 2.0 app, OpenCode desktop, Mistral Vibe Desktop, Superset (now apparently Paradev), Conductor, Cursor 3 Agents Window (panel detail thin), and Zed (side-dock panels, but not a tabbed surface panel). Windsurf/Devin Desktop, Warp and Vibe Kanban were checked and are secondary. Popularity evidence is mixed in quality (GitHub star counts from page snapshots, press for acquisitions/launches); no user counts were found for most.

### Cited Findings

- **OpenCode**: GitHub repo shows 231.3k stars, 31.6k forks (repo now shown as anomalyco/opencode; sst/opencode URL resolved to it) — [GitHub](https://github.com/sst/opencode). Highest star count of the set.
- **Zed**: 96.4k stars, 12.0k forks — [GitHub](https://github.com/zed-industries/zed).
- **Vibe Kanban**: ~27.9k stars (snapshot), Bloop announced company shutdown 10 April 2026; project continues open source community-maintained; last release v0.1.44 (24 Apr 2026) — [GitHub snapshot via search](https://github.com/BloopAI/vibe-kanban), [shutdown page](https://vibekanban.com/shutdown), [README says "Vibe Kanban is sunsetting"](https://raw.githubusercontent.com/BloopAI/vibe-kanban/main/README.md). Treat as a declining reference, not a design target.
- **Superset**: github.com/superset-sh/superset page snapshot shows 17.2k stars, 1.6k forks, and now describes itself as "Paradev ... open-source alternative to the Codex App and Conductor" — [GitHub](https://github.com/superset-sh/superset). Docs and changelog domains redirect superset.sh -> paradev.com — [changelog](https://paradev.com/changelog/2026-04-20-v2-workspace-brand-cli). Launch HN (YC P26) post had 108 points — [HN mirror](https://hn.svelte.dev/item/48236770). Older search snapshots listed 10,189 and 11,272 stars (stale) — [AlternativeTo](https://alternativeto.net/software/superset/about/). License conflict: README fetch says MIT, HN post says Elastic License 2.0 (unresolved).
- **Conductor**: Raised a $22M Series A (changelog banner) — [changelog](https://www.conductor.build/changelog/0.31.1-checks-tab). Meta acquired it on 2026-11-04; Conductor Cloud shuts 2026-11-20, write access ends 2026-11-13, local Mac app loses support in early 2027 — [TechCrunch](https://techcrunch.com/2026/11/04/meta-acquires-ai-coding-startup-conductor/), [SiliconANGLE](https://siliconangle.com/2026/11/04/meta-acquires-ai-coding-startup-conductor-whose-app-runs-several-coding-agents-at-once/). (Search-result summary of these articles; the article bodies were not fetched directly.) Still the reference design many peers copy, but now being wound down.
- **Cursor 3 (Agents Window)**: released 2026-04-02 — [Cursor changelog 3.0](https://cursor.com/changelog/3-0). No user counts found. Note: Cursor docs URLs now redirect to docs.grok.com and the changelog banner says "Cursor is now Grok Build" — [Cursor docs redirect](https://docs.grok.com/build/agents-window/agent/agents-window); unclear whether this is a rebrand; flag for the report writer.
- **Google Antigravity 2.0**: standalone desktop app launched at I/O, reported 2026-05-19 for macOS, Linux, Windows — [TechCrunch](https://techcrunch.com/2026/05/19/google-launches-antigravity-2-0-with-an-updated-desktop-app-and-cli-tool/), [Antigravity docs](https://www.antigravity.google/docs/overview).
- **VS Code Agents window**: official Microsoft docs; "Copilot harness" became default for new sessions in editor and Agents window at GitHub Universe Oct 2026 — [VS Code docs](https://code.visualstudio.com/docs/agents/run/agents-window) (Universe claim from a search summary of [GitHub changelog](https://github.blog/changelog/2026-10-28-github-copilot-in-vs-code-universe-releases)).
- **Mistral Vibe Desktop**: launched for macOS and Windows mid-Nov 2026 (reports say Nov 17 or 18); Linux pending — [Crypto Briefing](https://cryptobriefing.com/mistral-vibe-desktop-app-macos-windows/), [TestingCatalog](https://www.testingcatalog.com/icymi-mistral-launches-vibe-desktop-for-macos-and-windows/). Secondary press only.
- **Windsurf -> Devin Desktop**: Windsurf 2.0 (Apr 2026) added Agent Command Center and Spaces; renamed Devin Desktop on 2026-06-02 — [Devin blog](https://devin.ai/blog/windsurf-2-0), [AlternativeTo](https://alternativeto.net/news/2026/4/windsurf-2-0-has-launched-with-a-new-agent-command-center-spaces-and-devin-integration/), [DEV post on rebrand](https://dev.to/jovan_chan_9500711396d4e6/windsurf-is-now-devin-desktop-what-the-june-2-rebrand-agent-command-center-default-surface-and-5d0i).

### Inferences

- Popularity ranking by openly verifiable evidence: OpenCode (231k stars) > Zed (96k) > Vibe Kanban (28k, sunset) > Superset/Paradev (17k) > Conductor (funded, acquired) ; Cursor, VS Code/Copilot and Antigravity are large by vendor reach but have no hard user numbers here.
- Cline/Roo/Kilo, Amp, Crystal/Claudia/Emdash were not researched in depth (see Gaps); they are single chat sidebars or CLI-first, so they are less relevant to a multi-surface right panel. This is an inference from general knowledge, not verified in this session.

### Gaps

- No user/MAU counts for Cursor, Antigravity, Conductor, Mistral Vibe, VS Code Agents window.
- Cline/Roo/Kilo, JetBrains AI/Air, Amp, Emdash, Crystal/Claudia were not verified (tool-call budget); do not cite them as having or not having panels.
- Warp star count and Windsurf/Devin Desktop user counts not found.

## Which canonical surfaces exist in each harness's side/right panel?

### Takeaway

Across the verified set, the most common right-panel surfaces are Diff/Changes (every harness), Files (7 of 8 incl. Zed's Project Panel), Browser (6 of 8), Terminal (6 of 8, but sometimes bottom or center), and Pull request / Checks (4 of 8). Side chat, Device/Simulator and Linked items were not found anywhere in these harnesses. Antigravity and OpenCode add the most distinctive extras (Overview panel with subagents/goals/artifacts; vertical side-tab bar with Review/Files/Browser).

### Cited Findings (per harness)

**VS Code Agents window (Copilot) -- official docs, no preview label on the window itself**

- Three areas: sessions list in Primary Side Bar, session area center (multiple sessions side by side), and a Secondary Side Bar inspection panel — [VS Code docs](https://code.visualstudio.com/docs/agents/run/agents-window).
- Secondary Side Bar: Files, Changes, Search, Browser; Canvases "when available" (Canvases is marked preview). Changes has views Branch / Uncommitted / Session / Last Turn. Terminal is selected from the "session activity bar" and runs in the session's folder/worktree; Tasks are a title-bar control; PR is Create PR in title bar and Mark Ready in Changes; no Checks panel described — same source.
- Scope: per session ("browser tabs belong to the session where you open them"; terminal and tasks run in the session folder or worktree). Only one session pane active at a time; selecting it redirects Files/Changes/Terminal/Tasks/browser to that session — same source, plus [search summary of release notes](https://code.visualstudio.com/updates/v1_127).
- Opened via "Open in Agents" title-bar button, `Chat: Open Agents window`, or `code --agents`. Browser tabs can go in active group, side group, or separate window; agentic browser tools GA and on by default — same sources.
- Experimental items on the page: session drafts, Send Later, Agent Merge, Cloud sessions, mixed-harness chats.

**Google Antigravity 2.0 app (desktop, no IDE) -- docs; rollout flags rather than GA/beta wording**

- Side panel with tabs for artifacts, files, diffs, terminals, subagent conversations, and web pages; toggle via "Toggle Side Panel" or Cmd/Ctrl+Shift+B; opening any such item raises it as a tab — [side panel doc](https://www.antigravity.google/docs/side-panel).
- Separate per-conversation Overview panel (Cmd+Option+O): top rows Review (git changes with +/- counts), Files, Terminal (new terminal per click), Plugins (views from plugins and MCP Apps); sections Subagents, Background Tasks, Goals, Documents, Artifacts, Links, Modified Files, Uploads. "Knowledge Work layout (v2.30.0+)" hides Review/Terminal rows — same source.
- Browser lives in the side panel; open via link click, Cmd/Ctrl+T, or "+" -> Browser. Agent-controlled tab shows an agent cursor; multiple browser subagents own separate tabs; Stop button hands back control; screenshot-to-conversation button. Manual built-in browser panel on all desktop App accounts since v2.26.0; browser agent rolling out since v2.30.0 for personal accounts, not business/enterprise or SSH — [browser doc](https://www.antigravity.google/docs/browser).
- Artifacts include implementation plans, verification reports, unified multi-file diffs, browser session recordings — [overview](https://www.antigravity.google/docs/overview). Plan = artifact (Plan/Tasks and Artifacts/Page rows covered).
- App launched 2026-05-19 — [TechCrunch](https://techcrunch.com/2026/05/19/google-launches-antigravity-2-0-with-an-updated-desktop-app-and-cli-tool/).

**OpenCode desktop -- changelog only (docs page 404'd)**

- Side panel with tabs (New-tab view with browser address bar and recent pages, v2.4.3 Nov 29 2026), Files and Review panels with file tree movable to the right (v2.4.2 Nov 26 2026), terminal tabs, built-in Desktop Browser with persistent tabs shared with the agent (v2.4.0 Nov 23 2026), "Keep side panel open across sessions" and experimental tab groups (v2.4.0), vertical tabs sidebar (v2.4.5 Dec 4 2026), side-panel tab unread dot when a `/btw` answer finishes (v2.4.1 Nov 23 2026), Ctrl+Shift+R toggles review panel (v2.2.7 Nov 10 2026), cmd+W / cmd+shift+T close/reopen side-panel tabs (v2.2.7) — [OpenCode desktop changelog](https://opencode.ai/changelog?area=desktop).
- `/btw` appears to be a side-question feature whose answer lands in a side-panel tab: this is the closest peer to "Side chat" (inferred from the v2.4.1 entry; the feature itself is not documented in the fetched page).
- Subagent sessions show their parent's side-panel tabs (v2.4.2). Comments in browser pane, file viewer and review diff can be sent to the agent with Mod+Enter (v2.4.0).
- Multi-instance tabs; scope is the session (tabs persist across restart; "keep side panel open across sessions" is an option).

**Mistral Vibe Desktop -- official docs, launched Nov 2026**

- "The right panel belongs to the selected conversation." Surfaces: Git Changes (diff) via + menu, Files, Terminal (+ menu), Browser (globe icon, opens reference pages as tabs), Background processes (+ menu, live output with Stop), Pull requests (merge icon, list and status), Debug (+ menu, no detail) — [Mistral docs](https://docs.mistral.ai/vibe/code/desktop/follow-work). No plan panel described. Browser/PR/terminal/file viewer tied to session including sub-sessions; two local sessions in same checkout share files (use worktrees).
- Launch coverage: local and cloud sandbox sessions, git worktrees, integrated terminal and browser — [Crypto Briefing](https://cryptobriefing.com/mistral-vibe-desktop-app-macos-windows/).
- Closest match to the user's screenshots (+ launcher, tabs of surfaces).

**Superset (now apparently Paradev) -- changelog, v2 workspace early access (opt-in) since 2026-04-20**

- IDE-like Tab -> Split -> Pane layout with draggable panes; pane types: Terminal (rewritten), Browser (URL bar, DevTools, screenshots, state kept across tab/workspace switches), Diff viewer (unified/split, multi-file), Editor, Review tab (PR info, checks, comments); right sidebar Changes (ahead/behind, commit count, filter by uncommitted/commit/range); Files tree with git decorations (placement in right sidebar not explicitly stated) — [changelog](https://paradev.com/changelog/2026-04-20-v2-workspace-brand-cli).
- Changes tab in the right sidebar and diff-tab reuse confirmed via a PR summary in search results; browser opens with Cmd+Shift+B — [search summary](https://superset.sh/changelog) (not fetched directly).
- README also lists: in-app browser with Design mode, Ports view, setup/teardown scripts, PR view with Code tab and checks, CLI/Chat toggle for sessions, automations, cloud workspaces — [README](https://raw.githubusercontent.com/superset-sh/superset/main/README.md).
- Scope: per workspace (git worktree on its own branch).

**Conductor -- changelog/docs; wound down by Meta**

- Right panel / git panel tabs: Changes (diff viewer, Cmd+Shift+D, comment on lines, send to agent, resolve GitHub review threads, revert), Checks (git status, PR metadata, CI, deployments, review comments, todos; introduced v0.31.1 Jan 16 2026, brought back v0.76.0 Jul 16 2026 after being removed), All files / file explorer (v0.16.0 Oct 21 2025), Notes scratchpad (v0.27.0 Dec 18 2025), Todos (v0.28.4 Dec 30 2025), Run tab with scripts (multiple run scripts v0.70.0 Jun 26 2026), terminal in right panel (new local workspaces open with shell terminal in right panel since v0.50.0), Big Terminal Mode in center (v0.48.0 Apr 14 2026, Experimental) — [changelog index](https://www.conductor.build/changelog.md), [review-and-merge docs](https://www.conductor.build/docs/guides/review-and-merge), [Conductor search summary](https://www.conductor.build/changelog/0.76.0-bug-squashathon).
- Browser preview: EXPERIMENTAL (Settings > Experimental > In-app Browser), v0.62.0 Jun 4 2026; run app from Run tab, click "open" in sidepanel or Cmd+Shift+B; also a browser tab from "+" menu; includes Agentation element-annotation notes attachable to chat — [0.62.0 changelog](https://www.conductor.build/changelog/0.62.0-repo-settings-browser-preview).
- PR page v0.73.0 (Jul 7 2026); HTML previews v0.55.0 (May 20 2026); File previews v0.45.0 (Apr 1 2026) — [changelog index](https://www.conductor.build/changelog.md). Placement of these (right panel vs center) not stated.
- Scope: per workspace (worktree). Single instance of each tab per workspace is my inference; docs not explicit.

**Cursor 3 Agents Window -- panel layout poorly documented**

- Dedicated full window opened via Cmd+Shift+P -> "Agents Window" (docs now say "Open Agents Window"/"Open IDE") — [Cursor 3 changelog](https://cursor.com/changelog/3-0), [docs.grok.com](https://docs.grok.com/build/agents-window/agent/agents-window).
- Diffs view: stage, commit, manage PRs without leaving window; Files: Cmd+P find file, Cmd+Shift+F search; integrated browser with Chrome DevTools and Design Mode (Cmd+Shift+D) — [DataCamp](https://www.datacamp.com/blog/cursor-3). Tiled layout of agent panes in 3.1 (Apr 13 2026); diff-to-line jump — [3.1 changelog](https://cursor.com/en-US/changelog/3-1). Plan tabs behave like files (3.1) — same.
- Cloud agents only in Agents Window; multi-repo; local, worktree, cloud, SSH — [Cursor 3 changelog](https://cursor.com/changelog/3-0).
- Forum thread titles show user requests: "Add File Explorer to Agents Window", "dock agent tab with other tabs like Terminal, Output" — i.e. Files/terminal docking were missing or weak at launch (title-level evidence only) — [forum](https://forum.cursor.com/t/cursor-3-agents-window/156509).
- Not confirmed: whether Browser/Terminal/Files appear as right-panel tabs inside the Agents Window.

**Zed -- docs/blog; not a tabbed surface panel**

- Agent Panel + Threads Sidebar (Cmd-Alt-J) docked left by default; Project Panel and Git Panel on the right; docking per panel via right-click on bottom-bar icon; new layout opt-in for existing users — [Zed blog, Apr 22 2026](https://zed.dev/blog/parallel-agents).
- Agent Panel: Review Changes multibuffer (accept/reject per hunk), Terminal Threads inside the Agent Panel, Follow Agent, token usage, external agents via ACP; threads can start in a separate Git worktree — [Zed docs](https://zed.dev/docs/ai/agent-panel). No plan/todo display described there.
- Surfaces are separate dock panels (Project, Git, Terminal, Agent), not tabs of one right-panel; relevant as the ACP-native peer.

**Windsurf / Devin Desktop and Warp (secondary)**

- Devin Desktop Agent Command Center: agent sidebar, session view, and a Browser tab beside chat (any site, local dev server, cloud exposed port; element selection; agent can drive it) — [Devin docs](https://docs.devin.ai/desktop/agent-command-center.md). Diff/terminal/files/PR panels not described on that page (Windsurf editor supplies them).
- Warp: Code Review panel opens on the right by default and can be dragged; file sidebar of changed files; inline comments sent to running agents incl. third-party CLI agents; opened from "Review changes" button or toolbelt chips — [Warp docs](https://docs.warp.dev/code/code-review/), [interactive review](https://docs.warp.dev/code/code-review/interactive-code-review). Agent Modality is labelled Beta — [Warp docs](https://docs.warp.dev/agents/agent-modality-beta). Warp's Agent Management Panel tracks parallel conversations.

**Vibe Kanban (sunsetting)**: diff review with inline comments, preview browser with devtools/inspect/device emulation, per-workspace terminal — [README](https://raw.githubusercontent.com/BloopAI/vibe-kanban/main/README.md). Panel placement not stated.

### Surface-by-harness matrix (R = right/side panel; B = bottom; C = center; ? = not confirmed)

| Surface          | VS Code Agents               | Antigravity 2                            | OpenCode desktop             | Mistral Vibe Desktop | Superset/Paradev v2             | Conductor                     | Cursor 3 Agents                    | Zed                                              |
| ---------------- | ---------------------------- | ---------------------------------------- | ---------------------------- | -------------------- | ------------------------------- | ----------------------------- | ---------------------------------- | ------------------------------------------------ |
| Diff/Changes     | R                            | R (Review + artifact diff tab)           | R (Review panel)             | R                    | R (Changes sidebar + diff pane) | R (Changes/diff viewer)       | ? (diffs view, placement unstated) | R multibuffer in editor; Git Panel R             |
| Files            | R                            | R                                        | R                            | R                    | pane/sidebar                    | R (file explorer)             | ? (requested)                      | R (Project Panel)                                |
| Terminal         | session activity bar         | R tab                                    | R tab                        | R tab                | pane                            | R, plus center "Big Terminal" | ?                                  | Terminal Threads in Agent Panel / terminal panel |
| Browser/Preview  | R                            | R tab (agent-controlled)                 | R tab                        | R (globe)            | pane                            | R (experimental)              | in window (placement ?)            | none found                                       |
| Side chat        | no                           | subagent conversations as tabs           | `/btw` answer tab (inferred) | no                   | no                              | no                            | no                                 | no                                               |
| Device/Simulator | no                           | no                                       | no                           | no                   | no                              | no                            | no                                 | no                                               |
| Pull request     | Changes + title bar          | Links section                            | PR status in browser New Tab | R (merge icon)       | Review tab                      | Checks/PR page                | in diffs view                      | Git Panel                                        |
| Source control   | Changes (Branch/Uncommitted) | Review row                               | Review                       | Git Changes          | Changes (ahead/behind)          | Git panel                     | diffs                              | Git Panel                                        |
| Checks/CI        | no                           | no                                       | no                           | status in PR list    | Review tab                      | R (Checks tab)                | no                                 | no                                               |
| Plan/Tasks       | Tasks (title bar)            | Artifacts: plan, Goals, Background Tasks | no                           | Background processes | Ports view                      | Todos, Notes, Run             | Plan tabs                          | no                                               |
| Artifacts/Page   | Canvases (preview)           | Artifacts/Documents                      | HTML/file viewer             | no                   | no                              | HTML previews                 | no                                 | no                                               |
| Linked items     | no                           | Links section                            | no                           | no                   | no                              | no                            | no                                 | no                                               |

### Inferences

- Diff/Changes is universal; Files and Browser follow; Terminal is nearly universal but placement varies (right tab vs bottom vs center vs Zed's own panel). Checks/CI and Linked items are rarer; Device/Simulator absent in all eight.
- Distinct "extras" worth noting for HOA's canonical list: Overview/summary panel (Antigravity), Background processes (Mistral), Ports and Run scripts (Superset, Conductor), Notes/Todos (Conductor), Goals and Subagents (Antigravity), Canvases (VS Code), comments-to-agent from diffs/browser/files (OpenCode, Conductor, Warp, Vibe Kanban).
- Trend: a per-session (not per-workspace) right panel is standard in the 2026 agent-first windows (VS Code, Mistral, Antigravity, OpenCode); worktree-scoped panels are standard in worktree managers (Conductor, Superset).
- Multi-instance: tab-based panels (Antigravity, OpenCode, Mistral, VS Code browser tabs) allow multiple browser/terminal instances; fixed-section panels (Conductor tabs) appear single-instance. Inferred; docs not explicit except Antigravity ("multiple browser subagents each own a tab", "Terminal starts a new terminal each click").

### Gaps

- Cursor Agents Window: could not confirm right-panel tab set; docs moved to docs.grok.com and the fetched pages were thin.
- Conductor: no single doc listing the right-panel tabs; placement of PR page, file previews and HTML previews unknown. Existing Mac app support ends early 2027.
- OpenCode: only changelog evidence; docs page 404'd; shortcut letters and launcher not found. Stars figure came from a GitHub page snapshot of a repo that appears renamed.
- Superset/Paradev: rename and licence (MIT vs Elastic 2.0) inconsistent across sources; docs.paradev.com landing page did not describe layout; v2 is early access.
- Antigravity docs do not use GA/beta wording; availability varies by account type and version.
- Windsurf/Devin Desktop file/diff/terminal panels, and Zed's terminal panel docking, not verified.
- JetBrains AI/Air, Amp, Cline/Roo/Kilo, Emdash, Crystal, Claudia not researched.
