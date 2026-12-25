# Sessions and Provider runtimes

> **Proposal, not yet in effect.** This is the version of [Sessions and Provider runtimes today](../sessions-and-provider-runtimes.md) for the cutover PR of [#726](https://github.com/Harris-Miller/hoa/issues/726). It incorporates the [plan review decisions](./README.md#decisions-from-the-726-plan-review). New file, frame and flag names are provisional.

This document covers who launches the agent processes (Provider runtimes), who owns session state, and how several windows share one session. It does not cover the Hub store schema, theming, or the Settings UI.

PR 4 stages the Hub command path without switching either Host. The Hub routes Attention to the window that started the turn while that window is connected and has an attachment to the Session tree. Otherwise, the Hub uses the connected window with an attachment to the Session tree and the most recent command or Selection change. When a Handoff’s starting attachment expires, another attachment can keep its source turn alive. If that turn succeeds with a submitted document, the Session feed reports Handoff readiness. An attached window can retry delivery and owns the retry’s Selection. The Hub locks Send at admission while a Handoff is running and continues to accept Steering, Queue and Cancel under their usual rules.

## Summary

- The **Hub** (`apps/hub`) is a detached Node process, one per HOA home. It runs the **Agent Harness**, which is the ACP Client.
- The Harness launches **one** Provider runtime per launch target (`claude-agent-acp`, `codex-acp`, `antigravity-acp`, `cursor-acp`) for the whole HOA home, and talks ACP to it over stdio.
- The Hub owns one live Session per `(launchTarget, sessionId)`, including its transcript, Composer draft, Prompt turns, Pending interactions, Queued message and config.
- Each window (the desktop app, or a VS Code webview) subscribes to that state over the `/clients` WebSocket and sends commands. Windows showing the same session see the same thing.
- An **Attached** window keeps a Session live through a brief disconnect. When the last attachment expires after five seconds, the Hub cancels any turn and closes the Session.
- The Hub also owns the SQLite state database and is the only writer of User settings.

## System context

```mermaid
C4Context
  title The Hub owns the Provider runtimes and session state
  UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="2")
  Person(user, "User")
  System_Boundary(desk, "apps/desktop") {
    System(dwv, "Desktop webview", "Selection, Virtual draft, copy of Session state")
  }
  System_Boundary(vsc, "apps/vscode window") {
    System(vwv, "VS Code webview", "Selection, Virtual draft, copy of Session state")
  }
  System(hub, "hoa-hub (Node)", "Agent Harness, live Sessions, SQLite store, User settings, MCP tools")
  System_Ext(claude, "claude-agent-acp")
  System_Ext(codex, "codex-acp")
  Rel(user, dwv, "uses")
  Rel(user, vwv, "uses")
  Rel(dwv, hub, "commands, session sync, store, WS")
  Rel(vwv, hub, "commands, session sync, store, WS")
  Rel(hub, claude, "ACP over stdio")
  Rel(hub, codex, "ACP over stdio")
  Rel(claude, hub, "MCP over HTTP")
  Rel(codex, hub, "MCP over HTTP")
```

## Where the code runs

| Piece                                                                | Runs in                                                    | Code                                                                                                                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent Harness (ACP Client)                                           | The Hub                                                    | `libs/orchestration/src/harness`                                                                                                                                                         |
| Shared state types and pure selectors                                | The Hub and the webviews. No `node:*` imports.             | `libs/orchestration/src/harness`, exported to `@lib/ui` by subpath                                                                                                                       |
| ACP wire                                                             | The Hub                                                    | `libs/effect-acp` (`connectAcpAgent`)                                                                                                                                                    |
| Provider process spawn                                               | The Hub, with Effect's Node `ChildProcessSpawner`          | `apps/hub`                                                                                                                                                                               |
| Provider runtimes                                                    | Child processes of the Hub                                 | Claude and Codex: user-installed under `~/.hoa/providers/<id>/runtime/<version>/` (ADR 0017). Antigravity and Cursor: the vendor CLI from PATH (`agy acp`, `cursor-agent acp`; ADR 0013) |
| Sync client, Selection, Virtual draft, components                    | The webview                                                | `libs/ui`                                                                                                                                                                                |
| Window-local processes (the Hub launcher, file listing for mentions) | Tauri shell plugin, or the VS Code extension host over IPC | `libs/context-services-tauri`, `apps/vscode/src/host`                                                                                                                                    |
| Hub                                                                  | Detached Node process, one per HOA home (HOA and HOA Dev)  | `apps/hub`                                                                                                                                                                               |

The rules behind this layout:

- [Root ADR 0009](../../adr/0009-hub-owned-agent-sessions.md) describes the Hub's ownership of live Sessions and work that continues across a disconnect.
- [Root ADR 0003](../../adr/0003-shared-mcp-hub-detached-from-clients.md), [0005](../../adr/0005-hub-owned-state-database.md), [0006](../../adr/0006-hub-store-over-clients.md): the Hub is shared, detached, owns the database and speaks to clients over one WebSocket.
- [Desktop ADR 0001](../../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md), as superseded in part by root ADR 0009: agents are reached through ACP, or through a Virtual ACP agent behind the same boundary.
- [Desktop ADR 0002](../../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md): webview code has no `node:*` imports.
- [VS Code ADR 0003](../../../apps/vscode/docs/adr/0003-webview-lifetime-process-tracker.md): the process tracker covers only processes the webview itself starts, never Provider runtimes.

**Agent environment.** Agents inherit the Hub's environment. The Host that starts the Hub supplies it with `NODE_DEBUG` cleared to keep subprocess environment dumps out of the Hub log. A running Hub keeps its startup environment. Desktop applies the [login-shell import rules](../sessions-and-provider-runtimes.md#agent-environment) before launching the Hub. Per-window environments, such as a VS Code window opened from a customized terminal, do not reach the agents.

## One session, end to end

```mermaid
flowchart LR
  subgraph W1["Desktop webview"]
    U1["Components"]
    S1["Sync client<br/>copy of session state"]
    L1["Selection, Virtual draft"]
  end
  subgraph W2["VS Code webview"]
    U2["Components"]
    S2["Sync client<br/>copy of session state"]
    L2["Selection, Virtual draft"]
  end
  subgraph Hub["hoa-hub"]
    CMD["Session commands<br/>serialized admission"]
    ATT["Attachments<br/>which windows hold which Sessions"]
    HARN["Agent Harness<br/>lifecycle, turns, Pending interactions"]
    SNAP["Backend harness snapshots<br/>single writer, revisions"]
    FEED["Session and Provider summaries,<br/>individual Session feeds"]
  end
  AG["Provider runtime<br/>one per launch target"]

  U1 --> CMD
  U2 --> CMD
  CMD --> HARN
  CMD --> ATT
  ATT -- "last attachment expired:<br/>cancel and close" --> HARN
  HARN <-- "ACP over stdio" --> AG
  HARN --> SNAP --> FEED
  FEED --> S1 --> U1
  FEED --> S2 --> U2
```

Key points:

- **One writer.** `harnessSnapshot.ts` is the single writer of each Backend harness snapshot. Its changes carry revisions, and windows apply them in order.
- **The reducer is pure.** It folds ACP `session/update` payloads into Chat items once, in the Hub. Windows never see raw ACP events.
- **Pending interactions are answered once.** The callback that answers the agent stays in the Hub. Windows see an ID and send a response. The first valid one wins, and later ones are told it is already resolved.
- **The fs and terminal client methods are stubs.** The agent never reads files through the Harness.
- **HOA does not store transcripts.** Session History rows (Tracked sessions) live in the Hub's SQLite store. A transcript lives in the Hub's memory, and comes from the agent again after a Hub restart.

## Attachment: how long a session lives

A window becomes **Attached** to a Session when it creates or selects it. Seeing a session in the list does not attach the window, and switching to another chat does not detach it.

```mermaid
flowchart TD
  A["Window creates or selects a Session"] --> B["Attached"]
  B -- "switches to another chat" --> B
  B -- "socket closes" --> C{"Same window ID back<br/>within 5 seconds?"}
  C -- yes --> B
  C -- no --> D["Attachment ends"]
  B -- "Session deleted" --> G["Session closed for every window"]
  B -- "Snoozed in any window,<br/>or closed by the idle sweep" --> G
  D --> E{"Any other window attached to<br/>this Session or its subagent tree?"}
  E -- yes --> F["Session keeps running"]
  E -- no --> H["Cancel any turn and settle interactions.<br/>Close the Session and its subagents."]
```

- **Each window can hold several Sessions open.** Suppose desktop opens A and B, and VS Code opens B and C. Both windows share the Hub's one instance of B. If desktop stays disconnected for five seconds, A closes. B and C stay open through VS Code's attachments.
- **A parent and its subagents are one unit.** Attaching to any member attaches to the whole tree, and the tree closes together.
- **Quitting and reloading get the same five-second reconnect window.** A Pending interaction can wait indefinitely while a connected window remains attached to the Session. When the last attachment expires, the Hub cancels both progressing and blocked turns, settles Pending interactions as cancelled, and closes the Session.
- **The Hub revokes the orphan's MCP credentials and reclaims its active state.** The Composer draft stays in Hub memory. The Hub makes one time-bounded close attempt if the Provider advertises support. A Session can remain loaded in the agent until the Provider stops. An attached Session or retained work keeps the Provider up.

## Two windows, one session

| Situation                            | What happens                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| A turn streams                       | Both windows show it live                                                                                                                   |
| A permission or elicitation appears  | Both show it. The first valid answer settles it in both                                                                                     |
| Both edit the Composer draft         | The Hub publishes the last committed whole draft to both windows                                                                            |
| Both Send the same draft version     | The first starts the turn. The second gets the existing acceptance                                                                          |
| One window chooses Queue Edit        | The Hub moves the Queued message into the shared Composer draft. Both windows see the result                                                |
| One window rewinds to edit a message | The Hub restores the recalled content into the shared Composer draft. Both windows see the result                                           |
| One window Snoozes                   | The session is deactivated for both. Each window showing it clears its Selection, so no stale transcript stays up                           |
| One window deletes the session       | It disappears from both                                                                                                                     |
| One window starts a Handoff          | Send is locked on the source session in both, and on every session in the starting window. Only the starting window navigates to the target |
| A turn ends or needs attention       | One attached window notifies: the one that started the turn if it is connected, otherwise the most recently active                          |

Each window keeps its own Selection, Virtual draft, caret and scroll position.

## Reloading, reconnecting and restarting

| Event                                           | Result                                                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reload or dropped socket, back within 5 seconds | The window gets its attachments and Selection back. Running turns were not interrupted                                                            |
| Back later, same Hub still running              | The window rejoins the live Session if another attachment kept it open. Otherwise it reopens from provider history after any closing work settles |
| Back after the Hub exited                       | The window starts a new Hub and opens with no chat selected                                                                                       |
| Hub crash                                       | In-flight turns are interrupted. Windows start a new Hub and reopen their Selected session from the agent's history                               |

- **The shared Composer draft** comes back with the Session snapshot when a window reconnects or reopens the Session in the same Hub, including after Snooze, Provider restart, or last-attachment expiry. A Hub restart loses its in-memory drafts. A surviving window can still offer content it held for an unconfirmed request.
- **A fresh chat snapshot can confirm a Send.** After a socket drop, the surviving window looks for its command ID or shared draft idempotency key on a user message in the same Hub's Session snapshot. A match confirms acceptance. If the outcome stays unknown, the window offers the pending content and attachments with a "may already have been sent" notice. The user decides whether to retry.

## Reopening a session

The Harness decides between `session/load` and `session/resume` from its own state ([desktop ADR 0004](../../../apps/desktop/docs/adr/0004-activate-load-vs-resume-heuristic.md), amended for Agent capabilities).

```mermaid
flowchart TD
  A["A window selects a<br/>Session History entry"] --> LV{"Already live<br/>in the Hub?"}
  LV -- yes --> SUB["Attach and subscribe<br/>no agent request"]
  LV -- no --> C{"Agent advertises<br/>session resume?<br/>(and not Cursor)"}
  C -- no --> L["session/load<br/>agent replays history as session/update"]
  C -- yes --> T{"The Hub's snapshot has<br/>a non-empty transcript?"}
  T -- yes --> R["session/resume<br/>no replay"]
  T -- no --> L
  L & R --> LIVE["Session live for every window"]
```

Opening a session that is already live in another window costs no agent request: the second window receives a snapshot from the Hub.

## Related

- [Inside the Hub](./inside-the-hub.md): the process, the sync protocol, the store and MCP.
- [The Agent Harness and session state](./harness-and-session-state.md): how the Harness works inside the Hub.
- Epic #647: Hub-owned sessions with switchable ACP or direct Claude and Codex runtimes.
- Issues #727 and #728: direct Codex and Claude runtimes.
