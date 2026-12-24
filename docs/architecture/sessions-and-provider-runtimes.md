# Sessions and Provider runtimes today

> [Hub-owned agent sessions](../adr/0009-hub-owned-agent-sessions.md)
>
> Records the target architecture. This page describes what runs today, before the cutover in [#726](https://github.com/Harris-Miller/hoa/issues/726).

Status: describes the architecture on `develop` as of 2026-12-24, during the Hub-owned sessions work (epic #647, issues #725 and #726): the Harness source lives in `libs/orchestration`, and it still runs in each webview.

This document covers who launches the agent processes (Provider runtimes), who owns session state, and how the Hub fits in. It does not cover the Hub store schema, theming, or the Settings UI.

## Summary

- Every UI instance (the desktop app, and each VS Code window) runs its own **Agent Harness** in its webview. The Harness is the ACP Client.
- Each Harness launches its **own** Provider runtime per launch target (`claude-agent-acp`, `codex-acp`, `antigravity-acp`, `cursor-acp`) and talks ACP to it over stdio.
- Session state (transcript, Pending interactions, Prompt turns, config) lives in Effect Atoms inside that webview. Nothing else sees it.
- The **Hub** (`apps/hub`) is a detached Node process, one per HOA home. It owns the SQLite state database (Projects, Tracked sessions, Pins, Workstreams) and serves Harness tools to agents over MCP. It does **not** own sessions or agent processes.
- Two UI instances that open the same `sessionId` get two independent agent connections. They do not share live updates.

## System context

```mermaid
C4Context
  title Today: each UI instance owns its Provider runtimes and session state
  UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="2")
  Person(user, "User")
  System_Boundary(desk, "apps/desktop") {
    System(dwv, "Desktop webview", "Harness atoms, reducer, Pending interactions, load-or-resume choice")
  }
  System_Boundary(vsc, "apps/vscode window") {
    System(vwv, "VS Code webview", "Its own Harness atoms, reducer and state")
    System(ext, "Extension host", "Fulfils spawns over IPC")
  }
  System(hub, "hoa-hub (Node)", "SQLite store, MCP tools, routes tool calls to the owning client")
  System_Ext(a1, "claude-agent-acp (desktop's)")
  System_Ext(a2, "claude-agent-acp (VS Code's)")
  Rel(user, dwv, "uses")
  Rel(user, vwv, "uses")
  Rel(dwv, a1, "ACP over stdio (Tauri shell)")
  Rel(ext, a2, "ACP over stdio")
  Rel(dwv, hub, "store + tool calls, WS")
  Rel(vwv, hub, "store + tool calls, WS")
  Rel(a1, hub, "MCP over HTTP")
  Rel(a2, hub, "MCP over HTTP")
```

## Where the code runs

| Piece                      | Runs in                                                                                     | Code                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent Harness (ACP Client) | The webview (desktop WebView or VS Code webview). No `node:*` imports.                      | `libs/orchestration/src/harness` (portable Harness), `libs/ui/src/atoms` and `libs/ui/src/host` (window side)                                                                            |
| ACP wire                   | The webview                                                                                 | `libs/effect-acp` (`connectAcpAgent`)                                                                                                                                                    |
| Process spawn, desktop     | Tauri shell plugin, called from the webview                                                 | `libs/context-services-tauri/src/ChildProcessSpawnerLive.ts`                                                                                                                             |
| Process spawn, VS Code     | Extension host (`node:child_process`), requested by the webview over IPC                    | `apps/vscode/src/host/hostFulfillment.ts`                                                                                                                                                |
| Provider runtimes          | Child processes of the desktop app or of the VS Code extension host                         | Claude and Codex: user-installed under `~/.hoa/providers/<id>/runtime/<version>/` (ADR 0017). Antigravity and Cursor: the vendor CLI from PATH (`agy acp`, `cursor-agent acp`; ADR 0013) |
| Hub                        | Detached Node process, one per HOA home (HOA and HOA Dev). It does not run the Harness yet. | `apps/hub`                                                                                                                                                                               |

The rules behind this layout:

- [Desktop ADR 0001](../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md): HOA drives agents through ACP adapters, never vendor LLM SDKs.
- [Desktop ADR 0002](../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md): the Harness runs in the webview, so host capabilities go through portable Host services.
- [VS Code ADR 0003](../../apps/vscode/docs/adr/0003-webview-lifetime-process-tracker.md) and issue #65: webview lifetime equals session lifetime. Disposing the webview kills its agent processes.
- [Root ADR 0003](../adr/0003-shared-mcp-hub-detached-from-clients.md), [0005](../adr/0005-hub-owned-state-database.md), [0006](../adr/0006-hub-store-over-clients.md): the Hub is shared, detached, owns the database and speaks to clients over one WebSocket.

## Agent environment

Agent processes inherit the environment of the app that spawns them.

- **Desktop** imports the exports of the user's interactive login shell (`$SHELL`) once at startup on macOS and Linux (`apps/desktop/src-tauri/src/shell_env.rs`), because Finder and Dock launches get a minimal environment. On Windows it only refreshes `PATH`.
  - Values the app was launched with win, except `PATH`, where the shell's export wins, even when empty.
  - These are never taken from the shell, so a startup file cannot move the app off its profile or change the host's lifecycle: `HOA_HOME`, `HOA_PEER_HOME`, `HOA_HOST`, `HOA_VSCODE_REMOTE_NAME`, `HOA_REMOVE_WEBVIEW_PROFILE`, `HOA_MCP_BRIDGE`. Set by a launcher, they are kept.
  - Also not taken: the shell's `_`, `PWD`, `OLDPWD` and `SHLVL`, the capture's own `DISABLE_AUTO_UPDATE=true`, and entries that are not UTF-8.
  - A failed capture changes nothing. There is no timeout: a startup file that never returns blocks launch.
- **VS Code** processes inherit the extension host's environment.
- **Hub startup** inherits the starting Host's environment with `NODE_DEBUG` cleared to keep subprocess environment dumps out of `hub.log`. The Hub's worktree consolidation finds repositories relative to each Project folder, ignoring Git's repository-selection environment overrides.

## Inside one Harness

Each webview holds one **Backend harness** per launch target. Bootstrap spawns the adapter or vendor CLI, connects, sends `initialize` (protocol 1), runs the config probe on a cold cache (a warm Antigravity bootstrap verifies sign-in instead), then reports `ready` (`backendHarness.ts`). The connection is registered with `registerBackendConnection` (`sessionRpc.ts`), and every session RPC goes through it.

```mermaid
flowchart LR
  subgraph Webview["One webview (desktop or VS Code)"]
    UI["React components"]
    ATOMS["Effect Atoms<br/>backendHarnessSnapshotAtom per launch target"]
    LIFE["Session lifecycle<br/>create / activate / close / fork / rewind"]
    TURN["Prompt turn<br/>send / steer / queue / cancel"]
    RPC["sessionRpc<br/>registered ConnectionHandles"]
    CB["Client handlers<br/>session/update, permission, elicitation"]
    FOLD["Harness event fold<br/>+ sessionUpdateReducer (pure)"]
    PI["Pending interactions<br/>(resolve once)"]
    HUBC["Hub client<br/>store + tool handlers"]
  end
  SPAWN["ChildProcessSpawner<br/>(Tauri shell, or VS Code extension host)"]
  AGENT["ACP adapter process<br/>e.g. claude-agent-acp"]
  HUB["hoa-hub"]

  UI --> LIFE & TURN
  LIFE & TURN --> RPC
  RPC -- "ACP requests over stdio" --> AGENT
  SPAWN -. "spawns at bootstrap" .-> AGENT
  AGENT -- "session/update, request_permission,<br/>elicitation" --> CB
  CB --> FOLD --> ATOMS
  CB --> PI --> ATOMS
  ATOMS --> UI
  UI -- "user answers" --> PI -- "response" --> AGENT
  HUBC <--> HUB
  LIFE --> HUBC
```

Key points:

- **The reducer is pure.** `sessionUpdateReducer.ts` folds ACP `session/update` payloads into Chat items. The Harness event fold coalesces streamed text before it reaches the snapshot ([UI ADR 0022](../../libs/ui/docs/adr/0022-coalesce-streamed-text-at-the-harness-event-fold.md)).
- **One writer.** `harnessSnapshot.ts` is the single writer of each Backend harness snapshot. Transitions are pure and applied to the latest value.
- **Pending interactions hold callbacks.** A Pending permission or elicitation stores the `resolve` function that answers the agent, guarded so it answers at most once (`pendingInteractions.ts`).
- **The fs and terminal client methods are stubs.** The agent never reads files through the Harness.
- **HOA does not store transcripts.** Session History rows (Tracked sessions) live in the Hub's SQLite store, keyed by `(launchTarget, sessionId)`. The transcript comes from the agent when a session is reopened.

## Reopening a session

The Harness decides between `session/load` and `session/resume` from its own local state ([desktop ADR 0004](../../apps/desktop/docs/adr/0004-activate-load-vs-resume-heuristic.md), amended for Agent capabilities).

```mermaid
flowchart TD
  A["User activates an inactive<br/>Session History entry"] --> C{"Agent advertises<br/>session resume?<br/>(and not Cursor)"}
  C -- no --> L["session/load<br/>agent replays history as session/update"]
  C -- yes --> T{"This webview's snapshot has<br/>a non-empty transcript?"}
  T -- yes --> R["session/resume<br/>no replay"]
  T -- no --> L
  L & R --> LIVE["Session live in this webview only"]
```

The choice depends on what **this** webview remembers. Another window's state never enters into it.

## The Hub's role

The Hub is started by whichever client finds none on `/health`. The client spawns the bundled launcher, which starts `hub.mjs` detached and exits, so the Hub outlives the client. It binds a fixed `127.0.0.1` port (the single-instance lock) and exits after a 30 second grace period once no client is connected. Clients require an exact protocol version match.

```mermaid
flowchart LR
  subgraph Clients
    D["Desktop webview"]
    V["VS Code webview"]
  end
  subgraph Hub["hoa-hub (Node)"]
    WS["/clients WebSocket<br/>secret from 0600 discovery file"]
    STORE[("SQLite Hub store<br/>Projects, Tracked sessions,<br/>Pins, Workstreams")]
    MCPH["MCP over HTTP<br/>per-session bearer credential"]
    ROUTE["Tool call router<br/>credential to owning client"]
  end
  AG["Agent process<br/>(owned by one client)"]

  D & V <-- "store requests,<br/>change notifications" --> WS
  WS <--> STORE
  AG -- "tools/call e.g. submit_handoff,<br/>spawn_subagent" --> MCPH --> ROUTE
  ROUTE -- "toolCall over WS" --> WS
  WS -- "to the client that owns the session" --> D
  D -- "toolResult" --> WS --> ROUTE --> MCPH --> AG
```

- When an agent advertises `mcpCapabilities.http`, the Harness injects the Hub as an HTTP MCP server in `session/new`, `session/load`, `session/resume` and `session/fork`, with a per-session credential (`hubSessions.ts`).
- Tool **logic** stays in the Harness (`HUB_TOOL_HANDLERS`). The Hub only validates arguments and results and routes the call to the client that registered the credential.
- Store writes commit atomically and are announced to every client, so the session **list** is shared across windows. Live session **content** is not.

## Two windows, one session

This is the main limitation the Hub-owned sessions epic addresses.

```mermaid
flowchart TD
  subgraph Desktop["Desktop webview"]
    DS["Snapshot for session S<br/>(own transcript, own Pending interactions)"]
  end
  subgraph VSCode["VS Code webview"]
    VS["Snapshot for session S<br/>(own transcript, own Pending interactions)"]
  end
  DA["claude-agent-acp #1"]
  VA["claude-agent-acp #2"]
  DISK[("Agent's on-disk session S<br/>e.g. ~/.claude/projects JSONL")]

  DS <-- "ACP" --> DA
  VS <-- "ACP" --> VA
  DA --> DISK
  VA --> DISK
```

- A prompt sent in one window streams only into that window. The other sees it only after a later `session/load`.
- Each process answers its own permission requests. A prompt waiting in one window is invisible in the other.
- Behaviour when both connections hold the same session differs per agent: Codex refuses the second connection (`thread_active_writer`), and Claude accepts it but handles each connection's requests separately.
- Closing a VS Code webview ends its sessions (by design, per issue #65). A webview reload drops the in-memory state and reopens with `session/load`.

## Related

- Epic #647: Hub-owned sessions with switchable ACP or direct Claude and Codex runtimes.
- Issue #725: ADR for Hub-owned sessions and the sync protocol.
- Issue #726: move the ACP setup into the Hub.
- [`docs/research/2026-09-23-ahp-desktop-as-shared-orchestrator.md`](../research/2026-09-23-ahp-desktop-as-shared-orchestrator.md)
- [`docs/research/2026-12-21-issue-647-direct-claude-codex-runtimes.md`](../research/2026-12-21-issue-647-direct-claude-codex-runtimes.md)
