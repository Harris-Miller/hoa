# Architecture

> **Proposal, not yet in effect.** This is the version of [`README.md`](../README.md) for the cutover PR of [#726](https://github.com/Harris-Miller/hoa/issues/726). It incorporates the decisions below, which update the [original plan](https://github.com/Harris-Miller/hoa/issues/726#issuecomment-8019641851). New file, frame and flag names are provisional.

## Decisions from the #726 plan review

- The Hub serializes admission and state transitions. Admitted work runs in the Hub independently of the originating socket. Prompt acceptance is acknowledged before completion so interaction responses and Cancel can be handled during the turn.
- The five-second reconnect window preserves attachments. A Pending interaction can wait indefinitely while a connected window is attached to its Session. When the last attachment expires, cancel any turn, settle Pending interactions as cancelled and close the Session and its subagents. The Hub's ten-second idle timer runs from the last client disconnect. The cutover amends ADR 0009 to record this lifetime rule.
- A Queued message can start when an attached window is connected. Discard a message that is still queued when the last attachment expires.
- When an orphaned Session is eligible for cleanup, revoke its MCP credentials and release its live state. Attempt agent-side close once, with a timeout, if the Provider advertises support. An attached Session or retained work can keep the shared Provider up even if the agent could not close the orphan.
- Protocol 9 keeps the 16 MiB frame cap and preserves the Composer's 15 MiB decoded image limit. Large payloads span frames for Send, Queue, live delivery and replay. Admit a Send or Queue only after the Hub has assembled the request. Discard partial transfers on disconnect and let the surviving window keep the draft for an explicit retry.
- Pending Send text and attachments live in window memory. The accepted user message carries the Send's command ID, so a fresh same-Hub chat snapshot can confirm acceptance after a socket drop. If acceptance remains unknown, the surviving window offers the draft with a warning and leaves retry to the user. A full reload can recover Hub-accepted state.
- The Hub resolves its launch profile and HOA home once and supplies them to settings, Provider and cache code. PR 3 verifies that a packaged Dev Hub leaves production state untouched.

These documents describe how HOA is built today. Keep them current: a change that alters what they describe updates them in the same PR.

| Document                                                              | Covers                                                                                                               |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Sessions and Provider runtimes](./sessions-and-provider-runtimes.md) | System context: which process owns agents, session state, settings and the database, and how windows share a session |
| [Inside the Hub](./inside-the-hub.md)                                 | The Hub process: lifecycle, `/clients`, session sync, attachments, the Hub store, MCP tool calls, security           |
| [The Agent Harness and session state](./harness-and-session-state.md) | The Harness inside the Hub: Provider runtimes, state model, session flow. Also what stays in each window             |

## Protected areas

