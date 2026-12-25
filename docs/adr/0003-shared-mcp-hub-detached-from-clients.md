# One shared MCP hub per machine; clients never own its process

The detached Node Hub runs the Agent Harness and serves its MCP tools to agents over authenticated Streamable HTTP. Each Session has its own bearer credential. Tool handlers run in the Hub, alongside the Harness state they read and change. A Hub restart revokes those credentials and stops the Sessions it held. Windows reconnect over `/clients` and may reopen Sessions from Provider history.

One Hub runs per HOA home, at a fixed loopback port. The bind is the single-instance lock. The app launches a short-lived bundled launcher through Host services, and the launcher starts the Hub detached. The Hub outlives the Host that started it. Its idle lifetime and Session attachment rules are in [ADR 0009](./0009-hub-owned-agent-sessions.md). HOA and HOA Dev use separate homes and discovery files. See [ADR 0008](./0008-side-by-side-dev-home-and-hub-import.md).

## Consequences

- A tool adds its name, input, success and failure schemas in `@lib/orchestration/protocol`, its Toolkit declaration in `apps/hub/src/tools.ts`, and its implementation in the Hub. The Hub validates structured results before returning them over MCP.
- The Hub exposes dev-only OTLP traces, logs and metrics. Each MCP call has a `hub.toolCall` root span and a single outcome log. Telemetry carries allowlisted attributes, with no tool arguments, results, URLs or credentials. The Hub disables automatic HTTP request spans.
- Hosts connect before loading live User settings. Experimental Handoff gates new Handoffs independently of the connection.

- The hub is a self-contained bundle (`hub.mjs`, `hub-launcher.mjs`) shipped as a Tauri resource and inside the VSIX at the same relative path, `hub/`. Building either app builds `@apps/hub` first.

- **Fixed port, no fallback.** A fallback port would change agents' MCP URLs across a hub restart. A user whose port is taken sets `hubPort` in `~/.hoa/settings.json` (read by every client, so all agree); it is read leniently, outside the strict settings schema, so a bad value only falls back to the default port.
- **Version skew degrades, then heals by itself.** A client refuses a hub with another protocol version and says which windows to close. A hub with no clients exits after its grace period, and the client's reconnect loop then starts one it speaks. There is no takeover of a healthy hub (an older hub could not honour one anyway, and it would save at most one grace period per upgrade). The two secret-guarded `POST` endpoints the hub does have, `/shutdown` and `/bootstrap`, are described in [ADR 0005](./0005-hub-owned-state-database.md); `/shutdown` is refused while the hub is ready. ([ADR 0008](./0008-side-by-side-dev-home-and-hub-import.md) later replaced `POST /bootstrap` with `POST /snapshot`.)
- **Hub logs** go to `~/.hoa/logs/hub.log`: the launcher appends the hub's stdout / stderr there, moving it to `hub.log.1` when over 1 MiB.
- **Size limits**: agent request bodies are capped at 1 MiB and `/clients` frames at 16 MiB; `submit_handoff`'s document is capped in its schema, so an oversize one reaches the agent as invalid params rather than an opaque HTTP error. No rate limiting: every caller is a local process holding a credential.
- **Claude permission prompts**: hub tools are pre-approved for the Claude adapter (`_meta.claudeCode.options.allowedTools` on each session RPC that injects the hub), so a Handoff never stops on a permission prompt.
- **Credentials stay out of logs.** Session tokens live in memory only; the RPC wire log redacts `mcpServers` headers and env, and RPC spans carry no payloads. The hub secret rides in the `/clients` query (browser WebSockets cannot set headers); the HTTP request logger drops query strings. `/health` stays readable cross-origin: it reveals only the app id, pid, protocol version, `ready`, a closed startup `code` when startup fails (never a path or message), and `databaseIdentity` (a hash of the database file name, so a client can tell which database a hub on a port owns).
- The discovery file is mode 0600. On Windows that mode is not enforced; the file relies on the user profile's inherited owner-only ACL.

## Not built yet

A stdio shim for agents without HTTP MCP and MCP-over-ACP.
