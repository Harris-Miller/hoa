# Chat Markdown Renderers: differences

The **Chat Markdown Renderer** setting (Settings > Appearance > Markdown renderer, `chatMarkdownRenderer` in User settings) picks `default` (react-markdown 10 + remark-gfm) or `tanstack` (`@tanstack/markdown` **1.2.3**). Unset means `default`. This is the measured difference set for that installed version, not a claim of parity. Tests: `ChatMarkdown.tanstack.test.tsx`, `UserMessageView.tanstack.test.tsx`, `openChatLink.test.ts`.

## Shared by both renderers

- `prepareChatMarkdownText` (strips embedded context blocks). It also collapses runs of two or more spaces to one, so **two-space hard breaks and 4-space indented code are already lost in both renderers**; that is why command output relying on indented code (for example in tool results) is a paragraph either way. Tested in `ChatMarkdown.tanstack.test.tsx`.
- The span-based Chat Markdown Link (never a real `<a href>`), click rules (`useChatLinkProps` → `classifyChatLinkHref` → `openChatLink`), and `PROSE_CLASS` styling.
- URL policy (`chatLinkUrlTransform` / `tanstackChatLinkUrlTransform` share one pure function): `http(s)`, `file:`, `path:N`, `path:N-M`, `path:N:C`, relative and `#` hrefs pass; other schemes are inert. Images: `http(s)` and relative render; `data:` and `file:` are blanked.

## TanStack configuration

`extensions: [streamingMarkdownExtension(), autolinksExtension()]`, `frontmatter: false`, `headingIds: false`, `allowHtml` unset (raw HTML is literal text), plus the ported `urlTransform` and the `a` component. The URL transform runs on the raw destination, before TanStack's own sanitizer (which strips whitespace, so `<my file.ts>` would otherwise become `myfile.ts`, and rejects `a.ts:14`).

## Differences

| Area                                            | `default`                                              | `tanstack`                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Setext headings (`Title\n===`)                  | heading                                                | paragraph with literal `===`                                                                                        |
| HTML entities (`&amp;`, `&copy;`)               | decoded                                                | literal                                                                                                             |
| `www.x.com`, `a@b.co`                           | linked (GFM autolink literal)                          | literal text; only bare `http(s)://` and `<https://…>` link                                                         |
| Tab-indented code                               | code block (`pre`)                                     | paragraph (tested)                                                                                                  |
| Raw HTML                                        | tags dropped, inner text kept (`skipHtml`)             | shown as literal text                                                                                               |
| Block spacing in the DOM                        | `\n` text nodes between blocks                         | adjacent block elements, no text nodes                                                                              |
| Fenced code text                                | ends with a newline                                    | no trailing newline                                                                                                 |
| Blockquote text                                 | leading newline text node                              | none                                                                                                                |
| Table alignment                                 | `style="text-align"` on `th`/`td`                      | same; `thead`/`tbody` in both                                                                                       |
| Blanked image (`data:`, `file:`)                | `<img alt>` with no `src`                              | alt text only, no `<img>`                                                                                           |
| User messages                                   | chips, edge-whitespace handling, block markers escaped | plain standard Markdown (`- x` is a list, `# x` a heading); no chips; `/command` is raw text                        |
| Single newlines in a user message (Shift+Enter) | kept (`whitespace-pre-wrap`)                           | collapse to a space inside a paragraph, as in standard Markdown; a blank line or a backslash at the line end breaks |
| Selection copy of a user message                | chip-aware (`data-copy-text`)                          | the browser's native copy (no custom handler, so block breaks survive)                                              |

Lost in both (not a difference): two-space hard breaks and space-indented code, because `prepareChatMarkdownText` collapses runs of spaces.

Same in both: headings, lists, task lists, GFM tables, fences, emphasis, strikethrough, blockquotes, backslash hard breaks, links in emphasis. Agent-message copy uses the Markdown source and is unchanged.

## Streaming

TanStack re-parses the accumulated text on each update (the existing renderer splits at block boundaries; its remark-based boundaries are not valid for TanStack, so they are not reused; this is a documented exception to the block-wise rendering in ADR 0022, which the issue's plan requests unless the gate fails). Each top-level block of that one parse renders through a `memo` keyed by the block's serialized AST, so settled blocks cost no element creation or DOM commit. Because the key is the parsed content, reference links and footnotes stay correct. `streamingMarkdownExtension` only drops an empty trailing heading, empty list item or empty quote while text grows (tested against an oracle at every prefix of the fixtures).

Gate (issue #721): p95 update time at 64 KiB must stay under one frame (16 ms) **in the real desktop webview and the VS Code webview**, else add TanStack-boundary block splitting. **That gate is still open**: the numbers below are a headless Chromium proxy, not either host. Measured as React `flushSync` commit plus forced layout per 100-char chunk, for updates at 60-68 KiB, prose/list/fence/table mix, Chromium 158 (headless Chrome via a Vite harness, unthrottled, M-series Mac; the VS Code webview engine family):

| Renderer                         | p50    | p95                |
| -------------------------------- | ------ | ------------------ |
| TanStack, full render per update | 18 ms  | 29 ms (gate fails) |
| TanStack, memoized blocks (now)  | 4.2 ms | 13 ms              |
| `default` (block-split)          | 4.6 ms | 6 ms               |

Parsing alone is about 1.5 ms (p50) at 64 KiB; the rest was React element creation and commit, which is what the block memo removes. Node-only numbers from before (6.4 ms p50 at 64 KiB) understated the cost.

Not verified, exact blockers: the **Tauri desktop webview (WKWebView)** and the **VS Code webview itself** were not driven. No installed desktop build contains this branch (building one needs a full `tauri:build`; `tauri:dev` against this checkout is forbidden), and the VS Code webview was not attempted (it needs an interactive VS Code with the extension built). A Safari (WebKit) run of the same harness posted no result: Safari could not be automated (`Allow JavaScript from Apple Events` is off, and the background tab did not finish). Settings persistence across a real restart, host switching on an open transcript, and saved-transcript rendering in those hosts are covered only by the happy-dom tests (`SettingsControls`, `userSettings.atoms`, `ChatMarkdown.tanstack`, `UserMessageView.tanstack`); re-measure the gate in both hosts before release. A single very large block (one 64 KiB code fence) is not helped by block memoization.

Native copy of a TanStack user message (real Chromium, whole message selected, no handler intervenes): `one\n\ntwo\n\nx\ny\ncode` for `one`, `two`, a list and a fence; paragraphs keep their blank-line separation and list items and code each take a line.

## Follow-ups (both renderers)

- Remote images (`http(s)` `src`) load from arbitrary hosts: a tracking-pixel exposure inherited from the existing policy, not widened here. A stricter allowlist is a separate follow-up. The VS Code webview CSP (`img-src data:`) still blocks remote images there.
- An `inlineParser` shim for entities and hard breaks only if users report it.
