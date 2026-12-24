# Architecture

> [Hub-owned agent sessions](../adr/0009-hub-owned-agent-sessions.md)
>
> Records the target architecture. This page describes the implementation before [#726](https://github.com/Harris-Miller/hoa/issues/726).

These documents describe how HOA is built today. Keep them current: a change that alters what they describe updates them in the same PR.

The standalone Node application lives in `apps/hub` (`@apps/hub`). The Hub application and webviews share portable code from `libs/orchestration` (`@lib/orchestration`), which contains the Agent Harness, protocol schemas and telemetry keys. Webview integration tests use the Hub application’s test-only entry point for the real server and SQLite test fixtures.

| Document                                                                                    | Covers                                                                                          |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [Sessions and Provider runtimes today](./sessions-and-provider-runtimes.md)                 | System context: which process owns agents, session state and the database                       |
| [Inside the Hub](./inside-the-hub.md)                                                       | `apps/hub`: lifecycle, `/clients`, the Hub store, MCP tool routing, security                    |
| [The webview's Provider runtimes and session state](./webview-harness-and-session-state.md) | `libs/orchestration/src/harness` and `libs/ui`: Harness, state model, session flow, persistence |

## Protected areas

New features normally work **inside** the areas below. Changing an area itself needs approval first (see [Approval](#approval)).

1. **Process ownership.** The Harness launches and owns Provider runtimes through Host services. The Hub is one detached process per HOA home, started through its launcher and owned by no client. Do not change who owns a process, a connection or session state, and do not add a long-lived process. ([Root ADR 0003](../adr/0003-shared-mcp-hub-detached-from-clients.md), [VS Code ADR 0003](../../apps/vscode/docs/adr/0003-webview-lifetime-process-tracker.md))
2. **The Hub is the state authority.** Only the Hub opens the SQLite database. Clients reach it only through the Hub store over the `/clients` WebSocket, which is the one client transport. Clients require an exact protocol version match, and a healthy Hub is never taken over. The Hub listens on loopback only, with secret and bearer token auth. ([Root ADR 0005](../adr/0005-hub-owned-state-database.md), [0006](../adr/0006-hub-store-over-clients.md))
3. **The agent integration boundary.** Agents are reached through ACP only, using `@lib/effect-acp`'s own schema. Vendor LLM SDKs are not embedded. Hub tools follow ADR 0003's split: the Hub owns the schemas, the Harness owns the logic. ([Desktop ADR 0001](../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md))
4. **The Host services seam.** `@lib/ui` is the same code in every Host. Host capabilities go through `@lib/context-services` tags, each Host supplies their Live Layer, and webview code has no `node:*` imports. ([Desktop ADR 0002](../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md), [0009](../../apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md), [UI ADR 0001](../../libs/ui/docs/adr/0001-host-runtime-bind-slot.md))
5. **Harness state discipline.**
   - Each Backend harness snapshot has one writer (`harnessSnapshot.ts`), and every change is a pure transition.
   - `sessionUpdateReducer` is pure.
   - The Harness event fold is the only consumer of what a Backend harness reports.
   - `BackendLifecycle` is the only owner of process lifetime; atoms never own processes.
   - Pending interactions are settled in one place, at most once.
6. **What is stored where.**
   - The Hub store holds Projects, Tracked sessions, Pins, Workstreams and session links. It also records local session removals and legacy branch import outcomes, for cross-home import.
   - HOA home (`~/.hoa`; `~/.hoa-dev` for HOA Dev, root ADR 0008) holds User settings, Provider runtimes and per-provider caches. It also holds the Hub's own files: its databases, their backups (`sql-backups/`), logs and discovery files.
   - The webview's `localStorage` holds UI-only state that is safe to lose: panel layouts, collapsed sections, whether the Developer panel is open, and the theme paint cache. The desktop window's size and position are kept by the Tauri window-state plugin.
   - The agents own transcripts; HOA does not store them.
   - Do not add a new place to store data, and do not write a **destructive** Hub schema migration: one that drops or renames a table or column, or deletes or rewrites existing rows. Additive migrations are ordinary work.

Privacy and telemetry rules are in the Telemetry section of [`AGENTS.md`](../../AGENTS.md#telemetry).

### Ordinary work (no approval needed)

- New reducer cases, lifecycle verbs, AtomFns, components and settings
- Additive Hub store operations and migrations
- New Hub tools that follow root ADR 0003's recipe
- New launch targets that follow desktop ADR 0013 / 0017
- New Analytics catalog events

## Does my change need approval?

It does if it:

1. moves ownership of a process, a connection, or state from one component to another;
2. adds a process, a transport, a port, an HTTP endpoint, or a new place to store data;
3. lets code cross a seam it does not cross today (webview code importing `node:*`, a client opening SQLite, a Host-specific branch in `@lib/ui`);
4. bypasses a single writer or single owner listed above;
5. adds a wire protocol, or changes an existing one so older peers break;
6. adds a dependency of a kind an ADR or `AGENTS.md` forbids (for example a vendor LLM SDK, or `@mui/*`);
7. writes a destructive Hub schema migration.

## Approval

- **Before starting:** the change must be in a plan the user approved, or the user must approve it explicitly in the conversation. A skill, a tool default, or "it was the smallest diff" is not approval.
- **During implementation:** if it turns out that a correct implementation needs an architecture change the approved plan does not cover, stop. Draft an update to the plan that names the change and why, and wait for the user's approval before continuing.
- **ADRs:** the existing ADR rules still apply. Approval does not replace them.
- **Pre-approved:** epic [#647](https://github.com/Harris-Miller/hoa/issues/647) (Hub-owned sessions with switchable ACP or direct Claude and Codex runtimes), including [#725](https://github.com/Harris-Miller/hoa/issues/725) and [#726](https://github.com/Harris-Miller/hoa/issues/726). The changes the epic and those issues describe touch every protected area:
  - process ownership: the Hub launches Provider runtimes and owns sessions;
  - the Hub as state authority: session sync over the existing authenticated `/clients` WebSocket;
  - the agent integration boundary: direct Claude and Codex runtimes next to ACP;
  - the Host services seam and Harness state discipline: webviews become subscribers to Hub-owned sessions;
  - what is stored where: session state and transcript replay in the Hub, for clients that attach late or reconnect.

  A change beyond what the epic describes still follows the rules above, and so does a destructive Hub schema migration.
