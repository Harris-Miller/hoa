# Inside the Hub

This document covers the Hub process and its interfaces (Hub protocol version 9). For the system picture see [Sessions and Provider runtimes](./sessions-and-provider-runtimes.md). For the Harness that runs inside the Hub see [The Agent Harness and session state](./harness-and-session-state.md).

## Summary

The Hub (`hoa-hub`) is a detached Node process, one per HOA home (HOA uses `~/.hoa`, HOA Dev `~/.hoa-dev`; [root ADR 0008](../adr/0008-side-by-side-dev-home-and-hub-import.md)). It has five jobs:

1. **Run the Agent Harness.** It launches the Provider runtimes and owns every live Session.
2. **Sync sessions to windows.** Windows subscribe to session state and send commands. The Hub cancels work and closes Sessions after their last attachment expires.
3. **Own the state database.** Projects, Tracked sessions, Pins, Workstreams and session links live in one SQLite database that only the Hub opens.
4. **Own User settings.** It is the only writer of `settings.json`, and broadcasts every change.
5. **Serve Harness tools to agents over MCP.** Agents call `submit_handoff` and the subagent tools on `/mcp`, and the Harness handles them in the same process.

The database and settings are on disk. Everything else, including transcripts, is in memory and is lost when the Hub exits.

Decisions behind it: [root ADR 0003](../adr/0003-shared-mcp-hub-detached-from-clients.md), [0005](../adr/0005-hub-owned-state-database.md), [0006](../adr/0006-hub-store-over-clients.md), [0009](../adr/0009-hub-owned-agent-sessions.md).

## Components

```mermaid
flowchart LR
  subgraph Clients["Windows (webviews)"]
    D["Desktop"]
    V["VS Code window(s)"]
  end

  subgraph Hub["hoa-hub process (127.0.0.1, fixed port)"]
    direction TB
    HEALTH["GET /health<br/>unauthenticated, CORS *"]
    SHUT["POST /shutdown<br/>secret; refused while ready"]
    SNAP["POST /snapshot<br/>secret; copy of this database"]
    CL["GET /clients (WebSocket)<br/>secret + protocol version + window ID"]
    SYNC["Session sync<br/>feeds, revisions, attachments"]
    HARN["Agent Harness<br/>own AtomRegistry"]
    SET["User settings<br/>single writer"]
    MCP["/mcp (MCP over Streamable HTTP)<br/>bearer token per session"]
    STORE["Hub store<br/>typed ops, change notifications"]
    DB[("SQLite<br/>~/.hoa[-dev]/hoa.sqlite")]
    BK[("Recovery backup<br/>~/.hoa/sql-backups/")]
    FILE[("settings.json")]
    OTEL["Observability<br/>dev-only OTLP"]
  end
  AG["Provider runtimes<br/>(children of the Hub)"]

  D & V -- "probe" --> HEALTH
  D & V <-- "commands, feeds,<br/>store, settings" --> CL
  CL <--> SYNC <--> HARN
  CL --> STORE --> DB
  CL --> SET --> FILE
  SET -- "live settings" --> HARN
  HARN -- "Tracked sessions" --> STORE
  DB -. "online backup" .-> BK
  HARN <-- "ACP over stdio" --> AG
  AG -- "tools/call" --> MCP --> HARN
  MCP & HARN -.-> OTEL
```

