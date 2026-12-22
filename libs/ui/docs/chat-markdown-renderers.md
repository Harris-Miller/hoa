# Chat Markdown Renderers: differences

The **Chat Markdown Renderer** setting (Settings > Appearance > Markdown renderer, `chatMarkdownRenderer` in User settings) picks `default` (react-markdown 10 + remark-gfm) or `tanstack` (`@tanstack/markdown` **1.2.3**). Unset means `default`. This is the measured difference set for that installed version, not a claim of parity. Tests: `ChatMarkdown.tanstack.test.tsx`, `UserMessageView.tanstack.test.tsx`, `openChatLink.test.ts`.

## Shared by both renderers

- `prepareChatMarkdownText` (strips embedded context blocks). It also collapses runs of two or more spaces to one, so **two-space hard breaks and 4-space indented code are already lost in both renderers**; that is why command output relying on indented code is a paragraph either way.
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
| Raw HTML                                        | tags dropped, inner text kept (`skipHtml`)             | shown as literal text                                                                                               |
| Block spacing in the DOM                        | `\n` text nodes between blocks                         | adjacent block elements, no text nodes                                                                              |
| Fenced code text                                | ends with a newline                                    | no trailing newline                                                                                                 |
| Blockquote text                                 | leading newline text node                              | none                                                                                                                |
| Table alignment                                 | `style="text-align"` on `th`/`td`                      | same; `thead`/`tbody` in both                                                                                       |
| Blanked image (`data:`, `file:`)                | `<img alt>` with no `src`                              | alt text only, no `<img>`                                                                                           |
| User messages                                   | chips, edge-whitespace handling, block markers escaped | plain standard Markdown (`- x` is a list, `# x` a heading); no chips; `/command` is raw text                        |
| Single newlines in a user message (Shift+Enter) | kept (`whitespace-pre-wrap`)                           | collapse to a space inside a paragraph, as in standard Markdown; a blank line or a backslash at the line end breaks |
| Selection copy of a user message                | chip-aware (`data-copy-text`)                          | the browser's native copy (no custom handler, so block breaks survive)                                              |

Same in both: headings, lists, task lists, GFM tables, fences, emphasis, strikethrough, blockquotes, backslash hard breaks, links in emphasis. Agent-message copy uses the Markdown source and is unchanged.

## Streaming

TanStack re-parses the accumulated text on each update (the existing renderer splits at block boundaries; its remark-based boundaries are not valid for TanStack, so they are not reused). `streamingMarkdownExtension` only drops an empty trailing heading, empty list item or empty quote while text grows. Gate (issue #721): add TanStack-boundary block splitting only if the p95 update time exceeds one frame (16 ms) at 64 KiB in a real webview.

Measured so far, Node 24, parse + React element creation without a DOM commit, 200 runs of a prose/list/fence mix: 32 KiB p50 3.1 ms / p95 5.3 ms; 64 KiB p50 6.4 ms / p95 8.2 ms; 128 KiB p50 13.6 ms / p95 16.0 ms. **Not yet measured in the desktop or VS Code webview** (React commit and layout come on top), so the gate is open.

## Follow-ups (both renderers)

- Remote images (`http(s)` `src`) load from arbitrary hosts: a tracking-pixel exposure inherited from the existing policy, not widened here. A stricter allowlist is a separate follow-up. The VS Code webview CSP (`img-src data:`) still blocks remote images there.
- An `inlineParser` shim for entities and hard breaks only if users report it.
