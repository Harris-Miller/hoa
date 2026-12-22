# Coalesce streamed agent text at the Harness event fold; render it by block

An Agent's streamed reply costs work in proportion to its length for every chunk: the whole reply is re-parsed as Markdown on each update. Measured on the desktop app (#672, 200 Chat items and a 128 KiB reply at 16 ms per chunk), that was a 107 ms p95 frame gap and about 1.1 cores; the snapshot copy per chunk (0.7 ms in total) and regrouping (20 ms in total) were not material.

Two changes remain, and both keep the committed transcript exactly what it was:

- **Block-wise Markdown.** `ChatMarkdown` splits the text at top-level node boundaries of the real parser and memoizes settled blocks by text; only the open last block is re-parsed per update. A block settles once the next one starts after a blank line or on a finished line (an unfinished fence opener or `#` can still change meaning). Reference definitions, footnotes and raw HTML make the split `whole`: one block, a full parse.
- **Coalescing at the fold.** `onSessionUpdate` holds plain text chunks (a message or thought chunk with only `text` content, no extra fields) for up to 50 ms, merging consecutive chunks of the same session, kind and message id, and publishes one chunk per run through the unchanged reducer. Concatenation is exactly what applying the chunks one by one produces, so item identity, message-id merging and the anonymous trailing-item rule are untouched. The window is 50 ms because commits, not characters, were the remaining cost (about 6.7 ms each): going from 16 to 64 ms cut CPU by 58%.

**One ordering rule.** Every write to a launch target's snapshot publishes its buffered text first (`modifyHarnessSnapshot` drains it), so the transcript order is the order of arrival for any barrier: a tool call or any non-chunk update, a permission or elicitation request, Steering, Prompt turn end, cancel or Request error, Connection lost, Session teardown. A reader that needs committed text without writing first (a Session verb, a Spawned subagent's last message) reads through `committedHarnessSnapshot`. A timer publishes text the Agent leaves idle, and a mount that ends (Stop, restart) publishes what it holds; a disposed registry drops it.

## Considered Options

- **Keeping the in-flight text outside the committed items** (separate live state with a read-through projection). Not needed: with the two changes above the snapshot write per window is cheap, and every transcript reader stays on one source.
- **Row subscriptions, incremental grouping, virtualization.** Not needed at the measured sizes; re-evaluate if a transcript of thousands of items shows transcript-wide cost.

## Consequences

- Text reaches the snapshot up to 50 ms after the Agent sent it; a test or reader that feeds the fold and reads the snapshot at once must flush or wait one window.
- Block-wise parity with a full parse is held by a fuzz test over every prefix of a corpus of tricky documents; a new Markdown plugin that adds document-wide syntax must extend `DOCUMENT_WIDE_SYNTAX` / `DOCUMENT_WIDE_NODES`.
- Scroll-follow treats only an upward move as the user scrolling away, since a batch of text can grow the content past the pin threshold before the scroll event arrives.
- **Exception: the TanStack Chat Markdown Renderer (#721)** does not split text at block boundaries: the remark boundaries do not match TanStack's. It re-parses the whole text per update and memoizes each block of that single parse by its serialized AST. In a headless Chromium proxy (not a real host) this brought p95 at 64 KiB from about 29 ms to 13 ms, under the 16 ms target (see `libs/ui/docs/chat-markdown-renderers.md`). The required gate, p95 under 16 ms in the real desktop webview and the VS Code webview, is **still open**: it has not been measured there. The default renderer keeps the block-wise path above.
