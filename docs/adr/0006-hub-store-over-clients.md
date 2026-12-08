# Hub store requests use the clients connection

The Hub store carries typed requests, responses and change notifications over the existing `/clients` WebSocket. The Hub commits multi-row changes atomically, then notifies clients. Clients refetch and resynchronize after reconnect; tracked-session revisions detect concurrent edits. This avoids a second transport and replaces polling JSON files.

The `/clients` frame limit is 16 MiB for HOA's present data size. MCP request bodies retain their 1 MiB limit. If an entity response exceeds the frame limit, add per-entity cursor paging rather than raising the limit indefinitely.