| File                                   | Responsibility                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `launcher.ts`                          | `hub-launcher.mjs`: starts `hub.mjs` detached, sends its output to `~/.hoa/logs/hub.log`, exits at once            |
| `main.ts`                              | `hub.mjs` entry: parses flags, runs the process, exits when idle                                                   |
| `hubProcess.ts`                        | Generates the secret, starts the Hub, writes and removes the discovery file                                        |
| `hub.ts`                               | HTTP server and routes, `/clients` message loop, store request handling, idle timer, database startup              |
| `harness.ts`                           | Runs the shared Agent Harness (`@lib/orchestration/harness/*`) on the Hub's Node services and releases orphans     |
| `sync/*`                               | Connected windows, attachments, summary and Session feeds, chunking, command dispatch                              |
| `settings/*`                           | Reads, patches and broadcasts User settings                                                                        |
| `protocol.ts`, `storeProtocol.ts`      | Wire schemas shared with clients: handshake, commands, feeds, tool schemas, store ops and change frames            |
| `tools.ts`, `toolCall.ts`              | The MCP toolkit and per-call telemetry                                                                             |
| `store/hubStore.ts`                    | The store operations over SQL                                                                                      |
| `database/*`                           | Open or create, migrate, refuse a newer schema, recovery and pre-migration backups, closed startup failure codes   |
| `worktreeConsolidation.ts`             | Temporary (#645): moves Projects made at a worktree or subfolder to the repo's primary checkout root on each start |
| `observability.ts`, `telemetryKeys.ts` | OTLP layer and the allowlisted telemetry keys                                                                      |

## Process lifecycle

A client never spawns the Hub directly. Both Hosts kill the children they track (Tauri on exit and reload, VS Code per webview), so a client spawns the launcher, which starts the Hub detached in its own session and exits. The Hub is then nobody's child and outlives whoever started it.

```mermaid
flowchart TD
  C["Client starts (after reading settings.json<br/>for the port)"] --> P{"GET /health on<br/>the configured port"}
  P -- "no answer" --> L["Spawn node hub-launcher.mjs hub.mjs<br/>--port --build-target --service-version"]
  L --> DET["Launcher starts hub.mjs detached,<br/>stdout/stderr to ~/.hoa/logs/hub.log,<br/>then exits"]
  DET --> BIND{"Hub binds 127.0.0.1:port"}
  BIND -- "EADDRINUSE<br/>(another Hub won the race)" --> X1["Exit"]
  BIND -- "bound" --> DISC["Write discovery file (mode 0600)<br/>port, pid, secret, protocolVersion,<br/>databaseIdentity"]
  DISC --> DBS["Open the database in the background<br/>/health: ready=false"]
  DBS -- "ok" --> READY["Start the Harness, /health: ready=true<br/>start worktree consolidation (background)"]
  DBS -- "failed" --> FAIL["/health: ready=false + closed code<br/>e.g. database-damaged, database-in-use"]
  FAIL -- "client: POST /shutdown<br/>(up to 3 times in a row)" --> X2["Exit; client launches a new Hub"]
  P -- "answers" --> V{"Protocol version<br/>matches?"}
  V -- "no" --> REFUSE["Client refuses and tells the user to close<br/>older windows; it retries by itself"]
  V -- "yes" --> CONN["Connect /clients"]
  READY --> CONN
  CONN --> IDLE{"Last client<br/>disconnected?"}
  IDLE -- "yes" --> GRACE["Idle timer (10 s)"]
  GRACE -- "a client connects" --> CONN
  GRACE -- "expires" --> X3["Stop the Provider runtimes, close sockets,<br/>remove discovery file if still ours, exit"]
```

Points worth knowing:

- **The bind is the single-instance lock.** The port is fixed for each kind of build, with no fallback, because agents' MCP URLs contain it. User settings can override it:

  | Hub     | Default port | Override     |
  | ------- | ------------ | ------------ |
  | HOA     | `47821`      | `hubPort`    |
  | HOA Dev | `47822`      | `devHubPort` |

  Each override is read from that build's own `settings.json`. If the two are set to the same port, the client that finds the other build's Hub there sees a different `databaseIdentity` and refuses it.

- **Two time limits.** Attachments survive a disconnect for 5 seconds. When the last one expires, the Hub starts cancelling work and closing the Session tree. The Hub starts its 10-second idle timer when its last client disconnects. An attachment can expire and trigger Session cleanup while other clients remain connected.
- **The startup idle timer waits for startup to settle.** If no client has connected yet, the 10 seconds begin when startup succeeds or fails. A slow migration or backup can finish before the Hub exits.
- **One profile and home.** The Hub resolves its profile from `--build-target` and its home from that profile and any `HOA_HOME` override. Settings, Provider runtime and cache paths use that same home.
- **Provider runtimes are the Hub's children.** They stop when the Hub exits. If the Hub crashes, an adapter is expected to exit when its stdin closes.
- **The database opens after the bind.** Only the Hub that holds the port ever runs migrations.
- **Version skew is never resolved by takeover.** A mismatched Hub exits after its own clients leave, and the reconnect loop then starts a matching one.
- **Protocol 9 requires a coordinated desktop and VS Code upgrade.** Version 8 clients own their own sessions and expect the Hub to route tool calls to them. The version check prevents mixed clients from sharing a Hub.
- **Cross-home import.** A Hub can add the other home's history to its own database (`importFromPeer`, `legacyBranchImportStatus`, `retryLegacyBranchImports`). It reads a snapshot, from the other Hub's `POST /snapshot` or a read-only copy of the closed file, and merges in one transaction, only adding. A development Hub also imports the retired per-branch databases in `~/.hoa` in the background.

## The `/clients` connection

Every window holds one WebSocket to the Hub. It carries commands, session sync, the store and settings (ADR 0006: one transport).

### Handshake

```mermaid
flowchart TD
  U["GET /clients?secret&protocolVersion&clientKind&appSessionId&windowId"] --> S{"secret matches?"}
  S -- no --> E401["401"]
  S -- yes --> PV{"protocolVersion == 9?"}
  PV -- no --> E426["426"]
  PV -- yes --> R{"database ready?"}
  R -- no --> E503["503"]
  R -- yes --> K{"clientKind in desktop / vscode / test,<br/>appSessionId and windowId well-formed?"}
  K -- no --> E400["400"]
  K -- yes --> W{"windowId known, and<br/>gone for under 5 seconds?"}
  W -- yes --> BACK["Restore its attachments<br/>and Selection"]
  W -- no --> NEW["No attachments.<br/>A known window still gets<br/>its last Selection"]
  BACK & NEW --> OK["Upgrade, disarm idle timer,<br/>send summaries and settings, read frames"]
```

- **The secret is in the query string** because browser WebSockets cannot set headers. HTTP request logging and request spans are disabled for this reason.
- **Session feeds are subscription-based.** Desktop and VS Code identify their window at handshake and subscribe to the summary and the Sessions they display.
- **`windowId` survives a reload; `appSessionId` does not.** `appSessionId` identifies one page load, for telemetry. `windowId` identifies the window, for attachments.

### Messages

| Direction    | Message                                              | Purpose                                                                    |
| ------------ | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| Client → Hub | `command {commandId, op, input, trace?}`             | A Session or Provider command                                              |
| Client → Hub | `subscribe` / `unsubscribe {feed}`                   | Start or stop the summary feed or a Session feed                           |
| Client → Hub | `selection {selected}`                               | Report what the window is showing. Selecting a Session attaches the window |
| Client → Hub | `feedAck {seq}`                                      | Acknowledge one feed chunk, freeing its share of the in-flight budget      |
| Client → Hub | `store {requestId, op, input}`                       | A Hub store request                                                        |
| Hub → Client | `commandResult {commandId, ...}`                     | Typed command outcome, including prompt acceptance before the turn ends    |
| Hub → Client | `feedChunk {feed, seq, revision, payload, index, …}` | One piece of a feed snapshot or of the ordered changes that follow it      |
| Hub → Client | `windowRestored {selected}`                          | On connect, the Selection of a window the Hub remembers                    |
| Hub → Client | `attention {event}`                                  | An Attention event, sent to one window                                     |
| Client → Hub | `patchSettings {requestId, patch}`                   | Edit individual preferences in the current window                          |
| Hub → Client | `patchSettingsResult {requestId, status}`            | Typed patch outcome                                                        |
| Hub → Client | `settingsChanged {revision, settings}`               | Initial User settings snapshot and each committed revision                 |
| Hub → Client | `settingsChunk {revision, index, count, data}`       | One part of an oversized User settings snapshot                            |
| Hub → Client | `storeResponse {requestId, ok, value \| error}`      | One typed answer per store request                                         |
| Hub → Client | `storeChanged {change}`                              | Broadcast to every client after a commit                                   |

Each WebSocket message is capped at 16 MiB. Large logical payloads use a series of Schema-validated JSON messages on the same socket. Inline images use the existing base64 representation, and path-backed images travel as absolute file references. Short messages such as Cancel and permission responses can pass between chunks. Feeds use `feedChunk` for every snapshot and change set, and a window applies a revision only once all its chunks have arrived. A frame that does not decode but carries a `commandId` or store `requestId` still gets a typed error.

The Hub assembles large commands in bounded memory and admits them only once the full request arrives. A disconnect discards partial requests without changing Session state. The surviving window keeps the attempted content for an explicit retry when the request did not reach admission. If Send admission is uncertain, the window checks the fresh Session snapshot for acceptance. A subscriber that loses part of a large update requests a fresh snapshot.

Each window can have one incomplete Composer upload at a time, including a draft edit, Send or Queue. If the window starts another upload before the first finishes, the Hub refuses it and the window keeps the attempted content. Other commands can still reach the Hub during an upload.

## Session sync

### Feeds

- **The Session and Provider summary feed** goes to every client. It holds Session status and History rows, Provider state and configuration, and attention indicators. Each window filters it to its own Projects or workspace.
- **A Session feed** goes only to windows subscribed to that Session. It holds the transcript, Composer draft, current turn, Pending interactions, Queued message and Subagent mirrors. Live transcript updates and replay carry references and image metadata for path-backed attachments. Inline images carry their data. A window previews a path-backed transcript image from the current file or shows an unavailable preview.
- **The RPC wire log** is sent only while a window has its Developer panel open. The Hub keeps path-backed image references and metadata in the log it sends and omits their encoded bytes.

```mermaid
sequenceDiagram
  participant W as Window
  participant S as Session sync
  participant H as Harness snapshot writer
  W->>S: subscribe (Session S)
  S->>H: read S and start following, in one step
  S-->>W: snapshot, revision 41, chunk 1 of 2
  H->>S: change, revision 42
  S-->>W: snapshot, revision 41, chunk 2 of 2
  S-->>W: changes, revision 42
  Note over W: Revision 43 is lost
  S-->>W: changes, revision 44
  Note over W: Gap found
  W->>S: subscribe again
  S-->>W: snapshot, revision 44
```

- **Changes come from the single writer** in `harnessSnapshot.ts`, which sees the value before and after each transition. Streamed text is sent as appends, not as the whole message again.
- **Each feed has its own revision sequence.** The Session and Provider summary feed and each Session feed advance independently when the data they publish changes.
- **Every chunk of a snapshot is from the same revision.** Changes made meanwhile follow it.
- **Delivery is bounded by acknowledgements.** A socket has at most 4 MiB of unacknowledged chunks and each feed at most 8 MiB of unsent changes. A socket that acknowledges nothing for 30 seconds is closed.
- **Slow subscribers recover one feed at a time.** Bound each feed's backlog in bytes. If a feed exceeds its budget, discard its backlog and send a fresh snapshot when the socket can drain. If the whole connection stays blocked, disconnect it so the window can reconnect.
- **A recovering Session still shows its last complete transcript.** The window shows that it is updating and pauses Send and Queue edits until it installs the fresh snapshot. The Hub can still accept Cancel and responses to Pending interactions after checking its current state.
- **Callbacks never cross the wire.** A Pending interaction is sent with an ID and its options.

### Attachments

The Hub records which windows are attached to which Sessions. The rules are in [Attachment: how long a session lives](./sessions-and-provider-runtimes.md#attachment-how-long-a-session-lives).

- Attachment and subscription are separate. A window subscribes to what it is showing, and stays attached to Sessions it opened earlier.
- Activate checks the Provider's reopen capabilities before changing Selection. For a supported Activate, the Hub attaches the window before loading the Session. A background Activate keeps the current Selection.
- When the last attachment expires, the Hub interrupts any in-flight reopen before revoking the Session's MCP credentials. This covers Activate, an Additional directories reload, a reopen after relocation, and a reopen during Provider restart.
- A Bound session, made for a draft that has not been sent, is attached to the window that owns the draft.
- When a window's 5 seconds run out, the Hub drops its attachments and remembers its last Selection. If the reconnect socket drops before the window rejoins, the Hub offers the same Selection on the next reconnect. A new Selection, Snooze, or deletion can clear the remembered Selection.

### Commands

The command envelope carries a `commandId`, an operation with Schema-validated input and optional trace context. The Hub replies with a closed status. A successful draft edit includes the committed draft version. Restore to Composer can require an exact version match. A Cancel reply reports whether a turn was cancelled so the window can record analytics accurately. First Send and navigation commands include the Session key when one is available. A malformed command that still carries a valid ID receives an `invalid` result.

The newest socket for a Window ID is its command authority. Replacement preserves admitted Hub work. An incomplete command transfer belongs to its socket and reaches admission after its ordered chunks have arrived. A transfer holds at most 32 chunks of 1 Mi characters. Cancel and Pending interaction replies can pass between chunks.

The same `/mcp` endpoint accepts credentials created in the Hub for its own ACP Sessions. The Hub resolves their bound Session and runs tool logic locally.

The Hub serializes command admission and state transitions through the Harness. Once admitted, work runs in the Hub independently of the originating socket. The socket reader remains available for permission and elicitation responses, Cancel and other requests while an agent turn runs.

| Group        | Commands                                                                                                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessions     | bind and release a draft's Bound session, activate, deactivate (Snooze), rename, archive, unarchive, delete, fork, Rewind, set Config, edit Additional directories, reopen after relocation, import |
| Composer     | replace a Session's Composer draft                                                                                                                                                                  |
| Turns        | first Send (Materialize and prompt together), Send, Steer, queue, edit the Queued message, cancel                                                                                                   |
| Interactions | answer a permission, answer an elicitation                                                                                                                                                          |
| Handoff      | start, retry                                                                                                                                                                                        |
| Providers    | check for updates, download, install, remove, enable, disable, start, stop, restart, recheck, Rescan models                                                                                         |
| Settings     | patch User settings                                                                                                                                                                                 |

- **A command is refused, not reinterpreted,** when state has moved on. A Send that arrives after another window started a turn does not become a Steer.
- **The accepted user message records the Send's `commandId` and any shared draft idempotency key.** The Harness writes them when it begins the turn, and acknowledges acceptance separately from the turn ending. After a lost acknowledgement, a matching ID or key in the fresh same-Hub snapshot confirms acceptance. The Session feed carries those receipts even after the Hub releases the active transcript. An unmatched Send has an unknown outcome. That includes a first Send whose materialized Session the window cannot identify and a reconnect after a Hub restart.
- **A surviving window can offer content from an Unconfirmed Send.** If Send acceptance is unknown, the window offers the original text and attachments with a "may already have been sent" notice. The user can restore the content to the Composer and review it before sending again. Replacing a newer shared or Virtual draft requires confirmation against the draft shown when the confirmation opened. Discarding recovery keeps the current Composer draft. For a shared Send, discard is available after reconnecting to a different Hub or when the same Hub publishes a newer draft version without a matching receipt. The user can edit an unchanged shared draft to advance its version or restore the attempted content for review. A page reload can recover Hub-accepted Session state.
- **Nothing is resent automatically.**

Archive clears Selection and keeps attachments until the Session closes, is deleted, or reaches its grace deadline. A reply to a settled Pending interaction receives `already-resolved`. First Send frees the Virtual slot once it materializes the Session, so the same window can bind another Session during the turn.

### Composer drafts

- The Hub owns one unsent Composer draft per materialized Session. A draft edit replaces its text and attachments together. When ordinary edits compete, the last one committed by the Hub wins. The Session feed publishes the result to windows showing that Session.
- A whole-draft edit carries the text and ordered attachment IDs. A window uploads bytes for a new inline image once. Later edits reuse its ID, and the Hub supplies the image to subscribers when they need it. A path-backed attachment carries an absolute file reference over `/clients`. Each window reads that file through its own Host services and shows an unavailable preview if the read fails. The shared attachment still refers to the file.
- The Hub periodically removes unused inline uploads after giving the window time to reference them. Images used by an in-flight Steer or Rewind stay available through draft restoration.
- Queue Edit, Cancel that unqueues a message, and Rewind update the same shared draft through the Harness. The Hub applies the resulting changes to the draft and Queued message together. A delayed edit from before an action that consumed or restored draft content is refused. Its originating window retains the attempted content for recovery.
- The Session key and draft version identify submissions in the staged transport. Send, Queue and Steer take the version the window submitted. A stale submission leaves the current draft intact. When Send accepts a version, the Hub consumes it and records acceptance in the same transition. A later Send for the same accepted key receives an already accepted result. The window that started the turn remains its origin for Attention events and analytics.
- Queue validates the resulting Queued message after appending, within the 15 MiB decoded inline image limit. Queue Edit and Cancel preserve all inline images when they restore queued content to the draft. A resulting draft above that limit stays available for editing. Send and Queue wait until the user removes enough images to fit. Cancel can still stop the turn.
- If dispatch fails before acceptance, the Hub restores the Queued content to the shared draft. The Composer shows the failure until the draft is edited or used.
- The draft remains in Hub memory through Snooze, Provider restart, and last-attachment expiry. The Hub clears it on Session deletion or Hub exit.
- The window owns the Virtual draft before Materialize, along with its caret, selection, and editor history.

## User settings

```mermaid
flowchart LR
  W["Window changes a setting"] -- "patch: changed fields only" --> H["Hub"]
  H --> RD["Read settings.json"] --> MG["Merge the patch,<br/>keep hand edits and unknown keys"] --> WR["Write atomically"]
  WR --> LIVE["Apply the app patch to live settings"]
  LIVE --> BC["settingsChanged to every window"]
  LIVE --> HN["Harness uses the new values"]
```

- The Hub loads its own resolved home's settings at startup. Both Hosts request the settings stream with `settings=1` on `/clients`. They receive the current revision on connect or reconnect, followed by committed revisions in order. For a snapshot above the 16 MiB frame limit, the Hub sends ordered `settingsChunk` frames for that revision. Concatenate their `data` strings in zero-based index order and decode the resulting `settingsChanged` JSON after all `count` parts arrive. Discard any partial snapshot on disconnect. Successful patch results follow their committed revision in the settings stream. Commands and Session feeds can pass between settings chunks. Each connection drains its own writes. If queued snapshots exceed the byte budget, the writer finishes the active snapshot and replaces pending snapshots with the latest revision. Patch replies keep their order and follow a snapshot at least as recent as their commit. A single oversized revision can stream on its own. The Hub closes a connection whose TCP writes cannot drain for 30 seconds or whose queued control frames or patch replies exceed their own bounds. Reconnect starts with the latest committed snapshot. Patches run in Hub scope so the socket can still read commands and interaction responses during a write. A patch requires the current socket for its Window ID when admitted to the writer.
- One writer rereads and validates the file under its lock, then atomically replaces it. Omitted fields and map entries are unchanged, `null` removes a leaf or map entry, and arrays replace the whole value. Independent edits survive and the last commit wins on the same leaf. An unreadable or malformed file, or a failed write, leaves the live revision intact.
- Provider enable and disable commands persist the preference under the Provider's existing lock before starting or stopping it. A failed launch leaves the preference enabled and the runtime failure available for Retry. Handoff and subagent decisions read the live snapshot, and Keep-awake follows changes to its enablement.
- All settings are shared by every window, including theme, chat width and notifications.
- Restore defaults resets app preferences in every window and preserves Provider enablement, Hub port overrides, and unknown settings keys.
- The launcher reads the configured port at startup. A window can paint its cached theme before it receives live settings from the Hub.
- Both Hosts show Retry when startup cannot read or validate User settings. The Hub waits for a valid load before seeding Provider defaults or starting Providers.
- Hand edits stay on disk and take effect the next time the Hub starts. A successful app save applies only the submitted patch to live settings. Windows connecting to the running Hub receive those live settings. Automatic reload is follow-up work.

## The Hub store

```mermaid
flowchart LR
  C["Client A"] -- "store {requestId, op, input}" --> H["Hub"]
  H --> RDY{"database ready?"}
  RDY -- no --> NR["storeResponse: StoreNotReady"]
  RDY -- yes --> DEC{"input decodes<br/>for op?"}
  DEC -- no --> INV["storeResponse: InvalidStoreRequest"]
  DEC -- yes --> RUN["Run op in one transaction<br/>collect StoreChange records"]
  RUN --> RESP["storeResponse to A<br/>(value or typed error)"]
  RESP --> BC["storeChanged to every client<br/>(including A)"]
  BC --> MD["Mark the recovery backup dirty"]
  BC --> CA["Client A"]
  BC --> CB["Client B ... refetch the entity kind"]
```

- **Operations** (`StoreOps` in `storeProtocol.ts`):
  - Projects: create, ensure, list, rename, archive and unarchive, pin and unpin, directories, workspace file, relocate
  - Tracked sessions: create, list, update, delete, pin and unpin, record activity, mark viewed, bulk move (sets each row's Reopen cwd and Project)
  - Session links: list, record
  - Workstreams: create, delete, list, rename, archive and unarchive, set defaults, adopt and orphan sessions
  - Cross-home import: `importFromPeer`, `legacyBranchImportStatus`, `retryLegacyBranchImports`
  - `recoveryBackupStatus`
- **Ordering.** The response always goes out before the change notification, so the writer applies its own result before it sees the broadcast about it.
- **Change notifications** carry the entity kind (`projects`, `sessions`, `workstreams`, `backup`, `legacyImports`), the ids, and optionally the launch targets. Clients refetch and resynchronize, and they also refetch after a reconnect. Tracked sessions reach windows through the Session and Provider summary feed. The Harness writes them in the same process, and their `revision` still detects a concurrent edit made by a store request.
- **The store is not traced.** SQL spans would record statement text, so the tracer is disabled around store work (root ADR 0002).

### Database startup and backups

```mermaid
flowchart TD
  S["After bind"] --> EX{"Database file exists?"}
  EX -- no --> AB{"Recovery backup exists?"}
  AB -- yes --> REF["Fail: database-missing-backup-exists"]
  AB -- no --> NEW["Stage an empty database,<br/>publish atomically"]
  EX -- yes --> OPEN
  NEW --> OPEN["Open with an exclusive lock"]
  OPEN --> VER{"Schema version vs this build"}
  VER -- "newer" --> TOO["Fail: schema-too-new<br/>(never downgraded)"]
  VER -- "older" --> PRE["Pre-migration copy,<br/>then run bundled migrations"]
  VER -- "same" --> RB
  PRE --> RB["Recovery backup now,<br/>then at most one per 30 s after changes,<br/>and one on clean shutdown"]
  RB --> READY["ready"]
```

Every backup is a `node:sqlite` online `backup()` into a temporary file, then an atomic rename, so a failed copy never replaces the last good one. The pre-migration copy is deleted once the migration succeeds. Worktree consolidation (#645) makes its own one-time copy, `pre-worktree-consolidation.sqlite`, before its first change. A recovery backup that starts or stops failing is broadcast (`storeChanged` with kind `backup`) so clients can show or clear a warning. Clients only ever see a boolean, never the failure message.

## MCP tool calls

When an agent advertises HTTP MCP, the Harness injects the Hub into `session/new`, `session/load`, `session/resume` and `session/fork` as an MCP server with a per-session bearer token. The Hub advertises five tools: `submit_handoff`, `list_subagent_targets`, `spawn_subagent`, `cancel_subagent`, `wait_subagent`. The toolkit owns their schemas and the Harness owns their logic, in the same process.

### Credential lifecycle

```mermaid
flowchart LR
  N["Harness creates a token<br/>before the session RPC"] --> PEND["Pending<br/>(no session id yet)"]
  PEND -- "session/new returns" --> BOUND["Bound<br/>launchTarget, sessionId, parent?"]
  PEND & BOUND -- "session closes, RPC fails,<br/>or Provider stops" --> GONE["Removed"]
```

Tokens never leave the Hub except to the agent they are for. A Hub restart ends the agents too, so no token outlives the Hub that made it.

### Handling one call

```mermaid
flowchart TD
  A["Agent: POST /mcp tools/call<br/>Authorization: Bearer token"] --> B{"Token known?"}
  B -- no --> U401["401"]
  B -- yes --> O{"Origin header present?"}
  O -- yes --> RO["403 (DNS rebinding guard)"]
  O -- no --> SZ{"Body within 1 MiB?"}
  SZ -- no --> BIG["Refused, never handled"]
  SZ -- yes --> SPAN["Open hub.toolCall root span"]
  SPAN --> ARGS{"Arguments match<br/>the tool schema?"}
  ARGS -- "no, submit_handoff" --> BADH["Tool error: invalid_arguments<br/>(outcome: error)"]
  ARGS -- "no, any other tool" --> REJ["Invalid params<br/>(outcome: rejected)"]
  ARGS -- yes --> RUN["Harness handler runs<br/>for the calling Session"]
  RUN --> VAL{"Result matches the success<br/>(or failure) schema?"}
  VAL -- no --> IE["MCP internal error<br/>(logged with tool + schema path only)"]
  VAL -- yes --> OUT["Structured result + JSON text<br/>back to the agent"]
  RUN -- "agent abandons the call,<br/>or the Session closes" --> INT["Cleaned up<br/>(outcome: interrupted)"]
```

`submit_handoff` advertises loose parameters and checks them itself, so the agent gets a readable error it can correct and retry.

## Observability

- **Dev builds only.** OTLP export happens only when the starting client passed `--build-target dev`. A dev Hub uses `OTEL_EXPORTER_OTLP_ENDPOINT`, or the local LGTM endpoint when that is unset.
- **User actions are one trace.** The window opens the root span and sends its trace context with the command. The Harness work in the Hub continues that trace. Queued dispatch continues the trace of the first accepted Queue command, even when later Queue commands merge content into it.
- **One trace per tool call.** Each tool call is its own `hub.toolCall` root span, never nested under the process span. Its attributes are allowlisted only:
  - tool and outcome (`ok`, `error`, `rejected`, `interrupted`)
  - ACP session id, launch target and parent session id once the token is bound
- **One log line per call** (`Hub tool call`). Calls also update the `hub.tool_calls` counter and the `hub.tool_call.duration` histogram.
- **ACP payloads reach telemetry only through the allowlisted projections** in `acpTelemetry.ts`, which moves to the Hub with the Harness. Command inputs, feeds and settings values are never recorded.
- **No HTTP request spans or request logs.** The `/clients` URL contains the secret, and the other routes' spans would record non-allowlisted fields. No database spans either.
- **The Hub emits no analytics events** ([root ADR 0004](../adr/0004-analytics-events-separate-from-otlp.md)). Windows capture them when a command succeeds.
- **Resource attributes.** Every signal carries `service.version` from the starting client and a `service.instance.id` that is new for each Hub process.

## Security

- **Network.** The Hub listens on loopback only.
- **`/health`** is the only unauthenticated route. It reveals the app id, pid, protocol version, `ready`, a closed startup code, and a hash of the build profile and database file name. Never a path or message.
- **The secret.** `/clients`, `/shutdown` and `/snapshot` require it. It is 32 random bytes per Hub process, published only in the mode-0600 discovery file (`~/.hoa/hub.json`, or `~/.hoa-dev/hub-dev.json` for HOA Dev). On Windows the file relies on the user profile's owner-only ACL.
- **The secret now guards more.** A client that holds it can read live transcripts, prompt agents and answer permissions. It remains limited to the user's own processes.
- **A window ID is not a credential.** It only selects which attachments to restore, after the secret has been checked.
- **`/mcp`** requires a known bearer token and refuses any request carrying an `Origin` header.
- **Credentials and payloads stay out of telemetry.** Tokens live in memory only, and no transcripts, prompts, arguments, results or tokens appear in telemetry.
- **No rate limiting.** Every caller is a local process holding a credential.

## What the Hub does not do

- It does not store transcripts. The agents own them.
- It uses a window's Selection to manage attachments, the idle sweep, Provider restarts and notifications. Each window keeps its own Virtual draft.
- It does not show notifications, open files or use the clipboard. Windows do that through their Host services.
