# Hub-owned agent sessions

**Status:** Accepted. This records the target architecture for [#647](https://github.com/Harris-Miller/hoa/issues/647). [#726](https://github.com/Harris-Miller/hoa/issues/726) implements the ownership and sync changes.

## Context

Each desktop or VS Code webview currently owns its Agent Harness, ACP connections, and live session state. Reloading the webview ends those connections, and opening the same Session in two windows creates independent live state. The detached Hub already serves both Hosts over one authenticated WebSocket per HOA home.

## Session ownership

The Hub runs the Agent Harness, launches Provider runtimes, and owns one live Session per `(launchTarget, sessionId)`. It applies the existing Harness event fold and pure session update reducer through a single writer. Webviews subscribe to the resulting state and send commands. UI state such as selection and unsent Composer drafts stays with each webview.

The Hub owns Prompt turns, Pending interactions, and session-scoped MCP credentials and tool handlers. A permission or elicitation can appear in multiple windows. The first valid response settles it, and later responses see that it has already been resolved. Handoff and subagent work can continue when a subscriber disconnects. Closing a webview detaches it. The Hub may exit after its idle grace period once there are no clients and no work or Pending interactions to finish.

## Sync and replay

Use thin, typed session RPCs and notifications on the existing `/clients` WebSocket, following its request/response and notification conventions. The session contract covers the roster, subscription, lifecycle and prompt commands, and interaction responses. The Hub serializes commands through the Harness.

[AHP](https://microsoft.github.io/agent-host-protocol/guide/ahp-and-acp.html) provides subscriptions, sequencing, and reconnect semantics for interoperable clients. Its adoption would require mapping the Harness state and actions to AHP's channel model. HOA controls both clients and can reuse its existing transport and state model with a smaller protocol. HOA owns the sync and reconnect semantics described here.

A subscription delivers a consistent Session snapshot at a known revision, including the transcript, current turn, and Pending interactions. The Hub establishes the snapshot and subscription together so updates produced during delivery follow that revision. Page transcript data against the same snapshot revision when needed to fit the existing WebSocket frame limit. The client applies subsequent updates in order and requests a fresh snapshot after a gap or reconnect. Refresh the roster on reconnect as well.

On a same-Hub reconnect, the snapshot includes the current state of any live turn. After a Hub restart, reopening rebuilds the transcript from the Provider's persisted history using the same Session ID. An in-flight turn is interrupted, and the client never automatically resends a command whose outcome is unknown. The Hub keeps live transcript state in memory. Providers continue to own durable transcripts, and the Hub store continues to hold Tracked sessions and related records.

## Local authentication and compatibility

Reuse the loopback-only Hub and its per-process discovery secret from the owner-only discovery file. Require authentication and an exact Hub protocol version match before accepting session traffic. Keep the secret and session payloads out of logs and telemetry. Agent-facing MCP requests keep their separate session-scoped credentials.

If the Hub is absent, use the existing detached launcher and wait until the matching Hub is ready. Surface startup failures with Retry, and reconnect and resubscribe after a disconnect. A version mismatch blocks the incompatible client and identifies the version conflict while the healthy Hub continues serving its sessions. A future upgrade handoff under [#561](https://github.com/Harris-Miller/hoa/issues/561) must use the Hub's own view of active work to decide whether it can shut down safely.

## Provider boundary

[#726](https://github.com/Harris-Miller/hoa/issues/726) moves the existing ACP adapters into the Hub first. A **virtual ACP agent** is a Hub-side implementation of the same session operations, capabilities, ACP-shaped updates, and interaction requests consumed by the Harness. Direct runtimes translate into that contract at the point where an ACP connection supplies it today. The same reducer, persistence, and allowlisted telemetry projections serve either runtime.

ACP remains the default. [#727](https://github.com/Harris-Miller/hoa/issues/727) implements direct Codex and [#728](https://github.com/Harris-Miller/hoa/issues/728) implements direct Claude. Both paths use the Provider's native Session ID and durable transcript so runtime selection does not require migrating history. Antigravity stays on ACP.

This supersedes the ACP-only rule in [Desktop ADR 0001](../../apps/desktop/docs/adr/0001-acp-agents-over-llm-sdks.md), amends the ownership assumption in [Desktop ADR 0002](../../apps/desktop/docs/adr/0002-no-node-imports-in-desktop-src.md), and replaces the webview session lifetime rule from [#65](https://github.com/Harris-Miller/hoa/issues/65) and [VS Code ADR 0003](../../apps/vscode/docs/adr/0003-webview-lifetime-process-tracker.md) for Hub-owned sessions. Webview Host services continue to provide local UI capabilities.
