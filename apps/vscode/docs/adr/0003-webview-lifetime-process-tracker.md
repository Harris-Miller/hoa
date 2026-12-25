# ADR 0003: VS Code Host child processes follow the webview lifetime

## Status

Accepted. [Hub-owned agent sessions](../../../../docs/adr/0009-hub-owned-agent-sessions.md) governs Provider runtimes and Sessions.

## Decision

The extension Host tracks the child processes it spawns on behalf of a webview, including short-lived Host commands. It assigns opaque handles and tears down those children on webview disposal or extension deactivation. Hiding a retained sidebar keeps the webview and its children alive.

The Hub owns Provider processes. Reloading or disposing the webview disconnects its `/clients` socket. The Hub retains attachments for five seconds, using the persisted Window ID when the webview reconnects. The detached Hub is started through the bundled launcher and is outside the extension's process tracker.
