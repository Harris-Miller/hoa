# The Agent Harness and session state

For the system picture see [Sessions and Provider runtimes](./sessions-and-provider-runtimes.md); for the Hub process and sync protocol see [Inside the Hub](./inside-the-hub.md).

This document covers the Agent Harness, which runs **inside the Hub**, and the smaller part that stays in each window:

- how it launches and supervises a Provider runtime per launch target;
- how ACP traffic becomes session state;
- how sessions are created, reopened, prompted, and torn down;
- what each window holds and does itself.

The Hub applies Composer transitions through `harnessSnapshot.ts`. Image preparation runs before Send acceptance and the writer rechecks the submitted version before consuming it. Inline attachments are held in Hub memory and fetched by ID. Each window requests preview bytes one image at a time. Path-backed Composer references use absolute paths on the wire and file URLs in transcript content. Embedded path images are read for dispatch and represented by file references in the feed and Developer RPC log.

The Hub supplies Node services to the Provider lifecycle and Keep-awake controller. Provider runtime changes use the Hub’s resolved HOA home. Enable and Disable persist the preference before acting on the Provider.

## Summary

- There is one Harness per Hub, so one per HOA home. It runs on its own `AtomRegistry` with Node versions of the Host services it needs.
- There is **one Backend harness per launch target** (`claude-agent-acp`, `codex-acp`, `antigravity-acp`, `cursor-acp`, plus `mock-acp` in tests). Each is a fiber that spawns the adapter, connects over stdio, bootstraps, and then holds the connection open.
- All state for a launch target lives in one **Backend harness snapshot** atom. That covers bootstrap phase, Session History rows, live Sessions and their transcripts, Composer drafts by Session, and Subagent mirrors. It has a single writer, and every change is a pure transition with a revision.
- ACP traffic flows one way into that snapshot, through the **Harness event fold**. Commands from windows flow the other way, through lifecycle verbs and the Prompt turn, into `sessionRpc`, which owns the live connection.
- Each window holds a copy of the parts it subscribes to, plus its own Selection, Virtual draft, and editor state. Its components read the Hub's state through the same selector atoms.
- Session History rows persist in the Hub store. Transcripts are not persisted; they live in the Hub's memory and are rebuilt by `session/load` replay.

## Where the code lives

The portable Harness lives in `libs/orchestration/src/harness/` (`@lib/orchestration/harness/<module>`): state model, snapshot writer, event fold, connection, Provider lifecycle and Prompt turn. Window-owned effects reach it through hooks (`HarnessEventFoldHooks`, `PromptTurnHooks`, `SessionLifecycleHooks`, `McpSessions`), which the Hub implements in `apps/hub/src/harness.ts`.

## Layers

```mermaid
flowchart TB
  subgraph Win["Window: @lib/ui (same code in both Hosts)"]
    direction TB
    HOST["Host services<br/>Tauri, or VS Code over IPC"]
    REACT["React components"]
    FNS["AtomFns (React edge)<br/>root span + analytics per action"]
    LOCAL["Window state<br/>Selection, Virtual draft, editor state"]
    CLIENT["Sync client<br/>summaries and Session state"]
  end

  subgraph Hub["Hub: @apps/hub"]
    direction TB
    SYNC["Session sync<br/>commands, feeds, attachments"]
    VERBS["Verbs<br/>sessionLifecycle, promptTurn,<br/>sessionTeardown, sessionReactivation, handoff"]
    STATE["Atoms<br/>backendHarnessSnapshotAtom(launchTarget),<br/>desired state, caches"]
    HARN["Backend harness<br/>backendLifecycle + backendHarness"]
    RPC["sessionRpc<br/>Backend connection per launch target"]
    FOLD["Harness event fold<br/>chunk buffer + pure reducer"]
    STORE["Hub store"]
  end

  ACP["@lib/effect-acp<br/>connectAcpAgent (ACP over stdio)"]
  AGENT["Provider runtime process"]

  HOST --> REACT
  REACT --> FNS
  FNS --> LOCAL
  FNS -- "commands" --> SYNC
  REACT -- reads --> CLIENT
  REACT -- reads --> LOCAL
  SYNC -- "snapshots and changes" --> CLIENT
  SYNC --> VERBS
  VERBS --> RPC
  VERBS -- "transitions" --> STATE
  STATE -- "revisioned changes" --> SYNC
  HARN --> ACP --> AGENT
  HARN -- "registers" --> RPC
  RPC --> ACP
  ACP -- "session/update, permission,<br/>elicitation" --> FOLD --> STATE
  STATE <-- "Session History rows" --> STORE
```

