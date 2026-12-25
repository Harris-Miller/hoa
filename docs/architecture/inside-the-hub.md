# Inside the Hub

> [Hub-owned agent sessions](../adr/0009-hub-owned-agent-sessions.md)
>
> Records the target architecture. This page describes the implementation before [#726](https://github.com/Harris-Miller/hoa/issues/726).

Status: describes `apps/hub` on `develop` as of 2026-12-22 (Hub protocol version 8). For how the Hub fits next to the Harness and the Provider runtimes, see [Sessions and Provider runtimes today](./sessions-and-provider-runtimes.md).

## Summary

The Hub (`hoa-hub`) is a detached Node process, one per HOA home (HOA uses `~/.hoa`, HOA Dev `~/.hoa-dev`; [root ADR 0008](../adr/0008-side-by-side-dev-home-and-hub-import.md)). It has three jobs:

1. **Own the state database.** Projects, Tracked sessions, Pins, Workstreams and session links live in one SQLite database that only the Hub opens. Clients read and write it through typed Hub store requests.
2. **Serve Harness tools to agents over MCP.** Agents call `submit_handoff` and the subagent tools on `/mcp`.
3. **Route each tool call to the client that owns the calling session.** The tool **logic** stays in the Harness. The Hub only validates and routes.

It does not spawn agents, hold transcripts, or know about prompts and turns. Apart from the database, everything it holds is in memory and is rebuilt by the clients after a restart.

Decisions behind it: [root ADR 0003](../adr/0003-shared-mcp-hub-detached-from-clients.md), [0005](../adr/0005-hub-owned-state-database.md), [0006](../adr/0006-hub-store-over-clients.md).

## Components

```mermaid
flowchart LR
  subgraph Clients["Harness clients (webviews)"]
    D["Desktop"]
    V["VS Code window(s)"]
  end
  AG["Agent processes<br/>(owned by the clients)"]

  subgraph Hub["hoa-hub process (127.0.0.1, fixed port)"]
    direction TB
    HEALTH["GET /health<br/>unauthenticated, CORS *"]
    SHUT["POST /shutdown<br/>secret; refused while ready"]
    SNAP["POST /snapshot<br/>secret; copy of this database"]
    CL["GET /clients (WebSocket)<br/>secret + protocol version"]
    MCP["/mcp (MCP over Streamable HTTP)<br/>bearer token per session"]
    STATE["Hub state (memory)<br/>clients, credentials, calls in flight"]
    STORE["Hub store<br/>typed ops, change notifications"]
    TOOLS["Hub toolkit<br/>schemas only, handlers forward"]
    DB[("SQLite<br/>~/.hoa[-dev]/hoa.sqlite")]
    BK[("Recovery backup<br/>~/.hoa/sql-backups/")]
    OTEL["Observability<br/>dev-only OTLP"]
  end

  D & V -- "probe" --> HEALTH
  D & V <-- "register / bind / revoke,<br/>toolResult, store" --> CL
  CL --> STATE
  CL --> STORE --> DB
  DB -. "online backup" .-> BK
  AG -- "tools/call" --> MCP --> TOOLS --> STATE
  STATE -- "toolCall" --> CL
  MCP -.-> OTEL
```

| File                                   | Responsibility                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `launcher.ts`                          | `hub-launcher.mjs`: starts `hub.mjs` detached, sends its output to `~/.hoa/logs/hub.log`, exits at once            |
| `main.ts`                              | `hub.mjs` entry: parses flags, runs the process, exits when idle                                                   |
| `hubProcess.ts`                        | Generates the secret, starts the Hub, writes and removes the discovery file                                        |
| `hub.ts`                               | HTTP server and routes, `/clients` message loop, store request handling, idle timer, database startup              |
| `state.ts`                             | In-memory state: connected clients, credentials, tool calls in flight, routing                                     |
| `protocol.ts`, `storeProtocol.ts`      | Wire schemas shared with clients: handshake, client and Hub messages, tool schemas, store ops and change frames    |
| `tools.ts`, `toolCall.ts`              | The MCP toolkit (schemas only) and per-call telemetry                                                              |
| `store/hubStore.ts`                    | The store operations over SQL                                                                                      |
| `database/*`                           | Open or create, migrate, refuse a newer schema, recovery and pre-migration backups, closed startup failure codes   |
| `worktreeConsolidation.ts`             | Temporary (#645): moves Projects made at a worktree or subfolder to the repo's primary checkout root on each start |
| `observability.ts`, `telemetryKeys.ts` | OTLP layer and the allowlisted telemetry keys                                                                      |

## Process lifecycle

A client never spawns the Hub directly. Both Hosts kill the children they track (Tauri on exit and reload, VS Code per webview), so a client spawns the launcher, which starts the Hub detached in its own session and exits. The Hub is then nobody's child and outlives whoever started it.

```mermaid
flowchart TD
  C["Client starts (after User settings load)"] --> P{"GET /health on<br/>the configured port"}
  P -- "no answer" --> L["Spawn node hub-launcher.mjs hub.mjs<br/>--port --build-target --service-version"]
  L --> DET["Launcher starts hub.mjs detached,<br/>stdout/stderr to ~/.hoa/logs/hub.log,<br/>then exits"]
  DET --> BIND{"Hub binds 127.0.0.1:port"}
  BIND -- "EADDRINUSE<br/>(another Hub won the race)" --> X1["Exit"]
  BIND -- "bound" --> DISC["Write discovery file (mode 0600)<br/>port, pid, secret, protocolVersion,<br/>databaseIdentity"]
  DISC --> DBS["Open the database in the background<br/>/health: ready=false"]
  DBS -- "ok" --> READY["/health: ready=true<br/>start worktree consolidation (background)"]
  DBS -- "failed" --> FAIL["/health: ready=false + closed code<br/>e.g. database-damaged, database-in-use"]
  FAIL -- "client: POST /shutdown<br/>(up to 3 times in a row)" --> X2["Exit; client launches a new Hub"]
  P -- "answers" --> V{"Protocol version<br/>matches?"}
  V -- "no" --> REFUSE["Client refuses and tells the user to close<br/>older windows; it retries by itself"]
  V -- "yes" --> CONN["Connect /clients"]
  READY --> CONN
  CONN --> IDLE{"Client count<br/>drops to 0"}
  IDLE -- "yes" --> GRACE["Idle timer (default 30 s)"]
  GRACE -- "a client connects" --> CONN
  GRACE -- "expires" --> X3["Close sockets, remove discovery file<br/>if still ours, exit"]
```

Points worth knowing:

- **The bind is the single-instance lock.** The port is fixed for each kind of build, with no fallback, because agents' MCP URLs contain it. User settings can override it:

  | Hub     | Default port | Override     |
  | ------- | ------------ | ------------ |
  | HOA     | `47821`      | `hubPort`    |
  | HOA Dev | `47822`      | `devHubPort` |

  Each override is read from that build's own `settings.json`. If the two are set to the same port, the client that finds the other build's Hub there sees a different `databaseIdentity` and refuses it.

- **The idle timer starts before anyone connects**, so a Hub whose starter never shows up still exits.
- **The database opens after the bind.** Only the Hub that holds the port ever runs migrations.
- **Version skew is never resolved by takeover.** A mismatched Hub exits after its own clients leave, and the reconnect loop then starts a matching one.
- **Protocol 8 requires a coordinated desktop and VS Code upgrade.** Version 7 clients cannot interpret the saved Reopen cwd and could activate a moved session in its original folder. The existing version check prevents mixed clients from sharing a Hub.
- **Cross-home import.** A Hub can add the other home's history to its own database (`importFromPeer`, `legacyBranchImportStatus`, `retryLegacyBranchImports`). It reads a snapshot, from the other Hub's `POST /snapshot` or a read-only copy of the closed file, and merges in one transaction, only adding. A development Hub also imports the retired per-branch databases in `~/.hoa` in the background.

## The `/clients` connection

Every Harness client holds one WebSocket to the Hub. It carries both the store and tool call routing (ADR 0006: one transport).

### Handshake

```mermaid
flowchart TD
  U["GET /clients?secret&protocolVersion&clientKind&appSessionId"] --> S{"secret matches?"}
  S -- no --> E401["401"]
  S -- yes --> PV{"protocolVersion == 8?"}
  PV -- no --> E426["426"]
  PV -- yes --> R{"database ready?"}
  R -- no --> E503["503"]
  R -- yes --> K{"clientKind in desktop / vscode / test<br/>and appSessionId well-formed?"}
  K -- no --> E400["400"]
  K -- yes --> OK["Upgrade, assign clientId,<br/>disarm idle timer, read frames"]
```

The secret is in the query string because browser WebSockets cannot set headers. HTTP request logging and request spans are disabled for this reason.

### Messages

| Direction    | Message                                                   | Purpose                                                                    |
| ------------ | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| Client → Hub | `register {token}`                                        | Claim a new per-session credential. Answered with `registered {accepted}`. |
| Client → Hub | `bind {token, launchTarget, sessionId, parentSessionId?}` | Attach the credential to a session once `session/new` returns its id.      |
| Client → Hub | `revoke {token}`                                          | Drop the credential (session closed).                                      |
| Client → Hub | `toolResult {requestId, isError, result}`                 | Answer a routed tool call.                                                 |
| Client → Hub | `store {requestId, op, input}`                            | A Hub store request.                                                       |
| Hub → Client | `registered {token, accepted}`                            | `accepted: false` means another client already owns the token.             |
| Hub → Client | `toolCall {requestId, token, tool, args, trace?}`         | A tool call for a session this client owns.                                |
| Hub → Client | `storeResponse {requestId, ok, value \| error}`           | One typed answer per store request.                                        |
| Hub → Client | `storeChanged {change}`                                   | Broadcast to every client after a commit.                                  |

Frames are capped at 16 MiB. A frame that does not decode but has a store `requestId` still gets an `InvalidStoreRequest` answer, so a caller never waits on a dropped request.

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
- **Change notifications** carry the entity kind (`projects`, `sessions`, `workstreams`, `backup`, `legacyImports`), the ids, and optionally the launch targets. Clients refetch and resynchronize, and they also refetch after a reconnect. Tracked sessions carry a `revision` that detects concurrent edits.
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

When an agent advertises HTTP MCP, the client injects the Hub into `session/new`, `session/load`, `session/resume` and `session/fork` as an MCP server with a per-session bearer token. The Hub advertises five tools: `submit_handoff`, `list_subagent_targets`, `spawn_subagent`, `cancel_subagent`, `wait_subagent`. It owns their argument and result schemas but none of their logic.

### Credential lifecycle

```mermaid
flowchart LR
  N["Client creates a token"] --> REG["register"]
  REG -- "owned by another client" --> REJ["accepted: false"]
  REG -- "accepted" --> PEND["Pending<br/>(no session id yet)"]
  PEND -- "session/new returns" --> BOUND["Bound<br/>launchTarget, sessionId, parent?"]
  PEND & BOUND -- "revoke" --> GONE["Removed"]
  PEND & BOUND -- "owning client disconnects" --> GONE
```

A token is never shared or taken over. A client must wait for an accepted `registered` before it starts the session RPC, or the agent's first MCP request can get a 401. After a Hub restart, clients register their tokens again, so agents' MCP URLs keep working. The agents' MCP sessions themselves are dropped: the Hub answers an old MCP session id with 404, and the agent re-initializes.

### Routing one call

```mermaid
flowchart TD
  A["Agent: POST /mcp tools/call<br/>Authorization: Bearer token"] --> B{"Token registered?"}
  B -- no --> U401["401"]
  B -- yes --> O{"Origin header present?"}
  O -- yes --> RO["403 (DNS rebinding guard)"]
  O -- no --> SZ{"Body within 1 MiB?"}
  SZ -- no --> BIG["Refused, never routed"]
  SZ -- yes --> SPAN["Open hub.toolCall root span"]
  SPAN --> ARGS{"Arguments match<br/>the tool schema?"}
  ARGS -- "no, submit_handoff" --> BADH["Tool error: invalid_arguments<br/>(outcome: error)"]
  ARGS -- "no, any other tool" --> REJ["Invalid params<br/>(outcome: rejected)"]
  ARGS -- yes --> OWN{"Owning client<br/>connected?"}
  OWN -- no --> NC["Failure result: not_connected"]
  OWN -- yes --> SEND["Send toolCall to that client<br/>with trace ids; wait"]
  SEND --> RES["Client handles it in hub.handleToolCall<br/>and sends toolResult"]
  RES --> VAL{"Result matches the success<br/>(or failure) schema?"}
  VAL -- no --> IE["MCP internal error<br/>(logged with tool + schema path only)"]
  VAL -- yes --> OUT["Structured result + JSON text<br/>back to the agent"]
  SEND -- "client disconnects" --> NC
  SEND -- "agent abandons the call" --> INT["Cleaned up<br/>(outcome: interrupted)"]
```

`submit_handoff` advertises loose parameters and checks them itself, so the agent gets a readable error it can correct and retry.

Only the client that was asked can answer a call. A `toolResult` from any other client is ignored.

## Observability

- **Dev builds only.** OTLP export happens only when the starting client passed `--build-target dev`. A dev Hub uses `OTEL_EXPORTER_OTLP_ENDPOINT`, or the local LGTM endpoint when that is unset.
- **One trace per tool call.** Each tool call is its own `hub.toolCall` root span, never nested under the process span. Its attributes are allowlisted only:
  - tool and outcome (`ok`, `error`, `rejected`, `interrupted`)
  - client kind and app session id
  - ACP session id, launch target and parent session id once the token is bound
- **One log line per call** (`Hub tool call`). Calls also update the `hub.tool_calls` counter and the `hub.tool_call.duration` histogram.
- **Trace propagation stops at the Hub.** The trace continues into the client through the `trace` field of `toolCall`. Propagation from the agent to the Hub is not done.
- **No HTTP request spans or request logs.** The `/clients` URL contains the secret, and the other routes' spans would record non-allowlisted fields. No database spans either.
- **Resource attributes.** Every signal carries `service.version` from the starting client and a `service.instance.id` that is new for each Hub process.

## Security

- **Network.** The Hub listens on loopback only.
- **`/health`** is the only unauthenticated route. It reveals the app id, pid, protocol version, `ready`, a closed startup code, and a hash of the build profile and database file name. Never a path or message.
- **The secret.** `/clients`, `/shutdown` and `/snapshot` require it. It is 32 random bytes per Hub process, published only in the mode-0600 discovery file (`~/.hoa/hub.json`, or `~/.hoa-dev/hub-dev.json` for HOA Dev). On Windows the file relies on the user profile's owner-only ACL.
- **`/mcp`** requires a registered bearer token and refuses any request carrying an `Origin` header.
- **Credentials and payloads stay out of telemetry.** Tokens live in memory only, and no arguments, results or tokens appear in telemetry.
- **No rate limiting.** Every caller is a local process holding a credential.

## What the Hub does not do

- For the apps today, it does not spawn, own or talk to agent processes beyond answering their MCP calls.
- For the apps today, it does not hold or replay session transcripts, Prompt turns, or Pending interactions.

A Hub-side Agent Harness and opt-in Session sync are being staged; no app uses them yet. See the [proposals](./proposals/inside-the-hub.md).

- It does not run tool logic. Handoff and subagent behaviour lives in the Harness (`HUB_TOOL_HANDLERS`).
- It does not route tool calls across clients: a call only ever goes to the client that registered the token.
