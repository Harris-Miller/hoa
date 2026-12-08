# Pinned sessions live in one file per launch target, re-read on every change

_Superseded for current storage and membership by [ADR 0012](./0012-project-identity-and-archive.md) and the [Hub store ADR](../../../../docs/adr/0006-hub-store-over-clients.md). This record describes the legacy JSON design._

Pins are stored in `~/.hoa/providers/<launchTarget>/pinned-sessions.json` as `{ pinned: [{ sessionId, cwd }] }`, beside `session-index.json`. Unlike the session index (desktop ADR 0016, `apps/desktop/docs/adr/0016-cache-harness-history-and-config-option-index.md`: whole file rewritten from in-memory state), a pin is user-authored data that cannot be rebuilt from `session/list`, so:

- Each pin/unpin re-reads the file and applies only that change; it never rewrites from stale memory.
- A file that exists but fails to decode is never overwritten. The pin state stays "not loaded" and Pin/Unpin are disabled for that launch target.

`cwd` is stored so a cwd-scoped list (VS Code) only auto-unpins pins it could have listed. A successful, non-paginated list that omits a pin removes it; a response with `nextCursor`, a failed list, or a mismatched cwd never does.