- **Host runtime slot.** In a window, `createHostRuntime(hostLayer)` builds an `Atom.runtime` and a `ManagedRuntime` from the Host's Layer, and `bindHostRuntime` installs them once ([UI ADR 0001](../../libs/ui/docs/adr/0001-host-runtime-bind-slot.md), [desktop ADR 0009](../../apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md)). The Hub gives the Harness its own Layer.
- **AtomFns vs verbs.** AtomFns are only the React edge: each sends a command, inside the action's root span ([desktop ADR 0008](../../apps/desktop/docs/adr/0008-action-rooted-traces.md)) and with its Analytics event. Verbs run in the Hub. They are plain `(registry, input) => Effect` functions, so commands, the idle sweep, Import and tool handlers can compose them.
- **Verbs never read a window's state.** Selection, the Virtual draft and the window's workspace arrive as command inputs. Verbs update a materialized Session's Composer draft in the Harness.

## What stays in the window

| In the window                                                       | Why                                                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Selection                                                           | Each window shows its own chat. It is reported to the Hub, which uses it but does not decide it |
| Composer caret, selection, and undo history                         | Each window operates its own editor for the shared text and attachments                         |
| The Virtual draft and when to Bind                                  | The window owns the new-chat draft. The Bound session itself lives in the Hub                   |
| Workspace or Project scope of the session list                      | Each window filters the Session and Provider summary feed                                       |
| File listing for mentions, opening files, clipboard, image previews | Host capabilities of that window                                                                |
| Showing notifications and playing sounds                            | The Hub picks the window; the window applies the notification settings and its focus            |
| Theme and layout                                                    | Rendering only                                                                                  |

## Provider runtime lifecycle

### Who starts and stops a process

```mermaid
flowchart TD
  MOUNT["Hub ready, for each<br/>enabled launch target"] --> DS{"backendDesiredStateAtom<br/>== stopped?"}
  DS -- yes --> NOOP["Do nothing"]
  DS -- no --> START["BackendLifecycle.start<br/>fork runBackendHarness unless<br/>one is already running"]
  START --> RUN["runBackendHarness fiber<br/>(owns the process)"]

  STOP["Stop / Disable"] --> SETS["desired state = stopped"] --> LSTOP["BackendLifecycle.stop<br/>interrupt fiber, await process exit"]
  REMOVE["Remove runtime"] --> LSTOP
  RESTART["Restart / Install / Recheck /<br/>Rescan (models changed)"] --> LSTOP
  LSTOP --> RECON["reconcileConnectionLost<br/>+ clear RPC wire log<br/>+ tell windows their<br/>Bound session is gone"]
  RESTART -. "then" .-> START
```

