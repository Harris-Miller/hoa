# The webview's Provider runtimes and session state

> [Hub-owned agent sessions](../adr/0009-hub-owned-agent-sessions.md)
>
> Records the target architecture. This page describes the implementation before [#726](https://github.com/Harris-Miller/hoa/issues/726).

Status: describes `libs/ui` and `libs/orchestration/src/harness` as of 2026-12-24. For the system-level picture see [Sessions and Provider runtimes today](./sessions-and-provider-runtimes.md); for the Hub see [Inside the Hub](./inside-the-hub.md).

This document covers what runs **inside one webview** (the desktop WebView or a VS Code webview):

- how it launches and supervises a Provider runtime per launch target;
- how ACP traffic becomes Effect Atom state;
- how sessions are created, reopened, prompted, and torn down.

## Summary

- The same `@lib/ui` code runs in both Hosts. Each Host only supplies a `HostServices` Layer, which provides child process spawning, file system, OS, clipboard and so on.
- There is **one Backend harness per launch target** (`claude-agent-acp`, `codex-acp`, `antigravity-acp`, `cursor-acp`, plus `mock-acp` in tests). Each is a fiber that spawns the adapter, connects over stdio, bootstraps, and then holds the connection open.
- All state for a launch target lives in one **Backend harness snapshot** atom. That covers bootstrap phase, Session History rows, live sessions with their transcripts, and Subagent mirrors. It has a single writer, and every change is a pure transition.
- ACP traffic flows one way into that snapshot, through the **Harness event fold**. User actions flow the other way, through lifecycle verbs and the Prompt turn, into `sessionRpc`, which owns the live connection.
- Session History rows persist in the Hub store. Transcripts are not persisted; they live in memory and are rebuilt by `session/load` replay.

## Where the code lives

The portable Harness is source in `libs/orchestration/src/harness/`, imported as `@lib/orchestration/harness` or `@lib/orchestration/harness/<module>`. It still **runs in the webview**, on the webview's atom registry and Host services; the Hub does not import it yet (#726, PR 3).

| Lives in `@lib/orchestration/harness`                                                         | Stays in `@lib/ui`                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| State model, reducer, transitions, snapshot writer, atom families, chunk buffer, RPC wire log | Selection and UI selectors (`backendState.atoms.ts`)                                                                                                 |
| ACP connection, session RPCs, Backend harness and Provider lifecycle                          | Restart Selection policy and the lifecycle AtomFns (`harness.atoms.ts`, `sessionReactivation.ts`)                                                    |
| Harness event fold, Prompt turn (Send, Steer, Cancel), Config changes                         | What the fold and the turn do to the window: Virtual Bind, Tracked sessions, Attention, analytics (`harnessEventFold.ts`, `promptTurn.ts` bind them) |
| Activate, Deactivate, Fork, Archive, Unarchive, Rewind and Rename (window effects via hooks)  | Those hooks' window side (`sessionLifecycle.ts`), Materialize, Composer drafts, Queued message, Spawned subagents                                    |
| `McpSessions`, the credential operations a connection needs                                   | The Hub client that implements it (`hubSessions.ts`)                                                                                                 |

The harness imports no `node:*`, SQLite or `@lib/ui` code.

## Layers

```mermaid
flowchart TB
  subgraph Host["Host (supplies HostServices)"]
    TAURI["Desktop: context-services-tauri<br/>ChildProcessSpawner via Tauri shell plugin"]
    VSC["VS Code: context-services-vscode-webview<br/>spawn requested over IPC, run by the extension host"]
  end

  subgraph UI["@lib/ui (same code in both Hosts)"]
    direction TB
    RT["Host runtime slot<br/>bindHostRuntime: atomRuntime + hostRuntime"]
    REACT["React components"]
    FNS["AtomFns (React edge)<br/>root span + analytics per action"]
    WINVERBS["Window verbs and hooks<br/>virtualSession, sessionTeardown, sessionReactivation,<br/>window side of sessionLifecycle + promptTurn"]
    SEL["Window Selection and selectors<br/>selectedAtom"]
    HUBC["Hub client<br/>store sync, tool handlers, MCP credentials"]
  end

  subgraph ORCH["@lib/orchestration/harness (runs in the webview)"]
    direction TB
    VERBS["Verbs<br/>sessionLifecycle, promptTurn,<br/>config changes"]
    STATE["Atoms<br/>backendHarnessSnapshotAtom(launchTarget),<br/>desired state and caches"]
    HARN["Backend harness<br/>backendLifecycle + backendHarness"]
    RPC["sessionRpc<br/>Backend connection per launch target"]
    FOLD["Harness event fold<br/>chunk buffer + pure reducer"]
  end

  ACP["@lib/effect-acp<br/>connectAcpAgent (ACP over stdio)"]
  AGENT["Provider runtime process"]

  TAURI & VSC --> RT
  REACT --> FNS --> WINVERBS --> VERBS
  FNS --> VERBS
  REACT -- reads --> STATE
  REACT -- reads --> SEL
  VERBS --> RPC
  VERBS -- "transitions" --> STATE
  HARN --> ACP --> AGENT
  HARN -- "registers" --> RPC
  RPC --> ACP
  ACP -- "session/update, permission,<br/>elicitation" --> FOLD --> STATE
  WINVERBS <--> HUBC
  HUBC -- "Session History rows" --> STATE
```

- **Host runtime slot.** `createHostRuntime(hostLayer)` builds an `Atom.runtime` and a `ManagedRuntime` from the Host's Layer. `bindHostRuntime` installs them once, before any `@lib/ui` atoms load ([UI ADR 0001](../../libs/ui/docs/adr/0001-host-runtime-bind-slot.md), [desktop ADR 0009](../../apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md)).
- **AtomFns vs verbs.** AtomFns are only the React edge: each wraps one verb in the action's root span ([desktop ADR 0008](../../apps/desktop/docs/adr/0008-action-rooted-traces.md)) and its Analytics event. Verbs are plain `(registry, input) => Effect` functions, so the idle sweep, Import, workspace folders and others can compose them without one run interrupting another.

## Provider runtime lifecycle

### Who starts and stops a process

```mermaid
flowchart TD
  MOUNT["backendHarnessAtom(launchTarget)<br/>mounted for an enabled launch target"] --> DS{"backendDesiredStateAtom<br/>== stopped?"}
  DS -- yes --> NOOP["Do nothing<br/>(a remount never spawns)"]
  DS -- no --> START["BackendLifecycle.start<br/>fork runBackendHarness unless<br/>one is already running"]
  START --> RUN["runBackendHarness fiber<br/>(owns the process)"]

  STOP["Stop / Disable"] --> SETS["desired state = stopped"] --> LSTOP["BackendLifecycle.stop<br/>interrupt fiber, await process exit"]
  REMOVE["Remove runtime"] --> LSTOP
  RESTART["Restart / Install / Recheck /<br/>Rescan (models changed)"] --> LSTOP
  LSTOP --> RECON["reconcileConnectionLost<br/>+ clear RPC wire log<br/>+ reset Virtual session"]
  RESTART -. "then" .-> START
```

`BackendLifecycle` is the single owner of process lifetime: at most one harness fiber per launch target. Atoms never own processes, so an unmount or remount can't start a duplicate. A stopped target only starts again through an explicit `start`.

### Bootstrap

```mermaid
flowchart TD
  A["runBackendHarness"] --> B["bootstrapOnce (root span)<br/>phase: connecting"]
  B --> CMD["makeAcpLaunchCommand<br/>runtime from ~/.hoa/providers/&lt;id&gt;/current.json,<br/>CLI on PATH, vendor CLI auth probe<br/>(Antigravity: version check instead)"]
  CMD -- "MissingLaunchPrerequisite /<br/>VendorNotAuthenticated" --> TERM["phase: error<br/>(terminal until Restart)"]
  CMD --> CONN["connectAcpAgent(command, client handlers)<br/>spawn + stdio + wire tap"]
  CONN --> REG["registerBackendConnection<br/>(lives for this attempt's scope)"]
  REG --> INIT["initialize (protocol 1)<br/>record Agent capabilities<br/>phase: initialized"]
  INIT --> IDX{"Config option index<br/>cached?"}
  IDX -- no --> PROBE["Config probe<br/>(one probe session)"]
  IDX -- yes --> WARM{"Antigravity?"}
  WARM -- no --> USABLE
  WARM -- yes --> SIGNIN["Verify sign-in: one session/list,<br/>or a probe session if listing is unsupported<br/>(result discarded)"]
  SIGNIN --> USABLE
  PROBE --> USABLE["phase: usable<br/>then ready"]
  USABLE --> HOLD["Hold the connection open<br/>until interrupted"]

  B -- "any other failure" --> FAIL["phase: error<br/>scope closes: Connection lost"]
  FAIL --> RETRY{"3 consecutive<br/>failures?"}
  RETRY -- no --> WAIT["wait 1 s"] --> B
  RETRY -- yes --> GIVEUP["Give up<br/>(slot freed for an explicit restart)"]
```

- **Phases** (`AcpBootstrapPhase`): `connecting`, `initialized`, `usable`, `ready`, `error`. Session RPCs work from `usable` onwards ([desktop ADR 0003](../../apps/desktop/docs/adr/0003-bootstrap-ready-includes-config-probe.md)).
- **Session History is listed only by Import, with one exception.** A warm Antigravity bootstrap makes one `session/list` call purely to check sign-in and discards the response; if the agent does not advertise listing, it opens a disposable auth-only probe session instead ([UI ADR 0014](../../libs/ui/docs/adr/0014-session-list-only-from-import.md)).
- **Rescan models** probes in a separate, short-lived process that is never registered, so a failed probe or an unchanged model list leaves the live process and its sessions untouched. When the list changed, the live Provider is restarted: in-flight Prompt turns are cancelled, Spawned subagent sessions end, and the active sessions are reactivated (see [Closing and removing sessions](#closing-and-removing-sessions)).
- **Process tracking.** Spawned pids are tracked by the Host, so they die with the app or the webview: in Rust for desktop, and in the extension host for VS Code ([VS Code ADR 0003](../../apps/vscode/docs/adr/0003-webview-lifetime-process-tracker.md)).

### The Backend connection

`sessionRpc.ts` holds the live connection per launch target. Its agent handles are private to the module, and every session RPC goes through it: `createSession`, `loadSession`, `resumeSession`, `sendPrompt`, `steerSession`, `cancelSession`, `forkSession`, `rewindSession`, `archiveSession`, `renameSession`, `deleteSession`, `closeSession`, `setConfigOption`, and others. Alongside the connection it holds:

- prompt spans;
- Subagent parent links;
- capability flags (HTTP MCP, additional directories, system prompt, rewind).

When the registration's scope closes, it reports **Connection lost**. That happens on a Stop, a failed attempt before its retry, or retries running out.

An unexpected Provider exit after `ready` closes the attempt's scope and counts toward the retry limit. A connection that stays ready for at least 30 seconds resets the prior failure count when it exits.

## State model

```mermaid
flowchart LR
  subgraph PerTarget["backendHarnessSnapshotAtom(launchTarget)"]
    PH["phase, failure,<br/>initializeResult, agentCapabilities"]
    HIST["sessionHistory[]<br/>(Session History rows)"]
    SESS["sessions{sessionId: SessionSnapshot}"]
    SUB["subagents{childId}<br/>(Subagent mirrors)"]
  end
  subgraph Session["SessionSnapshot"]
    ST["status: inactive / activating / active"]
    TR["transcript (Chat items)"]
    CFG["configuration, availableCommands, usage"]
    PEND["pendingClientRequest: prompt / config / rewind<br/>promptCancelRequested"]
    PI["pendingPermission + waitingPermissions[]<br/>pendingElicitation + waitingElicitations[]"]
    DIR["cwd, additionalDirectories, systemPrompt"]
  end
  SESS --> Session

  subgraph Global["App-wide atoms"]
    SEL["selectedAtom: Session | Virtual"]
    VIRT["Virtual session<br/>(draft before session/new)"]
    DES["backendDesiredStateAtom(launchTarget)"]
    CACHE["Config option index,<br/>Command catalog (per launch target)"]
    PROJ["Projects, Workstreams, Pins<br/>(from the Hub store)"]
  end
```

Rules:

- **One writer.** `harnessSnapshot.ts` is the only writer of a launch target's snapshot. Transitions (`harnessStateTransitions.ts`, `sessionSnapshot.ts`) are pure and applied to the latest value, never to a value read before a wait.
- **Pending interactions are settled in one place.** A Pending permission or elicitation carries the `resolve` callback that answers the agent, wrapped to answer at most once. When a transition drops one unanswered, the writer cancels it on the agent.
- **Subagent mirrors.** A Spawned subagent session is a root session on its own launch target, mirrored into its parent's `subagents` ([UI ADR 0011](../../libs/ui/docs/adr/0011-spawned-subagents-are-root-sessions-mirrored-into-the-parent.md), [0015](../../libs/ui/docs/adr/0015-nested-spawned-subagent-mirrors-live-on-the-selected-sessions-target.md)).

## Inbound: from ACP to atoms

```mermaid
flowchart LR
  AG["Agent"] --> CH["Client handlers<br/>(turn-correlated spans)"]
  CH -- "session/update" --> FOLD["Harness event fold"]
  CH -- "request_permission /<br/>elicitation/create" --> FOLD
  CH -- "fs / terminal" --> STUB["Stubs (not supported)"]
  FOLD --> CHUNK{"agent_message_chunk or<br/>agent_thought_chunk?"}
  CHUNK -- yes --> BUF["Chunk buffer<br/>coalesce per run, 50 ms window"]
  CHUNK -- no --> DRAIN["Drain the buffer first"]
  BUF -- "flush" --> APPLY
  DRAIN --> APPLY["applyLiveSessionUpdates<br/>sessionUpdateReducer (pure), one write"]
  APPLY --> SNAP["backendHarnessSnapshotAtom"]
  FOLD -- "permission / elicitation" --> QUEUE["Pending interaction shown,<br/>later ones wait in order"] --> SNAP
  FOLD -. "consequences (fire-and-forget)" .-> CONS["Attention events, Subagent parent links,<br/>Virtual Bind on usable, pin reconcile,<br/>Config option index publish"]
  SNAP --> UI["React"]
```

- **The reducer** (`sessionUpdateReducer.ts`) folds these update kinds into Chat items and session fields:
  - `agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk`
  - `tool_call`, `tool_call_update`, `plan`
  - `session_info_update`, `usage_update`, `config_option_update`, `available_commands_update`
  - `cursor_update` (rewind points), `session_message`, `session_message_chunk`
  - and HOA's `_meta` extensions
- **Ordering is preserved.** Every non-chunk write drains the buffer first, so the transcript always matches the order of arrival ([UI ADR 0022](../../libs/ui/docs/adr/0022-coalesce-streamed-text-at-the-harness-event-fold.md)).
- **Connection lost** (`reconcileConnectionLost`):
  - every session goes `inactive`, keeping its transcript and history;
  - Pending interactions are cancelled;
  - connection-scoped fields reset;
  - the Virtual session is unbound.

  Connection lost itself reopens nothing. Some restarts do afterwards; see Reactivation under [Closing and removing sessions](#closing-and-removing-sessions).

## Outbound: session lifecycle

### Creating a session (Virtual session)

A new chat starts as a **Virtual session**: a local draft with a launch target and Config, but no agent session yet. `virtualSession.atoms.ts` owns its whole path ([desktop ADR 0011](../../apps/desktop/docs/adr/0011-virtual-session-deferred-create.md), [0012](../../apps/desktop/docs/adr/0012-virtual-session-eager-bind.md), [UI ADR 0007](../../libs/ui/docs/adr/0007-virtual-bind-optimistic-lifecycle-lock.md)).

```mermaid
flowchart LR
  V["Virtual session<br/>(draft, launch target, Config)"] -- "Provider usable" --> BIND["Bind<br/>session/new eagerly, kept unlisted"]
  BIND -- "user Sends" --> LOCK["Send pending +<br/>Lifecycle lock (edits inert)"]
  LOCK --> MAT["Materialize<br/>track the session (Session History row),<br/>select it, run the first Prompt turn"]
  BIND -- "launch target, cwd, Additional directories<br/>or system prompt change; Connection lost" --> TEAR["Tear down the Bound session<br/>in the background; Bind again"]
  TEAR --> BIND
```

At most one live Bound session exists per draft, and the draft survives every failure before Materialize.

A Config change does not rebind. It only edits the draft, and Materialize applies the differences to the Bound session. The one exception is picking a model whose options are not in the Config option index yet: that is set on the Bound session at once, to learn them.

### Reopening a session (Activate)

```mermaid
flowchart TD
  ACT["activateSession / reopenSession"] --> U{"Provider usable?"}
  U -- no --> SKIP["Skipped / blocked"]
  U -- yes --> CAN{"Already active, or can<br/>the agent resume or load it?"}
  CAN -- no --> REFUSE["AgentCapabilityMissing"]
  CAN -- yes --> ARC["Unarchive if archived<br/>(agent call best-effort)"]
  ARC --> SELECT["Select it<br/>(unless the caller keeps the Selection)"]
  SELECT --> LIVE{"Session already<br/>active or activating?"}
  LIVE -- yes --> DONE["Nothing more to do"]
  LIVE -- no --> RES{"Agent advertises resume<br/>and this snapshot has<br/>a non-empty transcript?"}
  RES -- yes --> R["session/resume (no replay)"]
  RES -- no --> L["session/load<br/>history replays as session/update"]
  R & L --> ACTIVE["status: active<br/>(result ignored if the connection<br/>changed meanwhile)"]
```

- **Directories.** A moved session's **Reopen cwd** (saved on its Hub store row) comes first and is never swapped for another folder; providers not verified to honor it are not asked. Otherwise the cwd comes from the History row, else from the snapshot ([desktop ADR 0005](../../apps/desktop/docs/adr/0005-user-selected-session-cwd.md)). If that folder is gone, the owning Project's folder is sent for that one call, and the stored cwd does not change. Additional directories are re-sent as stored, except for a session made from a Workspace file: the file's current folders replace the stored list, unless the user edited that list or the file cannot be read. The original system prompt is re-sent as stored.
- **Project relocation.** After the Hub commits the Project and its Reopen cwds, the initiating Harness syncs those records and closes and loads, with the saved cwd, its supported active sessions that are running elsewhere. One whose destination folder is missing is left running. Other Harnesses receive the metadata through the Hub and use it at their next activation.
- **Load or resume** follows [desktop ADR 0004](../../apps/desktop/docs/adr/0004-activate-load-vs-resume-heuristic.md) and [0026](../../apps/desktop/docs/adr/0026-refuse-unsupported-session-reopening.md).

### Prompt turn

`promptTurn.ts` runs one prompt from Send to its stop reason.

```mermaid
flowchart TD
  SEND["Send"] --> RULE{"Composer action rule"}
  RULE -- "Send" --> START["One write: set pendingClientRequest = prompt,<br/>append user message (startedAt)"]
  START --> PR["session/prompt"]
  PR --> END["One write: clear pending request,<br/>stamp endedAt, append any Request error"]
  END --> ATT{"Stop reason not cancelled?"}
  ATT -- yes --> AE["One turn-end Attention event"]
  RULE -- "Steer (turn in flight,<br/>agent supports steering)" --> STEER["Steer into the in-flight turn"]
  STEER -- "promptRequired" --> WAITQ["Wait for the turn to end, then Send"]
  RULE -- "Queue" --> Q["Queued message<br/>(one, sent when the turn ends)"]
  CANCEL["Prompt turn cancel"] --> UNQ["Un-queue the Queued message<br/>back into the draft"] --> SC["session/cancel<br/>a later failure counts as cancelled"]
```

**Edit from here** (`editFromHere.ts`) uses the Harness request gate at confirmation and again before dispatch. It holds the `rewind` Pending client request through image preflight, Rewind, and draft restoration. Send, Steering, Config changes and draft edits are blocked while it is held. Images still being attached wait. Prompt turn cancel is unavailable during Rewind.

The steering and queueing rules are in [desktop ADR 0018](../../apps/desktop/docs/adr/0018-steer-in-flight-turn-never-queue.md) and [0020](../../apps/desktop/docs/adr/0020-queue-one-message-while-steering-supported.md).

### Closing and removing sessions

| Verb                             | Effect                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deactivate                       | Wait up to 30 seconds for a pending Rewind. Close on the agent once it settles and keep the transcript locally (`inactive`). Re-selecting reopens it.                                                                                                                                                                                  |
| Idle session sweep               | Every 60 s, Deactivates any active session idle for 10 minutes that is not Selected and has no live work or pending Rewind. Only for agents that advertise `session/close`, and the whole sweep pauses while any Handoff is in progress.                                                                                               |
| Archive / Rename / Fork / Rewind | Agent RPC where the capability is advertised; local snapshot and History row updated.                                                                                                                                                                                                                                                  |
| Delete                           | Available once Rewind has settled. Untracks locally (`tearDownSessionLocally`: spawned children, snapshot row, Selection, Tracked record, Handoff source, pin, Workstream), then best-effort close and `session/delete`.                                                                                                               |
| Reactivation                     | After a Provider restart (`sessionReactivation.ts`). Rescan models re-Activates every session that was active, except Spawned subagent sessions. Restart, Install and Recheck reopen only the Selected session, if it was active; the others stay `inactive` until selected. A failure shows an "Activation failed" banner with Retry. |

## Persistence and the Hub

```mermaid
flowchart LR
  SNAP["sessionHistory in<br/>backendHarnessSnapshotAtom"] -- "changed rows" --> PERSIST["Tracked session persister<br/>create, or update with the last revision<br/>(rebase on conflict)"]
  PERSIST -- "store requests" --> HUB["Hub store"]
  HUB -- "storeChanged" --> SYNC["Sync: refetch the whole<br/>launch target's rows, reconcile"]
  SYNC --> SNAP
  HUB -. "(re)connect: resync everything" .-> SYNC
  CACHE["~/.hoa/providers/&lt;id&gt;/<br/>config-option-index.json,<br/>command-catalog.json"] -- "hydrate" --> ATOMS["Config option index,<br/>Command catalog atoms"]
```

- **What persists.** Session History rows (Tracked sessions), Projects, Workstreams and Pins live in the Hub store. Nothing is hydrated until the Hub is connected, and every reconnect resyncs everything (`harnessHydration.ts`).
- **Writes are serialized.** Writes and syncs run on a per-launch-target queue, so a notification never overtakes a local write's acknowledgement.
- **Changes from other windows.** Another window's changes to rows arrive through `storeChanged`: add, update, archive flag, remove. Syncing rows never touches agent state. A `projects` sync can: it Deactivates the active sessions of an archived Project, including one archived in another window (`archivedProjectCleanup.ts`).
- **Not persisted:** transcripts, Pending interactions, Prompt turns, and live session status. These exist only in this webview's memory.
- **Per-provider caches** live under HOA home ([desktop ADR 0016](../../apps/desktop/docs/adr/0016-cache-harness-history-and-config-option-index.md)).

## Hub tool calls and MCP credentials

When the agent advertises HTTP MCP, `hubSessions.ts` creates a per-session token for `session/new`, `session/load`, `session/resume` and `session/fork`. It registers the token with the Hub and waits for acceptance, binds it to the `sessionId` once known, and revokes it when the session closes.

Tool calls routed to this webview are handled by `HUB_TOOL_HANDLERS` (defined in `hubTools.ts`; the handlers are in `spawnSubagentHandler.ts` and `handoffSubmission.ts`) inside a `hub.handleToolCall` span parented to the Hub's span. The handlers act on this webview's own atoms and connections.

## Telemetry

- **Spans.** Every user action has a root span (AtomFns). Prompt turns open a prompt span, and client handler work (`session/update`, permission, elicitation) is correlated to it (`withTurnCorrelatedSpan`). Logs carry the launch target and session ids, with private values wrapped in `Redacted`.
- **Analytics.** Events go through `trackEvent` on the AtomFn. Events that need data computed inside the action are captured with `captureEvent` instead, for example `prompt_sent` in `promptTurn.ts`, `session_created` in Materialize, permission/elicitation responded in `chat.atoms.ts`, and `handoff_completed` in `handoff.atoms.ts`.
- **RPC wire log.** The RPC wire tap feeds the Developer panel's RPC log, with `mcpServers` headers and env redacted. It is cleared on Stop.

## Lifetime

- **Lifetime is tied to the webview.** All of this lives exactly as long as the webview's JS context. Disposing a VS Code webview, or quitting or reloading the desktop app, kills the Provider processes it spawned and drops all in-memory session state.
- **What survives** is the Hub store rows and the agent's own on-disk session history. Reopening a session afterwards goes through `session/load`.
