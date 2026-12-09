# Anthropic / Claude apps: right-side / side-panel surfaces (state of world 2026-12-05)

Disambiguation used throughout (four distinct "Claude" products):

- **Claude Code Desktop** = the **Code tab** of the Claude desktop app (macOS / Windows / Linux beta). Local, SSH, WSL and Cloud sessions. This is the only Anthropic app with a full multi-surface dockable panel.
- **Claude desktop Chat / Cowork** = the other two tabs of the same Claude desktop app (chat, and Cowork agent tasks). They have an Artifacts / interactive-app side panel and (Cowork) a progress-style right panel.
- **claude.ai (web) Chat Artifacts** = Artifacts window beside a chat conversation.
- **Claude Code on the web** = claude.ai/code, "cloud sessions" (also reachable from Claude mobile app and from Desktop with Cloud selected).
- **IDE extensions** = VS Code extension (graphical panel) and JetBrains plugin (runs the CLI in the IDE terminal).
- **Claude in Chrome** = browser extension with its own browser side panel (included because it is an Anthropic right-hand panel).

Source-quality tags: [DOCS] = Anthropic docs / changelog / blog (primary). [3P] = third-party article (secondary, lower trust). [SHOT] = inferred from user screenshot only.
Note: the desktop changelog is at https://claude.com/docs/cowork/claude-desktop-changelog (the page code.claude.com/docs/en/desktop-changelog returned the main desktop doc text, not a changelog, in my fetch). Changelog "3P" tags in that page mean "third-party deployments" (Bedrock/Vertex/etc.), not third-party sources.

---

## 1. Which app do the user's five screenshots come from?

### Takeaway

