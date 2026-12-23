# Hub store requests use the clients connection

> [Hub-owned agent sessions](./0009-hub-owned-agent-sessions.md)
>
> Specifies session RPCs on this same connection alongside the Hub store protocol.

The Hub store carries typed requests, responses and change notifications over the existing `/clients` WebSocket. The Hub commits multi-row changes atomically, then notifies clients. Clients refetch and resynchronize after reconnect; tracked-session revisions detect concurrent edits. This avoids a second transport and replaces polling JSON files.

The `/clients` frame limit is 16 MiB for HOA's present data size. MCP request bodies retain their 1 MiB limit. If an entity response exceeds the frame limit, add per-entity cursor paging rather than raising the limit indefinitely.

A Handoff target joins the Project the user picked as its destination; it inherits the source session's Project only when none was picked. Session links are history only and never read back, so a failed link write is logged and never fails the Handoff, import or spawn it describes.