New features normally work **inside** the areas below. Changing an area itself needs approval first (see [Approval](#approval)).

1. **Process ownership.** The Hub runs the Agent Harness, which launches and owns every Provider runtime. The Hub is one detached process per HOA home, started through its launcher and owned by no client. Windows never launch agents. Do not change who owns a process, a connection or session state, and do not add a long-lived process. ([Root ADR 0003](../../adr/0003-shared-mcp-hub-detached-from-clients.md), [0009](../../adr/0009-hub-owned-agent-sessions.md))
2. **Session lifetime.** An **Attached** window holds a Session open through a brief disconnect. When the last attachment expires, the Hub cancels its work and closes the Session and its subagents. ([Root ADR 0009](../../adr/0009-hub-owned-agent-sessions.md))
3. **The Hub is the state authority.** The Hub owns live Session state, is the only process that opens the SQLite database, and is the only writer of User settings. Clients reach all three only over the `/clients` WebSocket, which is the one client transport. Clients require an exact protocol version match, and a healthy Hub is never taken over. The Hub listens on loopback only, with secret and bearer token auth. ([Root ADR 0005](../../adr/0005-hub-owned-state-database.md), [0006](../../adr/0006-hub-store-over-clients.md), [0009](../../adr/0009-hub-owned-agent-sessions.md))
4. **The agent integration boundary.** Agents are reached through ACP, using `@lib/effect-acp`'s own schema. A direct Claude or Codex runtime may be added only as a Virtual ACP agent behind that boundary ([#727](https://github.com/Harris-Miller/hoa/issues/727), [#728](https://github.com/Harris-Miller/hoa/issues/728)). Hub tool schemas and logic both live in the Hub: the schemas in the toolkit, the logic in the Harness. ([Desktop ADR 0001](../../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md), [root ADR 0009](../../adr/0009-hub-owned-agent-sessions.md))
5. **The Host services seam.** `@lib/ui` is the same code in every Host. Host capabilities go through `@lib/context-services` tags, and each Host supplies their Live Layer. Webview code has no `node:*` imports, including the shared Harness types and selectors it imports from `@lib/hub`. The Harness uses the same tags, with Node Layers supplied by the Hub. ([Desktop ADR 0002](../../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md), [0009](../../../apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md), [UI ADR 0001](../../../libs/ui/docs/adr/0001-host-runtime-bind-slot.md))
6. **Harness state discipline.**
   - Each Backend harness snapshot has one writer (`harnessSnapshot.ts`), in the Hub, and every change is a pure transition.
   - `sessionUpdateReducer` is pure.
   - The Harness event fold is the only consumer of what a Backend harness reports.
   - `BackendLifecycle` is the only owner of process lifetime; atoms never own processes.
   - Pending interactions are settled in one place, at most once, whichever window answers.
   - A window's copy of session state is written only by the sync client, from what the Hub sends. Windows change it by sending commands.
7. **What is stored where.**
   - The Hub store holds Projects, Tracked sessions, Pins, Workstreams and session links. It also records local session removals and legacy branch import outcomes, for cross-home import.
   - HOA home (`~/.hoa`; `~/.hoa-dev` for HOA Dev, root ADR 0008) holds User settings, Provider runtimes and per-provider caches. The Hub is the only writer of User settings and of the caches. HOA home also holds the Hub's own files: its databases, their backups (`sql-backups/`), logs and discovery files.
   - The Hub's memory holds live Session state: transcripts, Prompt turns, Pending interactions, Queued messages and attachments. It is lost when the Hub exits.
   - Each window's memory holds its Selection, unsent drafts and Virtual draft. Its window ID survives a reload: in `sessionStorage` on desktop, and in an equivalent still to be confirmed for VS Code.
   - The webview's `localStorage` holds UI-only state that is safe to lose: panel layouts, collapsed sections, whether the Developer panel is open, and the theme paint cache. The desktop window's size and position are kept by the Tauri window-state plugin.
   - The agents own transcripts; HOA does not store them.
   - Do not add a new place to store data, and do not write a **destructive** Hub schema migration: one that drops or renames a table or column, or deletes or rewrites existing rows. Additive migrations are ordinary work.

Privacy and telemetry rules are in the Telemetry section of [`AGENTS.md`](../../../AGENTS.md#telemetry).

### Ordinary work (no approval needed)

- New reducer cases, lifecycle verbs, session commands, AtomFns, components and settings
- Additive Hub store operations and migrations
- New Hub tools that follow root ADR 0003's recipe
- New launch targets that follow desktop ADR 0013 / 0017
- New Analytics catalog events

## Does my change need approval?

It does if it:

1. moves ownership of a process, a connection, or state from one component to another;
2. adds a process, a transport, a port, an HTTP endpoint, or a new place to store data;
3. lets code cross a seam it does not cross today (webview code importing `node:*`, a client opening SQLite, writing `settings.json` or launching an agent, a Host-specific branch in `@lib/ui`);
4. bypasses a single writer or single owner listed above;
5. adds a wire protocol, or changes an existing one so older peers break;
6. adds a dependency of a kind an ADR or `AGENTS.md` forbids (for example a vendor LLM SDK, or `@mui/*`);
7. writes a destructive Hub schema migration;
8. changes which work the Hub can admit or retain when no window is attached.

## Approval

- **Before starting:** the change must be in a plan the user approved, or the user must approve it explicitly in the conversation. A skill, a tool default, or "it was the smallest diff" is not approval.
- **During implementation:** if it turns out that a correct implementation needs an architecture change the approved plan does not cover, stop. Draft an update to the plan that names the change and why, and wait for the user's approval before continuing.
- **ADRs:** the existing ADR rules still apply. Approval does not replace them.
- **Pre-approved:** the remaining work of epic [#647](https://github.com/Harris-Miller/hoa/issues/647): direct Codex ([#727](https://github.com/Harris-Miller/hoa/issues/727)) and direct Claude ([#728](https://github.com/Harris-Miller/hoa/issues/728)) runtimes in the Hub, next to ACP and behind the same boundary. A change beyond what those issues describe still follows the rules above, and so does a destructive Hub schema migration.