`BackendLifecycle` is the single owner of process lifetime: at most one harness fiber per launch target. Atoms never own processes. A stopped target only starts again through an explicit `start`. Every window shares these processes, so a Stop, Restart or Disable from one window affects them all.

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
- **Rescan models** probes in a separate, short-lived process that is never registered, so a failed probe or an unchanged model list leaves the live process and its sessions untouched. When the list changed, the live Provider is restarted: in-flight Prompt turns are cancelled, Spawned subagent sessions end, and the active sessions are reactivated for every attached window (see [Closing and removing sessions](#closing-and-removing-sessions)).
- **Process lifetime.** Provider processes are children of the Hub and stop when their Backend harness scope closes or the Hub exits. On Windows they start without a console window.
- **Installs and checks.** Provider install, update check, remove and Rescan jobs run in the Hub. The summary feed publishes the Hub’s CLI detection, runtime catalog state, update checks and runtime jobs to all windows.

### The Backend connection

`sessionRpc.ts` holds the live connection per launch target. Its agent handles are private to the module, and every session RPC goes through it: `createSession`, `loadSession`, `resumeSession`, `sendPrompt`, `steerSession`, `cancelSession`, `forkSession`, `rewindSession`, `archiveSession`, `renameSession`, `deleteSession`, `closeSession`, `setConfigOption`, and others. Alongside the connection it holds:

- prompt spans;
- Subagent parent links;
- capability flags (HTTP MCP, additional directories, system prompt, rewind).

When the registration's scope closes, it reports **Connection lost**. That happens on a Stop, a failed attempt before its retry, or retries running out.

An unexpected Provider exit after `ready` closes the attempt's scope and counts toward the retry limit. A connection that stays ready for at least 30 seconds resets the prior failure count when it exits. The Hub clears the affected Bound sessions so their windows can Bind again.

## State model

```mermaid
flowchart LR
  subgraph PerTarget["backendHarnessSnapshotAtom(launchTarget)"]
    PH["phase, failure,<br/>initializeResult, agentCapabilities"]
    HIST["sessionHistory[]<br/>(Session History rows)"]
    SESS["sessions{sessionId: SessionSnapshot}"]
    DRAFT["Composer drafts by Session ID"]
    SUB["subagents{childId}<br/>(Subagent mirrors)"]
  end
  subgraph Session["SessionSnapshot"]
    ST["status: inactive / activating / active"]
    TR["transcript (Chat items)"]
    CFG["configuration, availableCommands, usage"]
    PEND["pendingClientRequest: prompt / config / rewind<br/>promptCancelRequested"]
    PI["pendingPermission + waitingPermissions[]<br/>pendingElicitation + waitingElicitations[]<br/>each with an ID"]
    QM["Queued message"]
    DIR["cwd, additionalDirectories, systemPrompt"]
  end
  SESS --> Session

  subgraph HubWide["Hub-wide atoms"]
    DES["backendDesiredStateAtom(launchTarget)"]
    CACHE["Config option index,<br/>Command catalog (per launch target)"]
    PROJ["Projects, Workstreams, Pins<br/>(from the Hub store)"]
    WIN["Connected windows:<br/>attachments, Selection"]
  end
  subgraph Window["Per window (not in the Hub)"]
    SEL["selectedAtom: Session | Virtual"]
    VIRT["Virtual session<br/>(draft before the first Send)"]
    COPY["Copy of the summaries and<br/>subscribed Sessions"]
  end
```

Rules:

- **One writer.** `harnessSnapshot.ts` is the only writer of a launch target's snapshot. Transitions (`harnessStateTransitions.ts`, `sessionSnapshot.ts`) are pure and applied to the latest value, never to a value read before a wait. The writer also emits each change to session sync, with the next revision.
- **Pending interactions are settled in one place.** A Pending permission or elicitation carries the `resolve` callback that answers the agent, wrapped to answer at most once. The callback stays in the Hub; windows get an ID. When a transition drops one unanswered, the writer cancels it on the agent.
- **A window never edits its copy.** Only the sync client writes it, from what the Hub sends. After a gap or a reconnect it is replaced by a fresh snapshot.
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
  FOLD -. "consequences (fire-and-forget)" .-> CONS["Attention events, Subagent parent links,<br/>pin reconcile,<br/>Config option index publish"]
  SNAP --> SY["Session sync"] --> UI["Windows"]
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
  - Bound sessions are dropped, and their windows Bind again once the Provider is usable.

  Connection lost itself reopens nothing. Some restarts do afterwards; see Reactivation under [Closing and removing sessions](#closing-and-removing-sessions).

## Session lifecycle

### Creating a session (Virtual session)

A new chat starts as a **Virtual session**: a local draft with a launch target and Config, but no agent session yet. `virtualSession.atoms.ts` owns its whole path ([desktop ADR 0011](../../apps/desktop/docs/adr/0011-virtual-session-deferred-create.md), [0012](../../apps/desktop/docs/adr/0012-virtual-session-eager-bind.md), [UI ADR 0007](../../libs/ui/docs/adr/0007-virtual-bind-optimistic-lifecycle-lock.md)).

```mermaid
flowchart LR
  subgraph Window
    V["Virtual session<br/>(draft, launch target, Config)"]
    SP["Send pending"]
  end
  subgraph Hub
    BIND["Bind<br/>session/new eagerly, kept unlisted,<br/>attached to this window"]
    MAT["First Send, one command:<br/>Materialize (apply Config, track the session),<br/>then run the first Prompt turn"]
    TEAR["Tear down the Bound session<br/>in the background"]
  end
  V -- "Provider usable" --> BIND
  V -- "user Sends" --> SP --> MAT
  BIND --> MAT
  MAT -- "session id" --> SELECT["Window selects the Session"]
  V -- "launch target, cwd, Additional directories<br/>or system prompt change" --> TEAR
  TEAR --> BIND
```

- **The window decides, the Hub does.** The window keeps the draft and decides when to Bind. The Hub creates, holds and tears down the Bound session.
- **The first Send is one command.** The Hub owns its work after admission. An accepted Send puts the command ID on the user message in the materialized Session. If the acknowledgement is lost and the window cannot identify that Session, the outcome stays unknown.
- **A Bound session follows the attachment rule.** It closes when its last attachment expires, including during an admitted first Send.
- **The Workspace file is metadata.** A Workspace-file-only change reuses the Bind and updates the Hub's Bound Session. First Send also supplies the latest value when it materializes the Session.

At most one live Bound session exists per draft, and the draft survives every failure before Materialize.

A Config change does not rebind. It only edits the draft, and Materialize applies the differences to the Bound session. The one exception is picking a model whose options are not in the Config option index yet: that is set on the Bound session at once, to learn them.

### Reopening a session (Activate)

```mermaid
flowchart TD
  ACT["A window selects a Session<br/>(attaches it)"] --> U{"Provider usable?"}
  U -- no --> SKIP["Skipped / blocked"]
  U -- yes --> CAN{"Already active, or can<br/>the agent resume or load it?"}
  CAN -- no --> REFUSE["AgentCapabilityMissing"]
  CAN -- yes --> ARC["Unarchive if archived<br/>(agent call best-effort)"]
  ARC --> LIVE{"Session already<br/>active or activating?"}
  LIVE -- yes --> DONE["Subscribe;<br/>no agent request"]
  LIVE -- no --> RES{"Agent advertises resume<br/>and the Hub snapshot has<br/>a non-empty transcript?"}
  RES -- yes --> R["session/resume (no replay)"]
  RES -- no --> L["session/load<br/>history replays as session/update"]
  R & L --> ACTIVE["status: active<br/>(result ignored if the connection<br/>changed meanwhile)"]
```

- **Directories.** A moved session's **Reopen cwd** (saved on its Hub store row) comes first and is never swapped for another folder; providers not verified to honor it are not asked. Otherwise the cwd comes from the History row, else from the snapshot ([desktop ADR 0005](../../apps/desktop/docs/adr/0005-user-selected-session-cwd.md)). If that folder is gone, the owning Project's folder is sent for that one call, and the stored cwd does not change. Additional directories are re-sent as stored, except for a session made from a Workspace file: the file's current folders replace the stored list, unless the user edited that list or the file cannot be read. The original system prompt is re-sent as stored.
- **Project relocation.** After the Hub commits the Project and its Reopen cwds, the Harness closes and loads, with the saved cwd, the supported active sessions that are running elsewhere. One whose destination folder is missing is left running. Every attached window follows, because they share the session. The summary feed includes the live folder and busy state so a window can preview interruptions for sessions it has never attached to.
- **Load or resume** follows [desktop ADR 0004](../../apps/desktop/docs/adr/0004-activate-load-vs-resume-heuristic.md) and [0026](../../apps/desktop/docs/adr/0026-refuse-unsupported-session-reopening.md).

### Prompt turn

`promptTurn.ts` runs one prompt from Send to its stop reason, in the Hub.

```mermaid
flowchart TD
  SEND["Send command<br/>(with its ID and any draft key)"] --> RULE{"Composer action rule,<br/>checked again in the Hub"}
  RULE -- "already accepted" --> DUP["Return existing acceptance"]
  RULE -- "state moved on" --> REF["Refuse the Send"]
  RULE -- "Send" --> START["One write: accept the draft version,<br/>set the pending prompt and append the user message"]
  START --> ACK["Acknowledge prompt acceptance"]
  START --> PR["session/prompt"]
  PR --> END["One write: clear pending request,<br/>stamp endedAt, append any Request error"]
  END --> ATT{"Stop reason not cancelled?"}
  ATT -- yes --> AE["One turn-end Attention event,<br/>to one attached window"]
  RULE -- "Steer (turn in flight,<br/>agent supports steering)" --> STEER["Steer into the in-flight turn"]
  STEER -- "promptRequired" --> WAITQ["Wait for the turn to end, then Send"]
  RULE -- "Queue" --> Q["Queued message<br/>(one, sent when the turn ends)"]
  CANCEL["Prompt turn cancel"] --> UNQ["Unqueue into the shared Composer draft"] --> SC["session/cancel<br/>a later failure counts as cancelled"]
```

The Composer uses the same rule to show its button. Queue moves the submitted draft into the Session's Queued message, appending to any content already queued. Queue Edit and Cancel that unqueues a message restore it ahead of the current shared Composer draft. A Queued message can start after the current turn ends when a connected window is attached. If the last attachment expires first, the Hub discards the Queued message. The window that first queued the message records `prompt_sent` when the Hub publishes its acceptance receipt, using the attachment count at admission. Successful Steering records the event when the Provider accepts the message or the fallback starts a Prompt turn.

**Edit from here** (`editFromHere.ts`) uses the Harness request gate at confirmation and again before dispatch. It holds the `rewind` Pending client request through image preflight, Rewind, and draft restoration. Send, Steering, Config changes and draft edits are blocked while it is held. Images still being attached wait. The Hub restores the recalled content to the shared Composer draft and publishes the updated Session state. Prompt turn cancel is unavailable during Rewind.

When a Send is refused after the shared draft changes, the originating window keeps the attempted content for explicit recovery. For an unknown Send, an occupied draft requires confirmation when the Hub instance or draft version differs from the attempt. A failed edit or refused Send always requires confirmation before replacing an occupied draft. The restore is conditional on the Hub instance and the exact draft version the window displayed.

The steering and queueing rules are in [desktop ADR 0018](../../apps/desktop/docs/adr/0018-steer-in-flight-turn-never-queue.md) and [0020](../../apps/desktop/docs/adr/0020-queue-one-message-while-steering-supported.md).

#### Images sent to a Provider

- The Hub prepares any path-backed images from the current file when it dispatches the prompt, including when a Queued message starts or Steering falls back to Send. It uses the Provider's existing ACP capability rules for embedded images and resource links.
- When the Provider receives embedded images, the prompt can contain up to 10 images, 5 MiB decoded per image, and 15 MiB decoded total. The Hub validates the actual bytes from both inline and path-backed attachments. A file reference over `/clients` consumes no inline image budget on that connection.
- The Hub prepares and validates image data outside the state transition, then checks that the submitted draft or Queued message is still current before consuming it. If an image needed for dispatch is unreadable or the embedded data exceeds a limit, Send reports the error and leaves the draft available. A Queued prompt that fails this preflight returns its content to the shared draft with an error.

### Handoff

- A Handoff locks Send on its source Session in every window, and on all Sessions in the window that started it, until the target's first prompt is sent.
- Each window can run one Handoff or Retry at a time, including destination preparation. The target inherits the source Project and cwd by default. A request can choose a destination Project and cwd. A target that was tracked before a failed first Send retains its lineage. The Hub keeps the saved Handoff available for Retry if that Send fails or is cancelled, even after dispatch has released the Send lock.
- A Handoff that prompts the source requires a bound Hub MCP credential and accepts a document only during its source Prompt turn. The source Prompt turn times out after five minutes without a Pending interaction. While an interaction waits for a reply, the timeout pauses. First Send and Handoff apply Recommended values for options the caller did not choose. If a usable Provider rejects a Recommended value on First Send, the Hub logs the failure and continues. A Handoff target retains its chosen Config options across retries, and each tracked attempt links to the source's accepted `submit_handoff` call when one was used.
- The starting window is attached to both the source and the target. It follows a foreground Handoff from the source or when it explicitly retries. A newer Selection during target preparation takes precedence. A background Handoff leaves Selection unchanged.

### Closing and removing sessions

| Verb                             | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deactivate (Snooze)              | Wait up to 30 seconds for a pending Rewind, then close on the agent and mark the session `inactive`. It applies to every attached window: each one showing the session clears its Selection. Selecting it again reopens it.                                                                                                                                                                                                                                 |
| Orphan cleanup                   | At last attachment expiry, cancel any turn, settle Pending interactions as cancelled, discard the Queued message, and close the Session and its subagents. Revoke MCP credentials, make one time-bounded close attempt when the Provider advertises support, and release active state. Keep the Composer draft. Reopening the same Session waits for the close attempt to settle or time out. Keep the Provider up while another attached Session needs it. |
| Idle session sweep               | Every 60 s, Deactivates any active session idle for 10 minutes that is not Selected in any connected window and has no live work or pending Rewind. Only for agents that advertise `session/close`. The whole sweep pauses while any Handoff is in progress.                                                                                                                                                                                                |
| Archive / Rename / Fork / Rewind | Agent RPC where the capability is advertised; snapshot and History row updated for every window.                                                                                                                                                                                                                                                                                                                                                            |
| Delete                           | Available once Rewind has settled. Removes the spawned children, snapshot row, Tracked record, Handoff source, pin and Workstream link, and clears the Selection of any window showing it. Then best-effort close and `session/delete`.                                                                                                                                                                                                                     |
| Reactivation                     | After a Provider restart (`sessionReactivation.ts`). Rescan models re-Activates every session that was active, except Spawned subagent sessions. Restart, Install and Recheck reopen the sessions Selected in any connected window, if they were active; the others stay `inactive` until selected. A failure shows an "Activation failed" banner with Retry.                                                                                               |

## Persistence

```mermaid
flowchart LR
  SNAP["sessionHistory in<br/>backendHarnessSnapshotAtom"] -- "changed rows" --> PERSIST["Tracked session persister<br/>create, or update with the last revision<br/>(rebase on conflict)"]
  PERSIST --> STORE["Hub store<br/>(same process)"]
  STORE -- "changes made by<br/>store requests" --> SYNC["Reconcile the<br/>launch target's rows"] --> SNAP
  CACHE["~/.hoa/providers/&lt;id&gt;/<br/>config-option-index.json,<br/>command-catalog.json"] -- "hydrate" --> ATOMS["Config option index,<br/>Command catalog atoms"]
```

- **What persists.** Session History rows (Tracked sessions), Projects, Workstreams and Pins live in the Hub store.
- **There is one persister.** Windows no longer write rows for the sessions they run, so they cannot conflict with each other. Writes and reconciles still run on a per-launch-target queue, because a store request can change a row too.
- **Archived Projects.** Once a Project archive commits, the Hub Deactivates its active Sessions through Snooze. Each window updates its Selection and discards its Virtual draft if it belongs to that Project.
- **In Hub memory:** transcripts, Composer drafts, Pending interactions, Prompt turns, Queued messages, attachments and live Session status.
- **Per-provider caches** live under HOA home, written only by the Hub ([desktop ADR 0016](../../apps/desktop/docs/adr/0016-cache-harness-history-and-config-option-index.md)).

## Hub tool calls and MCP credentials

When the agent advertises HTTP MCP, the Harness creates a per-session token for `session/new`, `session/load`, `session/resume` and `session/fork`, attaches it to the `sessionId` once known, and removes it when the session closes.

Tool calls are handled by `HUB_TOOL_HANDLERS` inside the `hub.toolCall` span, in the same process. A subagent started by a tool call belongs to the calling Session's tree, and shares its attachments.

## Telemetry

- **Spans.** Every user action has a root span, opened by the AtomFn in the window. Its trace context goes with the command, and the Hub's work continues that trace. Prompt turns open a prompt span, and client handler work (`session/update`, permission, elicitation) is correlated to it (`withTurnCorrelatedSpan`). Logs carry the launch target and session ids, with private values wrapped in `Redacted`.
- **Analytics.** Events are captured in the window that sent the command, when the Hub reports success ([root ADR 0004](../adr/0004-analytics-events-separate-from-otlp.md)). `prompt_sent` uses the Hub's first acceptance as its success milestone. An already accepted result confirms the existing turn. A command's result carries any data its event needs, such as counts. An event is lost if its window closes before the result arrives.
- **RPC wire log.** The RPC wire tap feeds the Developer panel's RPC log. The Hub redacts `mcpServers` headers and env and keeps only the path and metadata for path-backed images before sending the log to the panel. It is sent only while a panel is open, and is cleared on Stop.

## Lifetime

- **An attachment survives 5 seconds after a window disconnects.** When the last attachment expires, the Hub cancels any turn and closes the Session and its subagents.
- **An inactive session's transcript** stays in the Hub's memory until the Hub exits, so selecting it again can use `session/resume`.
- **A Composer draft can outlive its active Session.** It survives Snooze, Provider restart, and last-attachment expiry in the same Hub. Session deletion and Hub exit clear the draft.
- **The Harness lives as long as the Hub.** The Hub starts its 10-second idle timer when its last client disconnects.
- **What survives** is the Hub store, User settings, the per-provider caches and the agent's own on-disk session history. Reopening a session afterwards goes through `session/load`.