Screenshot 1 very likely shows the Claude Code Desktop side panel "+" launcher (shortcuts match Anthropic's docs and a Dec 3 2026 tip). Screenshots 2, 3, 4, 5 do NOT match anything in Anthropic's docs (different labels: Page, Open a surface, Pull request, Linked items, Device, Source Control, Checks, "0 hosts" status bar) and are most likely another harness; the most plausible candidate is T3 Code (this session's host), but that is an inference. Treat 2-5 as non-Anthropic / unknown.

### Cited Findings

- Claude Code Desktop docs list: Changes/diff toggle Cmd+Shift+D, Browser Cmd+Shift+B, side chat Cmd+;, terminal Ctrl+` — [Desktop docs](https://code.claude.com/docs/en/desktop)
- A Dec 3 2026 third-party tip (observed on Claude Desktop 18.19841.1) lists Changes Cmd+Shift+D, Files Cmd+Shift+F, Side chat Cmd+;, Terminal "Ctrl+` or Cmd+J" and says tabs open in the side panel — [wmedia tip](https://wmedia.es/en/tips/claude-code-desktop-side-panel-tabs) [3P]
- iOS Simulator pane is "in public beta in Claude Code Desktop on macOS", opened from the title bar or side panel — [iOS Simulator doc](https://code.claude.com/docs/en/desktop-ios-simulator)
- Docs say the side panel has a **+** menu for picking a pane — [Desktop docs](https://code.claude.com/docs/en/desktop)
- The "Pull request", "Linked items", "Device" launcher rows and letter-key shortcuts (B/T/F/D/P/L/M/S) appear nowhere in the Claude docs/changelog I read (absence of evidence from the fetched portions only).

### Inferences

- **Screenshot 1** (empty panel, "+" top-left, panel toggle top-right, list Changes ⇧⌘D / Browser ⇧⌘B / Files ⇧⌘F / Terminal ⌘J / Side chat ⌘; / iOS Simulator): believed to be **Claude Code Desktop (Code tab, macOS)**. Evidence, split by source: official docs confirm only Changes Cmd+Shift+D, Browser Cmd+Shift+B and Side chat Cmd+; (and that iOS Simulator is a macOS-only pane, with no shortcut listed, matching the unshortcutted row in the screenshot); Files Cmd+Shift+F and Terminal Cmd+J appear only in the 3P Dec 3 tip. Caveat: the docs say Terminal is Ctrl+`; only the 3P tip mentions Cmd+J; the launcher-list chrome itself is not described in any doc. Confidence: medium-high.
- **Screenshot 2** ("New tab", search box "Search files or enter a URL", tiles Side chat / Terminal / Page / Files, "..." overflow, expand + panel-toggle top-right): **unknown**. It resembles a browser-style new-tab page; Claude docs describe the Browser pane as "a tabbed browser" but never a "Page" tile or a combined file/URL omnibox. Could be a newer Claude Desktop build than documented, or another app.
- **Screenshot 3** ("Open a surface": Browser (with dropdown), Terminal, Files, Diff, Pull request (greyed), Linked items (greyed), Device, Side chat; maximize / bottom-dock / right-dock buttons; single-letter shortcuts): **unknown, most likely not Anthropic**. Labels "Pull request / Linked items / Device" match the tool vocabulary of the T3 Code harness this session runs in (MCP tools `pull_request_*`, `link_issue`, `device_open`, `preview_*`) — inference only.
- **Screenshots 4 and 5** (icon tab strip Files / grid / Source Control ⌘⇧G / Checks; Names|Contents toggle; "Find files"; git status letter "M" and ignored-file dimming; bottom status bar "Agent", "2 CLI updates", "0 hosts"): **unknown, not matched to any Claude doc**. "Source Control" and "Checks" never appear as Claude Code Desktop pane names in docs or changelog (changelog only mentions "Uncommitted changes dialog" and PR "status, checks, and auto-fix"). The "hosts" status bar suggests another multi-host harness.

### Gaps

- Could not visually verify Claude Desktop's actual launcher chrome (no first-party screenshot of the "+" menu found in text sources).

---

## 2. Claude Code Desktop: panel chrome (launcher vs tabs, dock, maximize, resize, persistence)

### Takeaway

Claude Code Desktop has evolved in two steps: (a) April 14 2026 free-form drag-and-drop panes in a grid; (b) a late-2026 "tabbed side panel" (macOS first, rolling out ~Nov 23 2026) where Files / Changes / Terminal / Side chat open as tabs in one right-hand panel, with a "+" menu, "Move to" dock options (Left/Right/Top/Bottom), and pop-out into separate windows. Official docs still describe the pane grid and "side panel" with a "+" menu; the tab/Move-to details come only from third-party sources.

### Cited Findings

- April 14 2026 redesign: "Every pane is drag-and-drop. Arrange the terminal, preview, diff viewer, and chat in whatever grid matches how you work." Also new sidebar, side chat, in-app editor, rebuilt diff viewer, preview for HTML/PDF, views modes Verbose/Normal/Summary; available to Pro/Max/Ultra/Team/Enterprise — [Anthropic blog, 2026-04-14](https://claude.com/blog/claude-code-desktop-redesign)
- Current docs: panes = chat, diff, browser, terminal, file, plan, tasks, subagent, plus iOS Simulator on macOS. "Drag a pane by its tab or the handle at its top to reposition it, or drag a pane edge to resize it. Press Cmd+\ (Ctrl+\ on Windows) to close the focused pane." — [Desktop docs, Arrange your workspace](https://code.claude.com/docs/en/desktop)
- Opening: "Show side panel / Hide side panel ... pick a pane from the panel's list or + menu"; Terminal, Changes, Browser, Files have buttons (or sit in the ⋮ menu); Background tasks and Plan appear in the side panel or ⋮ menu "once the session has something to show in it" — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Pop-out: "pop a pane such as the diff or terminal out into its own window, and dock it back when you're done. Claude keeps working in the main window." Pane layout/terminal/file editor/view modes need Desktop v1.2581.0+ — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Pop-out windows (Projects, Code sessions, side panes) now reopen after sign-in/reload (v3.1623.0, 2026-10-20); shortcuts for Terminal/Changes/Files/Rewind fixed in a session opened in its own window (v6.28899.2, 2026-11-19) — [Desktop changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Minimize: "To keep the Terminal, Browser, iOS Simulator, or a side chat in view at a small size, click Minimize in the pane's header" (v4.0.0+; 3P deployments v5.11492.0+). Minimized pane sits below the cards in the panel (can't be moved/resized) or floats in a chat corner (draggable/resizable) — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Session details panel / "session rail" (right of conversation): cards for environment, context, connectors, outputs, changes, servers, background tasks; right-click a card header to choose which cards show (v2.42304.0, 2026-10-15). Toggle via "Hide/Show session rail" or "Activity panel". Appears only while chat is wide enough — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog); [Desktop docs](https://code.claude.com/docs/en/desktop)
- Environment card: Instructions + Memory editing (v18.19841.0+); Changes card holds PR controls (moved from a bar above the message box in v2.42304.0); Context card shows context-% — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Tabbed side panel (macOS "rolling out now", Windows/Linux "coming soon"; article dated 2026-11-23): Files, Changes, Terminal open as tabs beside the session; drag a tab or its top handle to reposition; drag edges to resize; show/hide the side panel; add panes from "+"; "Pop any tab into a separate window for another monitor" — [AlphaSignal, 2026-11-23](https://alphasignal.ai/news/anthropic-rebuilds-claude-code-s-desktop-into-a-tabbed-multi-tool-workspace) [3P]
- Per a Dec 3 2026 tip (Desktop 18.19841.1): side-panel tabs = Changes, Files, Side chat, Terminal (local and SSH only), plus Plan and Background tasks once they have content; Browser "has its own pane, separate from the side panel"; to show two tabs at once right-click a tab > **Move to** > Left/Right/Top/Bottom (Bottom = full-width pane under conversation); an arrows button at end of tab bar returns a pane to the side panel; Cmd+Shift+\ expands/shrinks a pane; "Open in new window" appears only if server-enabled — [wmedia tip](https://wmedia.es/en/tips/claude-code-desktop-side-panel-tabs) [3P, single source]
- Split view: hold Option/Alt-click a session (or right-click > Open in > Split view) to show two sessions side by side; Cmd/Ctrl-click opens a session in a new window; since v18.19841.1 (2026-12-01) Claude itself can open other Code sessions beside it (asks first in Manual/Accept edits/Plan) — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- "Earlier layout" vs current: if the environment shows above the prompt box you have the earlier layout; current layout needs Desktop v2.37337.0+ (v3.1623.0+ for third-party-provider local sessions, v4.29.0+ for 3P org-hosted). "The earlier layout lacks the session details panel and saved local and SSH environments." — [Desktop docs, Check which layout you have](https://code.claude.com/docs/en/desktop)
- Docs tip: "use Desktop when you want to manage parallel sessions in one window, arrange panes side by side, or review changes visually"; `/desktop` and `claude --desktop` move a CLI session into Desktop — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Terminal pane supports multiple tabs ("click + above the terminal") — [Desktop docs](https://code.claude.com/docs/en/desktop). (A search snippet claimed a multi-tab terminal at v1.7196.0, 2026-05-12; I could not verify it on any fetched page, so it is unconfirmed.)

### Inferences

- Chrome pattern worth noting: **one right-hand tabbed panel + drag/"Move to" to split into any edge + pop-out window**, rather than separate fixed dock zones. There is no documented persistence statement for layout (not found); session-scoped pane availability (Plan/Tasks appear only when content exists) is documented.
- The dual-layout history ("earlier layout" vs "current layout" are referred to throughout the docs, e.g. CI on status bar vs Changes card) means older Desktop installs differ.

### Gaps

- No primary source for the "tabs in one side panel / Move to" model; only AlphaSignal and one tip article. The official docs still describe panes in a grid.
- Whether layout persists across restarts/sessions: not found.
- Docs say bottom dock is possible only via the 3P tip's "Move to > Bottom"; no first-party doc.
- Layout history is now documented (see Cited Findings addition below). The "Coming from the CLI" table (flag equivalents) was read and has no pane-related rows beyond `/desktop`, `/resume`, `--add-dir`.
- Docs never use the strings "Source Control", "Move to", "New tab" or "Page" (checked on the first 100k chars of the desktop doc and on full-text grep of chars 100k-200k).

---

## 3. Claude Code Desktop: per-surface inventory

### Takeaway

Desktop Code tab has Diff/Changes, Files (editor), Terminal, Browser/Preview, Side chat, Plan, Background tasks/Subagent, iOS Simulator, PR/CI status (as a card, not a pane), plus a context/environment card rail. It has NO named Source Control pane, Checks pane, Linked items, Device (other than iOS Simulator) or Artifacts pane in the Code tab.

### Cited Findings

**Diff / Changes**

- Open: click line counts (e.g. `+12 -1`) in Changes card, select Changes, or Cmd+Shift+D (toggle). Scope: per session (worktree-aware); data from local git; cloud session diffs compare to base branch and may omit unpushed changes — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Inline comments to the agent: hover a line, click **+**, Enter to add; **Cmd+Enter** (Ctrl+Enter) submits all comments at once; "Claude reads your comments and makes the requested changes, which appear as a new diff" — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Diff "rebuilt for performance on large changesets" (Apr 2026) — [blog](https://claude.com/blog/claude-code-desktop-redesign)
- `/code-review` (local/SSH/WSL) yields a "Code review" card with **Walk through in changes** and **Apply fixes**; Feb 20 2026 article describes a "Review code" button that "leaves comments directly in the desktop diff view" — [Desktop docs](https://code.claude.com/docs/en/desktop); [Feb 2026 article](https://claude.com/resources/articles/preview-review-and-merge-with-claude-code)
- Compare-against-any-branch exists on the cloud diff view; computed from raw git blobs (no textconv) — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- "Uncommitted changes" dialog offers Stash/Discard (changelog fix mention, v7.37095.0 2026-11-24) — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)

**Files (file explorer / editor)**

- Open by clicking a file path in chat, or Files pane/Cmd+Shift+F (3P tip). Local: editable within working dir except view-only `.mcp.json`, `.claude/settings.json`; cloud/SSH/WSL: view-only; Auto save default on (v2.37337.1, 2026-10-13), disk-change conflict warning; right-click path menu: Attach as context, Open in (VS Code/Cursor/Zed...), Show in Finder, Copy absolute/relative/filename — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Line comments in an open file: "click the + beside a line, or select text and choose Add comment, and the comment is sent with your next message" (v2.19675.0, 2026-10-01) — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- File pane requires v7.37095.0+ (Browser pane v5.1231.0+) per managed-setting notes — [Desktop docs](https://code.claude.com/docs/en/desktop)
- **No documented persistent file-tree explorer** with Names/Contents search in docs; the Files pane is described as editor opened by path/Files button. Whether it has a tree is not stated (gap). [Gap]

**Terminal**

- Ctrl+` (docs); Cmd+J in 3P tip. Opens in session working dir, shares Claude's environment; "+" for new tabs; local and SSH only (limited on Windows remote, WSL may lack). Claude can run commands in the Terminal panel (Windows fix v2.19675.0) and read terminal tabs; 3P org config can restrict Claude to reading only — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)

**Browser / Preview**

- Cmd+Shift+B; "tabbed browser"; local sessions only for full Claude tools (SSH: no Browser tools/auto-verify). Claude starts dev servers (config `.claude/launch.json`: name, runtimeExecutable, runtimeArgs, port, cwd, env, autoPort, program, args, url, autoVerify), screenshots, inspects DOM, clicks, fills forms, reads console logs; Dev servers menu to start/stop; ⋮ menu: Keep cookies, Clear browsing data, Open links in built-in browser, Auto-verify changes; select element Cmd+Shift+S; site approval Allow once / for session (≤24h) / Always; clean profile separate from your browser; click HTML/PDF/video paths in chat to open — [Desktop docs](https://code.claude.com/docs/en/desktop)
- Introduced Feb 20 2026: "start dev servers and preview your running app directly in the desktop interface ... read console logs and catch errors ... select visual elements in the preview to give feedback" — [Feb 2026 article](https://claude.com/resources/articles/preview-review-and-merge-with-claude-code)
- Preview is scoped to session; auto-verify default on; Minimize button in local sessions — [Desktop docs](https://code.claude.com/docs/en/desktop)

**Side chat**

- Cmd+; / `/btw`. Reads main thread up to that point; answers not added to main conversation; works in local, SSH, WSL, cloud; one tab per side chat in a pane (v2.42304.0, 2026-10-15); can be minimized; deleting a session offers to delete closed side chats — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog); [blog](https://claude.com/blog/claude-code-desktop-redesign)

**Plan**

- Plan pane appears once the session has a plan (side panel or ⋮); also a "box at the end of the conversation ... that shows Claude's plan while it works" in local and SSH sessions (v2.42304.0) — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)

**Tasks / Background tasks / Subagent**

- "shows subagents, background shell commands, and dynamic workflows. Click any entry to see its output in the subagent pane or stop it." — [Desktop docs](https://code.claude.com/docs/en/desktop)

**iOS Simulator (Device)**

- **Public beta**, macOS only, local sessions only; Pro/Max/Ultra/Team/Enterprise (not HIPAA-enabled Enterprise, not third-party providers); requires Desktop v1.24012.0+ and Xcode. Pane opens automatically when Claude builds/launches in a simulator and streams device screen live; user can tap/swipe, hardware-button shortcuts, rotate, screenshot (Cmd+S) / record (Cmd+R); device picker, Attach/Detach, "Claude is using this device" badge; per-device consent; iPhone Duo fold poses (Desktop 4.29.0+, Xcode 27.1+; changelog v6.6395.0 2026-11-17). Devices shut down on quit, session archive, or 10 min after detach — [iOS Simulator doc](https://code.claude.com/docs/en/desktop-ios-simulator); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- From the CLI Claude drives the simulator via computer use instead — [iOS Simulator doc](https://code.claude.com/docs/en/desktop-ios-simulator)

**Pull request / CI (Checks) / auto-merge**

- Shown in the **Changes card** of the session rail (earlier layout: "CI" on status bar). After a PR opens: CI check status; ⋮ menu has **Auto-fix** (fix failing checks; local sessions also address new review comments from owners/members/collaborators/GitHub Apps) and **Merge when ready** (GitHub auto-merge; squash unless merge queue; disabled in SSH/WSL). Requires `gh` installed/auth. Auto-archive after PR merge/close setting. GitHub Enterprise Server supported (401 fix v5.1231.0) — [Desktop docs](https://code.claude.com/docs/en/desktop); [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Feb 20 2026: "enable auto-fix so Claude automatically attempts to fix any CI failures"; auto-merge once checks pass; monitoring continues in background — [Feb 2026 article](https://claude.com/resources/articles/preview-review-and-merge-with-claude-code)
- Changelog also mentions "GitLab merge request status" for 3P deployments (unlabeled entry) — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)

**Computer use (not a pane)**

- macOS and Windows; Pro/Max/Ultra, public beta for Team/Enterprise (Desktop v18.33141.0+); iOS app work uses the dedicated Simulator pane instead — [Desktop docs](https://code.claude.com/docs/en/desktop)

### Inferences

- **Surfaces Claude does NOT have (as of docs read):** dedicated Source Control pane (stage/commit UI), Checks pane, Linked items, a standalone "Device" pane beyond iOS Simulator, Artifacts pane in the Code tab, persistent file-tree with content search. PR + CI live as a card, not a surface. Gaps vs screenshots 3-5.
- Notable UX to copy: (1) diff **+** comments batched and sent with next message (Cmd+Enter); same in Files pane; (2) panes that auto-appear when Claude uses them (iOS Simulator, Plan, Tasks), manual open otherwise; (3) PR card with Auto-fix + Merge when ready toggles; (4) Minimize-to-corner for live panes (Terminal/Browser/Simulator/side chat); (5) side chat as per-chat tabs that read parent context but don't write back; (6) per-surface scope gating by environment (Terminal local/SSH only; Files editable local-only; Simulator local-only).

### Gaps

- Linked items, Pull request, and Source Control as surfaces: not found for Claude (desktop-changelog.md fetch also returned doc text, not a dated changelog; first-ship dates for side chat, iOS Simulator, Files pane not captured except version gates: panes/terminal/file editor v1.2581.0, simulator pane v1.24012.0, Minimize v4.0.0).
- Whether Files pane is a tree: not stated in docs I read.
- Layout persistence per session/project: not found.

---

## 4. Claude Code on the web (claude.ai/code, cloud sessions)

### Takeaway

claude.ai/code has a session sidebar and a panel beside the chat ("session rail": **Changes card** + activity), with a diff view (inline comments, compare-against-branch), PR creation (draft PR variant), and Auto-fix PR monitoring. I found no documentation of a terminal, file editor, or browser preview pane in the web UI itself.

### Cited Findings

- "After Claude pushes its changes to a branch, the Changes card in the panel beside the chat shows the lines added and removed ... Click the line counts ... to open the diff view." Panel hidden/shown via "Activity panel" or "Show session rail" — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web); [Web quickstart](https://code.claude.com/docs/en/web-quickstart)
- Diff: inline comments (hover line, +, Enter) "queue up until you send your next message, then they're bundled with it. Claude sees 'at src/auth.ts:47, ...'"; default compare vs base branch; **Compare against** any branch; may omit unpushed changes — [Web quickstart](https://code.claude.com/docs/en/web-quickstart); [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- **Create PR** button on the Changes card; right-click to switch to **Create draft PR** — [Web quickstart](https://code.claude.com/docs/en/web-quickstart)
- Auto-fix: toggle in PR ⋮ menu in Changes card; also `/autofix-pr` from CLI, mobile prompt, or paste PR URL; requires Claude GitHub App; Claude receives GitHub events (review comments, CI failures); cannot react to merge conflicts (no webhook); unavailable where PR Steward watches the PR — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- Sessions in a sidebar; archive/delete; session-level sharing; teleport to terminal ("Open in > Terminal (copy command)") — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- Permission modes in cloud: Auto, Accept edits, Plan (no Manual/Bypass) — [Web quickstart](https://code.claude.com/docs/en/web-quickstart)
- Plans: Pro, Max, Ultra, Team; Enterprise with premium or Chat+Claude Code seats; GitHub required for PR creation; no cloud for ZDR/HIPAA/CMEK orgs — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web); [Web quickstart](https://code.claude.com/docs/en/web-quickstart)
- Cloud sessions can be started from browser, mobile app Code tab, Desktop (Cloud), or `claude --cloud` — [Cloud docs](https://code.claude.com/docs/en/claude-code-on-the-web)
- In Desktop with a cloud session: Files pane is view-only; Terminal is local/SSH only; side chat works in cloud — [Desktop docs](https://code.claude.com/docs/en/desktop)

### Inferences

- The web UI exposes essentially one review surface (Changes/diff) plus PR/Auto-fix status; panes (Terminal, Browser, Files) are Desktop-only as far as docs show. The docs' "open Changes as a pane" link on the web page points at the Desktop doc, so the web may share the same codebase, but that is unconfirmed.
- Status (GA vs research preview) for claude.ai/code not stated in fetched pages; no "beta"/"research preview" label found (I did not search for older "research preview" launch language).

### Gaps

- Release date / current GA status of claude.ai/code not captured.
- Whether claude.ai/code has a terminal/file/preview pane: no evidence either way.
- Mobile layout of the panel not covered.

---

## 5. claude.ai web Chat and Claude desktop Chat/Cowork: Artifacts and other side panels

### Takeaway

Artifacts open in their own window/panel beside the conversation in Chat (web, desktop, mobile Artifacts tab). In late 2026 Artifacts became template-based (Doc, Page, Data, Sheets, Motion, etc.), with a library at claude.ai/artifacts. Cowork and Chat also gained a side panel that keeps a connector's interactive app open next to the conversation (v6.6395.0, 2026-11-17).

### Cited Findings

- "Artifacts open in their own window beside your conversation. Artifacts made from a template open on a canvas or page you can work in directly." Open by asking in chat, starting from a template in the Artifacts tab, or choosing "Output" in the message box — [Artifacts help](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
- Editing: ask Claude, edit template artifacts directly; highlight text in doc/Markdown > "Edit with Claude"; error state "Try fixing with Claude"; editing an earlier message branches the chat "with its own artifacts" — [Artifacts help](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
- Artifacts start private; sharing/publishing; legacy artifacts can still be published/shared but not created; AI-powered artifacts sign in with the viewer's Claude account (usage counts against viewer's plan); connected apps connect per viewer — [Artifacts help](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
- Available on Free, Pro, Max, Ultra, Team, Enterprise; "Some templates, like Data, Sheets, and Motion, have narrower availability or beta status"; mobile can view/edit in Artifacts tab, sharing settings on web/Desktop; library "Everything you make is saved to Artifacts" at claude.ai/artifacts — [Artifacts help](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)
- Changelog: v5.1231.0 (2026-11-10): "an artifact in the side panel reloading when reopened within a few minutes of using Refresh on it" fixed (confirms artifact-in-side-panel with Refresh); v6.28899.2 (2026-11-19) live-artifact and file-preview fixes (zoom, Find, F6 returns to app); v18.19841.1 (2026-12-01): "installing an artifact as an app with its own window and icon (beta)"; Cowork keyboard access to live artifacts: Tab to artifact, Enter to go in, F6/Esc back — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Release notes: Dec 1 2026 "Claude Design has moved into Claude" (standalone claude.ai/design closes Dec 14); Nov 24 2026 "Install Claude artifacts as apps" (beta, Mac/Windows); Nov 30 2026 Projects in beta on Team/Enterprise ("runs related work as parallel threads") — [Claude changelog](https://claude.com/changelog)
- v6.6395.0 (2026-11-17), tagged 3P: "Added a side panel in Cowork and Chat that keeps a connector's interactive app open next to the conversation." Also v7.37095.0 (3P): "Added Design and Slides (beta)... edit them in the app" — [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)
- Cowork task window has a right-side panel; exact sections disputed: one course page says Progress / Working folders / Context [3P], another says Progress / Project / Context [3P]. Anthropic's changelog confirms a "Progress panel" ticking subagent steps (v4.23118.1, 2026-11-09). Cowork desktop app is labeled **beta** — [Codefinity course](https://codefinity.com/courses/v2/2d0d5962-464c-40ac-8e22-2d0aaeebb3cf/b597d226-9811-4025-bcbf-1721b3de550f/e5f45cc2-eca2-4c89-b35f-8a80621905be) [3P]; [Camp Claude](https://camp-claude.github.io/learn/cowork-task-anatomy) [3P]; [changelog](https://claude.com/docs/cowork/claude-desktop-changelog); [Cowork getting started](https://support.claude.com/en/articles/13345190-get-started-with-cowork)
- Cowork Projects: local folders, instructions, links, memory; projects live on the computer only — [Cowork projects](https://claude.com/docs/cowork/guide/projects)

### Inferences

- Artifacts = the one Anthropic "right panel" where agent _output documents/apps_ are the content, scoped per conversation (artifact branches with message edits), with versions/library. Not mapped to HOA unless HOA wants agent-generated page/Page surface (cf. screenshot 2 "Page" tile).
- Cowork right panel is a status/progress/context rail (read-oriented), similar to Claude Code Desktop's session rail.

### Gaps

- Exact Cowork right-panel section names from first-party docs: not found.
- Artifacts GA/beta per template and date of new template-based Artifacts launch: not captured.
- Whether classic Chat Artifacts window supports tabs/multiple artifacts side-by-side: not stated.

---

## 6. IDE extensions: VS Code and JetBrains

### Takeaway

VS Code extension is a graphical chat panel that can be docked in the secondary (right) sidebar, primary sidebar, or editor area, with native diff viewer, plan-as-Markdown with inline comments, and sessions list. JetBrains plugin (labelled Beta) runs the CLI in the IDE terminal and contributes IDE-native diff viewing, selection/diagnostics sharing. Neither has a multi-surface side panel like the Desktop.

### Cited Findings

- VS Code: drag the panel to "Secondary sidebar (right side)", "Primary sidebar", or "Editor area"; `preferredLocation` setting `sidebar`/`panel` (default `panel`); commands Open in Side Bar / New Tab / New Window; tab dot: blue = permission pending, orange = finished while hidden; "Claude remembers your preferred location" — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- VS Code diff: side-by-side native diff; Manual mode asks permission; per-change Accept/Reject buttons (v2.1.275+; none if >100 changes); edit proposed content before accepting (Claude told you modified it) — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- VS Code plan: "automatically opens the plan as a full Markdown document where you can add inline comments to give feedback before Claude begins"; `/plan` (v2.1.280+) — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- VS Code sessions list (Session history button / Spark icon): groups (v2.1.229+), filters Needs input/Working/Completed (v2.1.271+), auto-archive after 14 days; Chrome via `@browser`; checkpoints (fork/rewind); **New Look** setting (`claudeCode.newLook`, v2.1.333+, default false) gates new UI incl. Mermaid rendering; `useTerminal` toggles CLI-style interface — [VS Code docs](https://code.claude.com/docs/en/vs-code)
- JetBrains: plugin "Claude Code [Beta]"; runs `claude` in integrated terminal; features: quick launch (Cmd+Esc), IDE diff viewer (Diff tool setting auto/terminal), selection context, file reference shortcut (Cmd+Option+K), diagnostics sharing via `getDiagnostics`; built-in local MCP server named `ide` — [JetBrains docs](https://code.claude.com/docs/en/jetbrains)

### Inferences

- IDE extensions delegate Files, Terminal, Source Control, Diff surfaces to the host IDE; the agent-specific UI is chat + diff accept/reject + plan doc. Useful copy: per-hunk accept/reject, plan as commentable document, tab status dots, selection-as-context.

### Gaps

- VS Code extension GA/beta statement not found ("beta" word absent on page).
- End of VS Code page (truncated after 100000 chars) not read.

---

## 7. Claude in Chrome side panel (browser extension)

### Takeaway

Claude in Chrome is a Chrome side panel (click toolbar icon; stays visible while browsing) with a chat that sees/acts on the page, now Cowork-based with skills/plugins/connectors; it can also be driven from Claude Code via the extension.

### Cited Findings

- "Click the Claude icon in your Chrome toolbar. The panel stays visible while you browse." Cowork-based panel saves conversations to history; sessions can be continued on web, Desktop, or mobile; skills, plugins, connectors work; shortcuts via "/"; visual context sharing; recorded workflows only in "classic" panel; "Switch back to classic" in panel menu; rollout gradual (Max/Ultra/Team; Pro as rollout reaches; Enterprise only if admin enables Cowork in cloud and Chrome); 1Password sign-in is beta — [Chrome help](https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome)
- Claude Code integration: `claude --chrome` / `/chrome` / `@browser`; opens tab group tied to the session; version 1.0.36+ of extension required; Chrome/Edge (other Chromium detected); not WSL — [Chrome + Claude Code docs](https://code.claude.com/docs/en/chrome)

### Gaps

- Side-panel GA/beta label for the extension not confirmed.

---

## 8. Canonical surface matrix (Claude apps only)

### Takeaway

Only Claude Code Desktop has a multi-surface right-hand workspace. Matrix below (Y = documented, Y* = third-party only, N = not found).

### Cited Findings

| Surface                            | Claude Code Desktop                                                                  | Claude Code web                       | VS Code ext                                 | Chat/Cowork desktop                              | Sources                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------- | ------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diff/Changes                       | Y (pane, Cmd+Shift+D, inline comments)                                               | Y (card + diff view, compare-against) | Y (native diff, per-change accept/reject)   | N                                                | [Desktop](https://code.claude.com/docs/en/desktop), [Cloud](https://code.claude.com/docs/en/claude-code-on-the-web), [VS Code](https://code.claude.com/docs/en/vs-code) |
| Files                              | Y (editor pane, Cmd+Shift+F per 3P; view-only in cloud/SSH/WSL)                      | N found                               | host IDE                                    | N (Cowork working folders as panel section [3P]) | [Desktop](https://code.claude.com/docs/en/desktop)                                                                                                                      |
| Terminal                           | Y (local/SSH, tabs)                                                                  | N found                               | host IDE                                    | N                                                | [Desktop](https://code.claude.com/docs/en/desktop)                                                                                                                      |
| Browser/Preview                    | Y (Cmd+Shift+B, local sessions)                                                      | N found                               | Chrome via @browser                         | live artifact preview                            | [Desktop](https://code.claude.com/docs/en/desktop)                                                                                                                      |
| Side chat                          | Y (Cmd+;, `/btw`, tabs per chat)                                                     | via Desktop cloud sessions            | N                                           | N                                                | [Desktop](https://code.claude.com/docs/en/desktop)                                                                                                                      |
| Device/Simulator                   | Y iOS Simulator (macOS, local, public beta)                                          | N                                     | N                                           | N                                                | [iOS doc](https://code.claude.com/docs/en/desktop-ios-simulator)                                                                                                        |
| Pull request                       | Card in Changes (not a pane); Auto-fix/Merge when ready                              | Card; Create PR/draft; Auto-fix       | N                                           | N                                                | [Desktop](https://code.claude.com/docs/en/desktop), [Web quickstart](https://code.claude.com/docs/en/web-quickstart)                                                    |
| Source control (stage/commit pane) | N found (Stash/Discard dialog only)                                                  | N                                     | host IDE                                    | N                                                | [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)                                                                                                    |
| Checks/CI                          | Inside Changes card (status + Auto-fix)                                              | Inside Changes card via Auto-fix      | N                                           | N                                                | [Desktop](https://code.claude.com/docs/en/desktop)                                                                                                                      |
| Plan/Tasks                         | Y (Plan pane, Background tasks/Subagent pane, plan box in chat)                      | permission mode Plan only             | Y (plan as Markdown doc w/ inline comments) | Cowork Progress panel                            | [Desktop](https://code.claude.com/docs/en/desktop), [VS Code](https://code.claude.com/docs/en/vs-code)                                                                  |
| Artifacts/Page                     | N in Code tab (HTML/PDF/video file preview opens in Browser pane)                    | N                                     | N                                           | Y (Artifacts window; templates; library)         | [Artifacts help](https://support.claude.com/en/articles/9487310-what-are-artifacts-and-how-do-i-use-them)                                                               |
| Linked items                       | N found                                                                              | N found                               | N                                           | N found                                          | none                                                                                                                                                                    |
| Context/Environment cards          | Y (session rail: Environment, Context, Connectors, Outputs, Changes, Servers, Tasks) | Y (rail)                              | N                                           | Cowork Context [3P]                              | [changelog](https://claude.com/docs/cowork/claude-desktop-changelog)                                                                                                    |

### Inferences

- HOA's canonical list is a superset of Claude's. Surfaces that Claude lacks but peers may have: Source control, Linked items, standalone Pull request surface, Checks surface, "Device" beyond iOS.
- New rows to add from Claude: **Session rail / details cards** (environment, context %, connectors, outputs, servers) and **Background tasks/Subagent output pane** and **Plan-in-chat box**.

### Gaps

- Not verified: Windows/Linux availability of the newest tabbed panel; whether iOS Simulator is accessible on the Linux build; platform parity of Files pane.
