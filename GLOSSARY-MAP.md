# Glossary Map

Multi-context index for **Harness Orchestrating Agents**. Each package under `apps/*` and `libs/*` owns a glossary (`GLOSSARY.md`) and may own ADRs under `docs/adr/` when decisions exist.

## Contexts

| Context                             | Glossary                                                                                                       | ADRs                                                                                                               | Scope                                                                                                                                                          |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **effect-acp**                      | [`libs/effect-acp/GLOSSARY.md`](./libs/effect-acp/GLOSSARY.md)                                                 | —                                                                                                                  | Effect library for the [Agent Client Protocol](https://agentclientprotocol.com/) (ACP): JSON-RPC over stdio, schema, transport, and connection lifecycle       |
| **mock-acp-agent**                  | [`libs/mock-acp-agent/GLOSSARY.md`](./libs/mock-acp-agent/GLOSSARY.md)                                         | —                                                                                                                  | Scripted mock ACP Agent (stdio) that replays scenario files, for deterministic Harness tests and perf work                                                     |
| **context-services**                | [`libs/context-services/GLOSSARY.md`](./libs/context-services/GLOSSARY.md)                                     | [`libs/context-services/docs/adr/`](./libs/context-services/docs/adr/)                                             | Portable host abstractions (OS, BundledResource, Clipboard, Host services) exposed as Effect `Context` services                                                |
| **analytics-posthog**               | — (term "Analytics event" lives in [`libs/context-services/GLOSSARY.md`](./libs/context-services/GLOSSARY.md)) | [`docs/adr/0004-analytics-events-separate-from-otlp.md`](./docs/adr/0004-analytics-events-separate-from-otlp.md)   | PostHog Live for the portable `Analytics` Host service: the only code that knows PostHog's wire format; no-op in prod builds and with an empty token           |
| **context-services-node**           | [`libs/context-services-node/GLOSSARY.md`](./libs/context-services-node/GLOSSARY.md)                           | —                                                                                                                  | Node.js live layers for `@lib/context-services`                                                                                                                |
| **context-services-tauri**          | [`libs/context-services-tauri/GLOSSARY.md`](./libs/context-services-tauri/GLOSSARY.md)                         | —                                                                                                                  | Tauri live layers for `@lib/context-services` and Effect platform primitives                                                                                   |
| **context-services-vscode-webview** | [`libs/context-services-vscode-webview/GLOSSARY.md`](./libs/context-services-vscode-webview/GLOSSARY.md)       | —                                                                                                                  | VS Code webview Host services Live + extension↔webview IPC codec for `@lib/context-services`                                                                   |
| **hoa-home**                        | [`libs/hoa-home/GLOSSARY.md`](./libs/hoa-home/GLOSSARY.md)                                                     | [`libs/hoa-home/docs/adr/`](./libs/hoa-home/docs/adr/)                                                             | HOA home (`~/.hoa`) seam: User settings and per-launch-target Provider runtimes and caches                                                                     |
| **desktop**                         | [`apps/desktop/GLOSSARY.md`](./apps/desktop/GLOSSARY.md)                                                       | [`apps/desktop/docs/adr/`](./apps/desktop/docs/adr/)                                                               | Tauri + React Host for the shared UI and Hub client                                                                                                            |
| **hub**                             | — (terms live in [`apps/desktop/GLOSSARY.md`](./apps/desktop/GLOSSARY.md): Hub, Hub client)                    | [`docs/adr/0003-shared-mcp-hub-detached-from-clients.md`](./docs/adr/0003-shared-mcp-hub-detached-from-clients.md) | One process per HOA home. Owns the Agent Harness, ACP connections, MCP tool dispatch, SQLite Hub store, User settings writes, and Provider runtimes and caches |
| **orchestration**                   | — (Agent Harness terms live in [UI](./libs/ui/GLOSSARY.md))                                                    | —                                                                                                                  | Portable Agent Harness, Hub protocol schemas and telemetry keys                                                                                                |
| **ui**                              | [`libs/ui/GLOSSARY.md`](./libs/ui/GLOSSARY.md)                                                                 | [`libs/ui/docs/adr/`](./libs/ui/docs/adr/)                                                                         | Shared webview UI, Hub client and Session selectors, window-local state, Settings panes, and themes                                                            |
| **vscode**                          | [`apps/vscode/GLOSSARY.md`](./apps/vscode/GLOSSARY.md)                                                         | [`apps/vscode/docs/adr/`](./apps/vscode/docs/adr/)                                                                 | VS Code extension: extension-host fulfillment + webview Host (Settings via shared UI panes)                                                                    |

## Relationships

- **context-services-tauri / context-services-vscode-webview → analytics-posthog**: both Hosts compose the PostHog Live as their `Analytics` service
- **analytics-posthog → context-services**: implements the portable `Analytics` tag
- **mock-acp-agent → effect-acp**: the cross-process test drives the mock through effect-acp's `connectAcpAgent`, the same client wire code production uses
- **hub → effect-acp**: the Agent Harness is the ACP client and uses effect-acp for its connections, RPCs, and transport
- **desktop → context-services**: portable host abstractions (`OS`, `BundledResource`, `Clipboard`, Host services)
- **desktop → context-services-tauri**: Tauri live layers (`TauriServicesLive`) for Host services
- **hub → hoa-home**: the Hub writes User settings and manages Provider runtimes and caches in its HOA home
- **desktop → ui**: desktop supplies Host Live and mounts shared Session, Settings, and theme surfaces from `@lib/ui`. Both Hosts use the responsive SettingsShell
- **ui → context-services**: portable Host services tags (no Live)
- **ui → hoa-home**: shared User settings schemas and Handoff links
- **ui → hub**: Session and Provider feeds, Session commands, User settings, and Hub store requests travel over `/clients`
- **hub and ui → orchestration**: the Hub runs the portable Agent Harness. The UI uses its shared types and selectors. Both use the Hub protocol and telemetry definitions
- **hoa-home → context-services**: uses the portable `OS` service (`homedir`) plus Effect `Path` / `FileSystem`
- **context-services → context-services-node**: context-services-node provides the Node/Bun live layer for the OS service defined in context-services
- **context-services → context-services-tauri**: context-services-tauri provides the Tauri live layers for Host services and Effect platform primitives
- **context-services → context-services-vscode-webview**: context-services-vscode-webview provides the webview Host services Live and extension↔webview IPC codec (Clipboard + IPC clients + OS snapshot; issue #83)
- **hub → external ACP agents**: the Harness spawns Provider subprocesses — ACP adapters from the adapter resource tree (`codex-acp`, `claude-agent-acp`), or native Vendor CLI ACP (`cursor-acp` → `cursor-agent acp`, `antigravity-acp` → `agy acp`) — and connects over stdio
- **vscode → ui**: VS Code webview supplies Host Live via `@lib/context-services-vscode-webview` and mounts the shared UI and Hub client
- **vscode → context-services-vscode-webview**: extension host imports protocol codec/types for fulfillment; webview boots `makeHostServicesLive`

## Which context to read

- **ACP protocol, RPC, transport, agent connection** → effect-acp
- **Scripted fake Agent for tests (scenarios, gates, mock stdio process)** → mock-acp-agent
- **Desktop app and Tauri Host** → desktop
- **Agent Harness, ACP client, Provider lifecycle, and tool dispatch** → hub and orchestration
- **HOA home (`~/.hoa`), User settings on disk** → hoa-home
- **Host OS / environment / bundled resources / clipboard / VS Code webview Host Live + extension↔webview IPC** → context-services (+ context-services-node for Node bindings; context-services-tauri for Tauri bindings; context-services-vscode-webview for webview Live + IPC codec)
- **Product Analytics events, PostHog Live** → analytics-posthog (+ context-services for the portable `Analytics` tag, ui for the event catalog)
- **Shared Session UI, Hub client, Settings panes, and themes** → ui
- **VS Code extension / sidebar webview Host / extension↔webview IPC fulfillment** → vscode
