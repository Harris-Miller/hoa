# OpenAI right-panel / side-panel surfaces: ChatGPT desktop app, Codex app, Codex IDE extension (as of 2026-12-05)

Context: HOA issue #169 proposes one right-panel surface (file tree). Goal here: inventory every surface in OpenAI's side panel plus panel chrome.

Naming note (important for the report writer): since 2026-07-09 the "Codex app" is no longer a separate product. It was merged into the ChatGPT desktop app (macOS + Windows; Linux in preview since Aug 2026), which has Chat / Work / Codex modes in one window. OpenAI docs moved from developers.openai.com/codex/* to learn.chatgpt.com/docs/* (308 redirects). Changelog titles still say "Codex app" (versions like 26.1120). So "ChatGPT desktop app" and "Codex app" are the same binary; "Codex-only" items are gated to Codex mode.

---

## 1. Surface inventory (which surfaces exist, how opened, scope, source, GA/beta, platforms)

### Takeaway

OpenAI's unified desktop app has a tabbed right pane whose confirmed-by-docs surfaces are: Review/Changes (diff + pull request review + checks), Files (viewer/tree + artifact previews), Terminal, Built-in Browser, Side chat, plus "Pages" (ChatGPT Space documents) and a Summary pane (plan/sources/artifacts). Device/iOS Simulator is NOT a confirmed native panel (docs only show an XcodeBuildMCP plugin). The IDE extension has none of these panes; the CLI TUI has its own sidebar (diff, files, side chats, subagents).

### Cited Findings

Canonical-surface matrix (confirmed = official doc/changelog; screenshot-only items are in section 5):

| Surface                           | Exists in ChatGPT desktop / Codex app?                                                                                                                                                                 | Opening / shortcuts (macOS; Win/Linux = Ctrl)                                     | Scope                                                                                                       | Data source                                                        | Status / dates                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Diff / Changes (review pane)      | Yes                                                                                                                                                                                                    | `/review` in composer; "Open review tab" Ctrl+Shift+G (Codex only)                | Per project in a git repo; multi-repo selector                                                              | Local git (unstaged/staged/commit/branch/last turn)                | Shipped with app launch 2026-02; multi-repo review Jul 27-31 2026                                                                                          |
| Files (viewer, file tree, search) | Yes                                                                                                                                                                                                    | "Toggle file tree" Cmd+Shift+E; "Search files" Cmd+P (Codex only)                 | Workspace (project/worktree); local multi-folder projects (Jul 2026)                                        | Local filesystem (+ remote host)                                   | File tabs Apr 6-10 2026; sidebar previews Apr 16 2026; ZIP browse Nov 19; CSV table Nov 23                                                                 |
| Terminal                          | Yes                                                                                                                                                                                                    | New tab > Terminal; toggle Ctrl+` ; "Toggle bottom panel" Cmd+J (Codex only)      | Per chat, "scoped to its current project or worktree"; multi-tab                                            | Local shell (PowerShell on Windows, zsh on mac); agent can read it | Terminal read by agent Mar 9-13 2026; multi terminal tabs Apr 16 2026                                                                                      |
| Browser / Preview                 | Yes (desktop app only; not in CLI or IDE ext)                                                                                                                                                          | New tab > enter URL; Cmd+T; click URL in chat; Cmd+Shift+. toggles browse/comment | Tabs inside right pane; profile separate from user's regular browser                                        | Live web / local dev server                                        | Live previews + page comments Apr 13-17 2026; computer use in browser Apr 20-24; Developer mode (CDP) Jun 8-12; WebMCP Aug 24-28; history search Jul 27-31 |
| Side chat                         | Yes (Codex only per shortcut table)                                                                                                                                                                    | Cmd+Opt+S; "Ask in side chat" on selected transcript text                         | Child of a parent chat; transcript separate; temporary by default, saved side chats reopenable from sidebar | Agent conversation                                                 | Floating always-on-top chat window Feb 9-13 2026; saved side chats on iOS Nov 18 2026                                                                      |
| Device / Simulator                | No confirmed native panel                                                                                                                                                                              | none found                                                                        | n/a                                                                                                         | Build iOS Apps plugin (XcodeBuildMCP) drives a simulator           | Plugin page gives no beta/GA label                                                                                                                         |
| Pull request                      | Yes, as "Code Review" plugin view opened from the sidebar; also "pull request review in the side panel" (Jul 6-10 2026)                                                                                | Sidebar > Code Review > pick a PR                                                 | Per selected PR; Pinned list                                                                                | GitHub/other source provider (remote)                              | PR activity/comments/push in app Apr 6-10 2026                                                                                                             |
| Source control                    | Not named as a tab in docs I could fetch; staging/revert lives in Review pane ("Changes panel")                                                                                                        | Stage all / Revert all, per file, per hunk                                        | Per repo                                                                                                    | Local git                                                          | Fixes in Oct 2026 (v26.1021, v26.1027)                                                                                                                     |
| Checks / CI                       | Yes inside PR Summary view ("Summary shows description, activity, comments, and checks"); "Fix" attaches failing checks to chat (prepares message, does not send)                                      | In PR view                                                                        | Per PR                                                                                                      | Remote provider                                                    | no date found                                                                                                                                              |
| Plan / Tasks / Summary            | Yes: chat sidebar "can surface the agent's plan, sources, generated files, and chat summary"                                                                                                           | automatic                                                                         | Per chat                                                                                                    | Agent output                                                       | "Summary pane" announced Apr 16 2026                                                                                                                       |
| Artifacts / Page                  | Artifacts: yes (documents, presentations, spreadsheets, PDFs, interactive HTML, .tex source + PDF beside chat). Pages: yes as ChatGPT Space documents ("a document you and ChatGPT can edit together") | Auto-open after task if "automatic previews" enabled; "New page" in sidebar       | Per file / per Page; Pages can be shared                                                                    | Agent-generated files / user-edited doc                            | Space + Pages announced Sep 28-Oct 2 2026 (DevDay); Page passage comments v26.1106 (Nov 10)                                                                |
| Linked items                      | Not found for OpenAI apps                                                                                                                                                                              |                                                                                   |                                                                                                             |                                                                    | Gap                                                                                                                                                        |
| Activity view                     | "Toggle Activity view" Cmd+Opt+U (when available)                                                                                                                                                      |                                                                                   |                                                                                                             |                                                                    | undocumented elsewhere                                                                                                                                     |

Location sorting ("sidebar" is ambiguous in OpenAI docs; do not count left-nav items as right-panel surfaces):

- Documented as right pane / tab: Browser (New tab > URL), Terminal (New tab > Terminal; may also be bottom panel), file tabs / file viewer, review tab (Ctrl+Shift+G), side chat, artifact previews "next to the chat". Evidence: [Browser](https://learn.chatgpt.com/docs/browser), [Terminal](https://learn.chatgpt.com/docs/integrated-terminal), [Artifacts viewer](https://learn.chatgpt.com/docs/artifacts-viewer), `right-panel` id in [#63717](https://github.com/openai/codex/issues/63717).
- Left navigation sidebar (almost certainly): Code Review PR list ("Open Code Review from the sidebar"), Pinned, saved side chats ("reopen from the sidebar"), "New page" button, Cmd+B "Toggle sidebar". Evidence: [Code review](https://learn.chatgpt.com/docs/code-review?surface=app), [Space](https://learn.chatgpt.com/docs/space).
- Location unconfirmed (ambiguous wording): Summary pane / "chat sidebar" (plan, sources, artifacts) and the PR review view (though Jul 6-10 2026 changelog says "pull request review in the side panel"). Treat as right-pane candidates only.

Sources per row:

- Merge of Codex app into ChatGPT desktop app on July 9, 2026 — [Wikipedia: OpenAI Codex](https://en.wikipedia.org/wiki/OpenAI_Codex) (cites 9to5Mac, 2026-07-09). Help article says desktop app = Chat, Work, Codex on macOS and Windows — [help.openai.com](https://help.openai.com/en/articles/20001276). Linux preview Aug 10-14 2026 — [What's new](https://learn.chatgpt.com/docs/whats-new.md).
- Full shortcut table (toggle sidebar Cmd+B / Cmd+Shift+S; bottom panel Cmd+J; terminal Ctrl+`; file tree Cmd+Shift+E; search files Cmd+P; review tab Ctrl+Shift+G; browser Cmd+T, back/forward/reload/copy URL, comment-mode Cmd+Shift+.; side chat Cmd+Opt+S; Activity Cmd+Opt+U; layout cycle Cmd+Shift+B; chat/tabs switch Cmd+Opt+B; full view Cmd+Shift+F) — [Commands reference](https://learn.chatgpt.com/docs/reference/commands.md)
- Review pane scopes, inline comments, stage/revert, PR view, checks — [Code review (app)](https://learn.chatgpt.com/docs/code-review?surface=app)
- Terminal scope per chat project/worktree, New tab > Terminal, agent can read it, actions in local environment run in the terminal — [Integrated terminal](https://learn.chatgpt.com/docs/integrated-terminal)
- Browser details, Annotate/Adjust, full view/split view, "Browser isn't available in Codex CLI or the Codex IDE extension", Developer mode needs approval, admin origin restrictions — [Browser](https://learn.chatgpt.com/docs/browser)
- Artifact/file viewer; summary content of chat sidebar; CLI has no visual preview; IDE ext opens docs in a compatible viewer — [Work with files / artifacts viewer](https://learn.chatgpt.com/docs/artifacts-viewer)
- Apr 16 2026 update: browser page comments, sidebar file previews (PDF, sheets, slides, docs), summary pane for plans/sources/artifacts, multiple terminal tabs, SSH devbox (described as alpha), GitHub review comments — [OpenAI blog: Codex for almost everything](https://openai.com/blog/codex-for-almost-everything)
- Desktop timeline: launch Feb 2-6 2026; floating always-on-top chat Feb 9-13; Windows Mar 2-6; terminal read Mar 9-13; PRs + workspace file tabs Apr 6-10; browser live previews/comments Apr 13-17; computer use in browser Apr 20-24; Chrome ext May 4-8; CDP Developer mode Jun 8-12; "inline editing in diffs" and "pull request review in the side panel" Jul 6-10; review across repositories (shows every repo and lines changed) Jul 27-31 — [What's new](https://learn.chatgpt.com/docs/whats-new.md)
- Codex app release notes: v26.903 (Sep 8) "Open with > New tab" on file diffs; v26.1007 (Oct 8) Changes-panel navigation; v26.1021 (Oct 23) staging file-type change fix; v26.1023 finding takes you to line; v26.1027 branch-switch restores staged state; v26.1106 (Nov 10) Pages comment focus; v26.1117 (Nov 19) ZIP browse in file viewer; v26.1120 (Nov 23) CSV table preview, Markdown remembers source/preview — [Gradually.ai Codex app changelog (third-party mirror)](https://www.gradually.ai/en/changelogs/codex-app/); ZIP entry also in [official changelog](https://learn.chatgpt.com/docs/changelog)
- iOS Simulator is a plugin/skill workflow (Build iOS Apps, XcodeBuildMCP), page "doesn't mention a dedicated app panel" — [iOS simulator use case](https://learn.chatgpt.com/use-cases/ios-simulator-bug-debugging)
- Pages: "A page is a document you and ChatGPT can edit together"; "New page" button in sidebar; shareable; comments; source links/files — [ChatGPT Space docs](https://learn.chatgpt.com/docs/space) (does not say it opens in a side panel/tab)
- Remote hosts: Settings > Connections; "In the chat footer, select the current run location, then select the destination host"; availability varies by rollout — [Remote connections](https://learn.chatgpt.com/docs/remote-connections). "Continue a chat on another host" moves chat + Git state, Jun 15-19 2026 — [What's new](https://learn.chatgpt.com/docs/whats-new.md)
- Multi-folder local projects (secondary folders available to file search/read/edit) Jul 20-24 2026 — [What's new](https://learn.chatgpt.com/docs/whats-new.md)

### Inferences

- The surface set is a "closed catalog of tab types" (Browser, Terminal, Files, Page, Side chat, Review) opened from a New tab page; Checks/PR are nested in a PR view rather than top-level tabs in docs.
- No OpenAI doc names a Device/Simulator panel or Linked items; if those appear in screenshot 3 they are probably from a different product (see section 5).

### Gaps

- Where the Summary pane and PR review view live (right pane vs left sidebar) is not stated unambiguously; docs use "sidebar" for both the left nav and the right pane.
- No doc found enumerating a "Source Control" or standalone "Checks" tab, nor the "Names / Contents" file-explorer toggle (screenshots 4-5).
- No official doc describing the "Page" tile on the New tab page; only ChatGPT Space "Pages" doc exists (does not mention side panel).
- Changelog pages are huge and my fetcher only read slices; some Codex app entries (Feb-Aug 2026 version numbers) were not itemised.
- No beta/GA label found for the in-app browser, side chat, Files, or terminal (docs say rollout varies); SSH devbox described as alpha (Apr 2026 blog), remote connections later GA-ish but unlabeled.

---

## 2. Panel chrome (launcher vs tabs, docking, maximize, resize, persistence)

(See the "Location sorting" block in section 1: docs' "sidebar" often means the left nav, not the right pane.)

### Takeaway

Confirmed: right pane with tabs opened via "New tab"; layout modes full view / split view / hidden tabs; separate bottom panel (Codex mode) and a setting that chooses whether terminal opens in bottom or right panel. Resize/persistence per thread are not documented.

### Cited Findings

- Layout modes: "Enter full view" / "Enter split view"; Cmd+Shift+B cycles "Full view, split view, or hidden tabs"; Cmd+Opt+B switches between chat and tabs in full view — [Browser](https://learn.chatgpt.com/docs/browser), [Commands](https://learn.chatgpt.com/docs/reference/commands.md)
- Bottom panel toggle Cmd+J ("Codex only") separate from sidebar toggle Cmd+B — [Commands](https://learn.chatgpt.com/docs/reference/commands.md)
- Setting lets users choose whether terminal shortcut/environment actions open terminal tabs in bottom or right panel ("Default terminal location": Bottom or Right) — [GitHub issue #35367](https://github.com/openai/codex/issues/35367) (user report describing the setting); changelog snippet corroborating — search summary of [changelog](https://learn.chatgpt.com/docs/changelog) (not verified at the line level)
- The pane's start state is labelled "New tab" with an empty address field and "start tiles"; the internal log ids include `right-panel` and `hidden-browser-use` — [openai/codex #63717](https://github.com/openai/codex/issues/63717) (opened 2026-11-24, app 26.1120)
- Tabbed browsing in internal browser exists per a community reply (2026-10-11); proposals for unified workspace tabs and side-by-side Chat/Codex panes remain feature requests — [community: Unified Workspace Tabs](https://community.openai.com/t/unified-workspace-tabs-across-chat-work-and-codex/1403967)
- Windows issue: side panel can host a side chat but cannot open a normal ChatGPT conversation; "Toggle Bottom Panel"/"Open Terminal" do nothing outside Codex mode; reporter asks for resizable, per-project persisted layout (i.e. not currently provided) — [openai/codex #35367](https://github.com/openai/codex/issues/35367)
- Codex IDE extension / CLI: CLI TUI 0.174.0 (2026-12-04) can dock and resize a task list beside a full-screen conversation, has mouse controls to hide/restore the TUI sidebar, workspace divider drag/resize cursor — [changelog](https://learn.chatgpt.com/docs/changelog)

### Inferences

- Pop-out: only evidence is the floating always-on-top side-chat window (Feb 2026); no doc of tab pop-out. Maximize is "full view".

### Gaps

- No doc on per-thread persistence of open tabs; no doc on drag-to-reorder or splitting the right pane.
- The Cmd+J toggle in docs says "bottom panel" while the setting suggests terminal may also live in the right panel; precise bottom-panel contents beyond terminal unknown.

---

## 3. Diff / review UX worth copying

### Takeaway

Review pane is the most developed surface: five scopes, three-level stage/revert, line comments that are drafted then sent via a chat message, and a PR view that links back to threads.

### Cited Findings

- Default scope Unstaged; also Staged, Commit, Branch (vs base), Last turn; repo selector for multi-repo with "All repos" for Last turn; review requires git repo; `/review` runs in current chat or Detached separate chat (Settings > General > Code review) — [Code review](https://learn.chatgpt.com/docs/code-review?surface=app)
- Inline comments: hover line, "+" button, write, submit, then you send a follow-up chat message; docs advise explicit intent ("Address the inline comments and keep the scope minimal") — same source. (Comments are not auto-sent; Codex treats them as guidance.)
- Cmd-click a line opens it in chosen editor; "Open with > New tab" on file diffs (Sep 8) — [Code review](https://learn.chatgpt.com/docs/code-review?surface=app), [Gradually](https://www.gradually.ai/en/changelogs/codex-app/)
- PR view (Code Review plugin): Summary (description, activity, comments, checks) and Changes (files + diff); Mark as viewed; Pinned PRs; Stack for dependent PRs; Threads links back to chats; comments from Summary/Changes post to provider immediately; chat drafts post only on Submit review (Comment/Approve/Request changes); Checks "Fix" attaches failing checks to chat as an unsent message — same source
- Inline editing in diffs added Jul 6-10 2026 — [What's new](https://learn.chatgpt.com/docs/whats-new.md)
- Review panel shows changes from the project's Git state, including changes Codex didn't make — Troubleshooting page via search summary ([developers.openai.com/codex/app/troubleshooting](https://developers.openai.com/codex/app/troubleshooting), not directly fetched)

### Inferences

- Draft-then-send comment design avoids accidental agent turns; the PR view separates "post to provider" from "send to agent".

### Gaps

- Docs list no keyboard shortcuts inside review pane beyond Ctrl+Shift+G.

---

## 4. Side chat, Browser, Page/Artifacts semantics

### Takeaway

Side chat = temporary child conversation with separate transcript (distinct from fork); browser = annotate mode feeding the chat; artifacts = auto-opened viewers; "Page" most likely = ChatGPT Space collaborative document (inferred).

### Cited Findings

- (Search snippet, unverified; not read from fetched pages) Side chat: opens a side chat whose transcript is separate from parent; temporary by default, saved ones reopen from sidebar; "Ask in side chat" from selected transcript text uses selection as starting context; /fork instead clones into new primary chat — search summary of [Developer commands](https://learn.chatgpt.com/docs/developer-commands) and [Remote engineering blog](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) (summary only; not read line by line)
- Side chat additions: floating always-on-top window (Feb 9-13 2026); "ask about a YouTube video, reference your open tabs" (Jul 30 2026); saved on paired computers (iOS 1.2026.314, Nov 18) — [What's new](https://learn.chatgpt.com/docs/whats-new.md), [changelog](https://learn.chatgpt.com/docs/changelog)
- Browser Annotate: click element/drag area, write comment, then message chat; "Adjust" adds font/text/spacing/color feedback; sensitive actions need confirmation; cannot automate file uploads — [Browser](https://learn.chatgpt.com/docs/browser)
- Artifacts: "When automatic previews are enabled, the app can open a generated file after a task finishes" — [Artifacts viewer](https://learn.chatgpt.com/docs/artifacts-viewer)
- Pages definition — [Space](https://learn.chatgpt.com/docs/space)

### Inferences

- The "Page" tile in the New tab launcher likely creates/opens a ChatGPT Page (collaborative doc, with passage comments per v26.1106) — inferred, no doc ties the tile to Pages.

### Gaps

- Side-chat scope relative to worktree/files (does it inherit repo context?) not confirmed from a primary doc.

---

## 5. Screenshot attribution (ground truth supplied by user)

### Takeaway

Only screenshot 2 matches OpenAI's desktop app with moderate confidence. Screenshots 1, 4, 5 are unclear; screenshot 3 probably is not OpenAI.

### Cited Findings (what supports/contradicts)

- Screenshot 2 ("New tab", search/URL box, Open tiles Side chat/Terminal/Page/Files, "..." menu, maximize + panel toggle): consistent with the ChatGPT desktop app's "New tab" pane described in [openai/codex #63717](https://github.com/openai/codex/issues/63717) (empty address field + start tiles) and "New tab > Terminal / enter a URL" in [Terminal](https://learn.chatgpt.com/docs/integrated-terminal) and [Browser](https://learn.chatgpt.com/docs/browser). Believed: ChatGPT desktop app (Codex mode or Work). Confidence: medium. Note the screenshot's tiles omit Browser and Diff, so tile list may be configurable/contextual (the "..." menu).
- Screenshot 1 (Changes Shift+Cmd+D, Browser Shift+Cmd+B, Files Shift+Cmd+F, Terminal Cmd+J, Side chat Cmd+;, iOS Simulator): shortcuts DO NOT match OpenAI's documented table (Shift+Cmd+F = full view, Shift+Cmd+B = layout cycle, Shift+Cmd+D = environment action, side chat = Cmd+Opt+S, review = Ctrl+Shift+G) — [Commands](https://learn.chatgpt.com/docs/reference/commands.md). Believed: unknown / not the OpenAI app. (Cmd+J does match "toggle bottom panel".)
- Screenshot 3 ("Open a surface": Browser, Terminal, Files, Diff, Pull request, Linked items, Device, Side chat, single-letter hotkeys; maximize + bottom-dock + right-dock buttons): no OpenAI doc names "Linked items" or "Device" surfaces. This session's tool list includes t3-code MCP tools (device_open, link_pull_request, html_preview) so a possible lead is T3 Code (weak evidence, local tooling only). Believed: unknown, not attributable to OpenAI.
- Screenshots 4-5 (icon strip Files / grid / Source Control Cmd+Shift+G / Checks; Names/Contents toggle; Find files; status bar Agent, "2 CLI updates", "0 hosts"): "Checks" and "hosts" have loose OpenAI analogues (PR Checks; remote hosts) but Source Control Cmd+Shift+G conflicts with documented review shortcut Ctrl+Shift+G, and no OpenAI doc mentions a Names/Contents toggle or such a status bar. Believed: unknown.

### Inferences

- Treat only the "inferred from screenshot" rows as unconfirmed for OpenAI. If screenshots 1/3/4/5 are from another harness, they should not be counted as OpenAI capabilities.

### Gaps

- Could not verify the screenshots' app of origin; the user should confirm.

---

## 6. Codex IDE extension and Codex CLI (other OpenAI surfaces with panels)

### Takeaway

IDE extension has no right-panel surface set of its own (relies on host IDE); the browser and visual file preview are desktop-only. The CLI TUI gained its own sidebar (tabs, previews, /diff, side chats) in Nov-Dec 2026.

### Cited Findings

- "Browser isn't available in Codex CLI or the Codex IDE extension" — [Browser](https://learn.chatgpt.com/docs/browser)
- Codex CLI "doesn't include a visual file preview or annotation interface," IDE extension opens documents/PDFs in a compatible viewer — [Artifacts viewer](https://learn.chatgpt.com/docs/artifacts-viewer)
- CLI TUI sidebar timeline from changelog: 0.171.0 (2026-11-20) read-only document previews, image previews, conversation files in sidebar chooser, subagents in sidebar chooser; 0.172.0 (11-24) preview error messages; 0.173.0 (12-02) open previews refresh on disk change; 0.174.0 (12-04) `/diff` opens in sidebar tab, side-chat scrollback save/cycle, agent command center docked beside conversation, mouse hide/restore sidebar, remote sidebar file previews with size limit — [changelog](https://learn.chatgpt.com/docs/changelog)
- IDE extension GA/feature docs: no page fetched (learn.chatgpt.com/docs/ide-extension returned 404)

### Inferences

- The TUI sidebar mirrors desktop surfaces (diff, files, side chats, subagents) in a terminal, i.e. OpenAI treats "sidebar tab set" as a cross-surface pattern.

### Gaps

- IDE extension panel capabilities not verified (no working primary doc found).
