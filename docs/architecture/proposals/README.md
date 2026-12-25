# Architecture

> **Proposal, not yet in effect.** This is the version of [`README.md`](../README.md) for the cutover PR of [#726](https://github.com/Harris-Miller/hoa/issues/726). It incorporates the decisions below, which update the [original plan](https://github.com/Harris-Miller/hoa/issues/726#issuecomment-8019641851). New file, frame and flag names are provisional.

## Staged implementation

PR 4 exposes Hub-owned Session and Provider commands to opted-in `/clients` connections on protocol 8. Existing Desktop and VS Code windows continue to run their webview Harness. PR 5 loads User settings in the Hub and adds an opt-in snapshot and patch path on protocol 8, including durable Provider enablement. PR 6 moves both Hosts to Hub-owned settings and the Hub Harness, moves first-run seeding and Restore defaults, adds the recovery UI for an unconfirmed Send, and bumps the protocol to 9.

## Decisions from the #726 plan review

- Use HOA's existing Effect stack for the Hub and window session sync. Extend `/clients` with Effect `Schema` and `Socket`, keep the Hub Harness in its own `AtomRegistry`, and feed the existing selector atoms from the window's copy of Hub state.
- The Hub serializes admission and state transitions. Admitted work runs in the Hub independently of the originating socket. Prompt acceptance is acknowledged before completion so interaction responses and Cancel can be handled during the turn.
- The Hub owns one Composer draft per materialized Session. Ordinary whole-draft edits use Hub commit order. Send, Queue and Steer consume the submitted version, and delayed edits cannot overwrite the result of a Composer action that consumed or restored content. Each draft version has an idempotency key so two windows submitting it start one turn. PR 3 adds drafts to the Session feed, PR 4 adds the commands, and PR 6 switches the Composer to Hub state and amends ADR 0009.
- The five-second reconnect window preserves attachments. A Pending interaction can wait indefinitely while a connected window is attached to its Session. When the last attachment expires, cancel any turn, settle Pending interactions as cancelled and close the Session and its subagents. The Hub's ten-second idle timer runs from the last client disconnect. The cutover amends ADR 0009 to record this lifetime rule.
- A Queued message can start when an attached window is connected. Discard a message that is still queued when the last attachment expires.
- When an orphaned Session is eligible for cleanup, revoke its MCP credentials and release its active state. Attempt agent-side close once, with a timeout, if the Provider advertises support. An attached Session or retained work can keep the shared Provider up even if the agent could not close the orphan. Keep the Composer draft through Session close and Provider restart. Release it on Session deletion or Hub exit.
- Protocol 9 keeps the 16 MiB message cap. Inline image bytes are uploaded once and then referenced by attachment ID. Path-backed images travel as absolute file references and each window loads its own preview. Large payloads span messages, and the Hub discards partial transfers on disconnect. Restoring queued content preserves inline images even if the combined draft exceeds the 15 MiB decoded limit for Send and Queue.
- The Hub reads the current contents of path-backed images when a prompt goes to the Provider. Embedded ACP images are still limited to 10 images, 5 MiB each, and 15 MiB total. Path-backed images stay as references in the transcript feed, replay, and the Developer RPC log.
- The accepted user message carries the Send's command ID and, for a shared draft, its idempotency key. A fresh same-Hub snapshot can confirm acceptance after a socket drop. If acceptance remains unknown, the surviving window offers the submitted content with a warning and leaves retry to the user.
- The Hub resolves its launch profile and HOA home once and supplies them to settings, Provider and cache code. PR 3 verifies that a packaged Dev Hub leaves production state untouched.
- App settings changes apply immediately. Hand edits to `settings.json` are applied at the next Hub startup, even if the app saves an unrelated field first. Automatic reload is follow-up work.

These documents describe how HOA is built today. Keep them current: a change that alters what they describe updates them in the same PR.

| Document                                                              | Covers                                                                                                               |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [Sessions and Provider runtimes](./sessions-and-provider-runtimes.md) | System context: which process owns agents, session state, settings and the database, and how windows share a session |
| [Inside the Hub](./inside-the-hub.md)                                 | The Hub process: lifecycle, `/clients`, session sync, attachments, the Hub store, MCP tool calls, security           |
| [The Agent Harness and session state](./harness-and-session-state.md) | The Harness inside the Hub: Provider runtimes, state model, session flow. Also what stays in each window             |

## Additional cutover verification

- Two subscribed windows see the same draft. The last ordinary edit committed by the Hub wins. Two Sends of the same version start one turn, and a delayed pre-Rewind edit leaves the restored draft intact.
- Reopening a Session in the same Hub restores its draft after Snooze, Provider restart, or last-attachment expiry. Queue Edit and Cancel preserve over-limit inline content so the user can trim it.
- Text edits reuse uploaded inline images. Path-backed images reach windows as references in live delivery, replay, and the Developer RPC log. Desktop and VS Code load their own previews, including an unavailable preview for a missing file.
- A Queued prompt reads a changed file at dispatch, and an unreadable or over-limit embedded image leaves its text and attachments available in the Composer. The Hub enforces the embedded image caps across inline and path-backed sources.
- A hand edit survives an unrelated app settings save. The live snapshot applies the app patch and uses the hand edit after Hub restart.

## Protected areas

New features normally work **inside** the areas below. Changing an area itself needs approval first (see [Approval](#approval)).

1. **Process ownership.** The Hub runs the Agent Harness, which launches and owns every Provider runtime. The Hub is one detached process per HOA home, started through its launcher and owned by no client. Windows never launch agents. Do not change who owns a process, a connection or session state, and do not add a long-lived process. ([Root ADR 0003](../../adr/0003-shared-mcp-hub-detached-from-clients.md), [0009](../../adr/0009-hub-owned-agent-sessions.md))
2. **Session lifetime.** An **Attached** window holds a Session open through a brief disconnect. When the last attachment expires, the Hub cancels its work and closes the Session and its subagents. ([Root ADR 0009](../../adr/0009-hub-owned-agent-sessions.md))
3. **The Hub is the state authority.** The Hub owns live Session state, is the only process that opens the SQLite database, and is the only writer of User settings. Clients reach all three only over the `/clients` WebSocket, which is the one client transport. Clients require an exact protocol version match, and a healthy Hub is never taken over. The Hub listens on loopback only, with secret and bearer token auth. ([Root ADR 0005](../../adr/0005-hub-owned-state-database.md), [0006](../../adr/0006-hub-store-over-clients.md), [0009](../../adr/0009-hub-owned-agent-sessions.md))
4. **The agent integration boundary.** Agents are reached through ACP, using `@lib/effect-acp`'s own schema. A direct Claude or Codex runtime may be added only as a Virtual ACP agent behind that boundary ([#727](https://github.com/Harris-Miller/hoa/issues/727), [#728](https://github.com/Harris-Miller/hoa/issues/728)). Hub tool schemas and logic both live in the Hub: the schemas in the toolkit, the logic in the Harness. ([Desktop ADR 0001](../../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md), [root ADR 0009](../../adr/0009-hub-owned-agent-sessions.md))
5. **The Host services seam.** `@lib/ui` is the same code in every Host. Host capabilities go through `@lib/context-services` tags, and each Host supplies their Live Layer. Webview code has no `node:*` imports, including the shared Harness types and selectors it imports from `@lib/orchestration`. The Harness uses the same tags, with Node Layers supplied by the Hub. ([Desktop ADR 0002](../../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md), [0009](../../../apps/desktop/docs/adr/0009-host-services-in-atom-and-host-runtimes.md), [UI ADR 0001](../../../libs/ui/docs/adr/0001-host-runtime-bind-slot.md))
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
   - The Hub's memory holds live Session state, including transcripts, Composer drafts, Prompt turns, Pending interactions, Queued messages and attachments. It is lost when the Hub exits.
   - Each window's memory holds its Selection, Virtual draft, editor state, and any content it is holding for an unconfirmed request. Its window ID survives a reload: in `sessionStorage` on desktop, and in the webview state (`getState` / `setState`) in VS Code.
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
