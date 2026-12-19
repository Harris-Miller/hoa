# TanStack Markdown for the chat transcript (issue #681)

Research date: 2026-12-17. Scope: [issue #681](https://github.com/Harris-Miller/hoa/issues/681), investigation only (no parser replacement). Compares replacing `react-markdown` + `remark-gfm` with `@tanstack/markdown@1.2.3` against copying t3code's Markdown approach. Related: [#657](https://github.com/Harris-Miller/hoa/issues/657) (transcript migration, PRs target `re-theme`) and [#370](https://github.com/Harris-Miller/hoa/issues/370) (syntax highlighting, still open).

## Recommendation

**Go with `@tanstack/markdown`, behind a thin compatibility layer, and do not copy t3code.** Do it as a follow-up inside the #657 transcript work, in the stages of [Migration](#3-migration-what-it-would-look-like). Keep `react-markdown` as the fallback if the final gate below fails; falling back to `react-markdown` is cheaper than switching to the t3code stack.

TL;DR:

- **Pills (`@`, `/`, `$`) in user and agent messages: a good fit.** One inline parser extension (`inlineParser` for `/` and `$`, `transformInline` for `@` links) returns `inlineComponent` nodes. The `components` map renders them with the existing `ChipContent`. I verified this end to end in a scratch project, including `data-copy-text` for the clipboard walker. It also skips code spans and fences. Today agent messages have no pills at all; this would give both message kinds one path.
- **Composer foundation: no.** It is a parser/renderer with no editing model and no source offsets in its AST. It cannot satisfy ADR-0009's "editor text is the draft" invariant. Lexical stays. The only reusable piece is a shared pill token matcher.
- **Cost of the migration: syntax gaps, not architecture.** Verified differences from `react-markdown` that need a decision or a small extension: setext headings and indented code unsupported; HTML entities double-escaped (`&amp;` shows literally); raw HTML shown as visible text instead of dropped; no two-space hard breaks; one emphasis-flanking bug; `file:` and `a.ts:14` links dropped unless `urlTransform` is set; `frontmatter` defaults to `true` and eats a leading `---`.
- **Evidence from a proxy corpus (299 documents: repo Markdown plus issue and PR bodies):** 265 are identical modulo whitespace, 16 differ only in hard breaks or `---` blocks, and about 15 have real differences, nearly all raw HTML or placeholder tags now visible. The repo's sample ACP messages contain no agent text, so this is a proxy, not real chat history.
- **Gain:** zero runtime dependencies (removes 102 packages from the `react-markdown` + `remark-gfm` tree), about 7 KB gzip against about 37 KB for unified remark+rehype (vendor numbers), and about 5x to 8x faster in my Node benchmark.
- **Why not t3code:** t3code no longer uses `react-markdown`. Since 2026-11-21 it renders with `@pierre/words`, a WebAssembly parser from a forked tarball, plus about 4,000 lines of glue coupled to its own packages. The VS Code webview CSP blocks WebAssembly today (verified in Chrome 158). Copying means a CSP change, a vendored binary and a large port, and it solves pills with a regex over React children, which is weaker than TanStack's parser hook.
- **Risk to name:** the package is young (first publish 2026-06-21, 1.0.0 on 2026-10-01) and describes itself as "intentionally not a complete CommonMark, GFM" renderer for "controlled technical content". Agent output is not controlled content. Final gate: run the same diff harness over saved real histories before merging.

## 1. What the package is (verified)

| Fact                                                                                                                                                                                                          | Evidence                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Exists as `@tanstack/markdown`, 1.2.3 (published 2026-12-17), MIT, 24 versions, 0.0.1 first published 2026-06-21, 1.0.0 on 2026-10-01                                                                         | `npm view @tanstack/markdown` (time, versions, license)                                   |
| Maintainers: tannerlinsley, alemtuzlak, kevinvandy; repo `TanStack/markdown`, 444 stars, 9 open issues                                                                                                        | `npm view`; `gh api repos/TanStack/markdown`                                              |
| Zero runtime dependencies. `react >=18` and `octane` are optional peers. Package is about 280 KB of `dist` with 9 export entries (`.`, `./parser`, `./html`, `./react`, `./html/streaming`, `./extensions/*`) | `package.json` in the 1.2.3 tarball (`npm pack`, extracted in a temp dir, no scripts run) |
| Size: react adapter plus streaming extension 7,183 B gzip; unified remark+rehype 36,843 B gzip                                                                                                                | vendor `reports/sizes.md` (TanStack/markdown, generated 2026-10-01)                       |
| No `eval`, `new Function` or DOM globals in `dist`; React output uses `dangerouslySetInnerHTML` only for opt-in raw HTML, highlighter output and footnotes (`dist/react.js:35,73,96`)                         | grep of the 1.2.3 tarball                                                                 |
| The repo root has no `LICENSE` file (GitHub contents listing, `LICENSE` returns 404); the MIT claim rests on `package.json` and the npm `license` field                                                       | `gh api repos/TanStack/markdown/contents`                                                 |
| Self-described scope: "intentionally not a complete CommonMark, GFM, MDX, or general content-processing implementation" for "controlled technical content"                                                    | tarball `README.md`                                                                       |
| Vendor CommonMark accounting: 403/652 examples (61.8%), "not a claim of CommonMark conformance". Setext 10/27, indented code 3/12, autolinks 4/19, emphasis 80/132, hard breaks 5/15, entities 5/17           | `reports/conformance.md` (generated 2026-09-30; may be stale for 1.2.3)                   |
| Unsupported by design: setext headings, indented code, automatic URL linking by default, full GFM autolink, partial entity decoding                                                                           | tarball `skills/render-markdown/SKILL.md`; confirmed by my tests below                    |
| AST is plain serializable data. Node types have no source position fields (the only `start` is an ordered-list start)                                                                                         | `dist/types.d.ts`                                                                         |

Entry points that matter: `Markdown` (React component), `renderMarkdownReact` / `renderBlockReact` / `renderInlineReact`, `parseMarkdown` from `/parser`, `parseInline` from the **root** entry only (not `/parser`), `streamingMarkdownExtension` from `/extensions/streaming`, `autolinksExtension` from `/extensions/autolinks`.

## 2. Current HOA implementation (what must be preserved)

- **Renderer:** `libs/ui/src/components/sessionChat/transcript/markdown/ChatMarkdown.tsx` (52 lines). `react-markdown` with `remarkGfm`, `skipHtml`, `urlTransform={chatLinkUrlTransform}`, one component override `a` (`MarkdownLink`, a span that never emits a real `href`, lines 12-19, 41-52). Prose styling is a Tailwind `PROSE_CLASS` of descendant selectors (lines 26-39). No syntax highlighting.
- **Consumers of `ChatMarkdown`:** `AgentMessageView.tsx`, `AgentThoughtView.tsx:57`, `ToolCallRow.tsx:55`, `SubagentTaskView.tsx:11`, `UserMessageView.tsx:187`.
- **Preprocessing (pure strings, renderer independent):** `stripEmbeddedContextBlocks.ts` (`prepareChatMarkdownText`: `<context>`, `<system-reminder>`, `<ide_selection>`, `<subagent-report>`) and `escapeMarkdownBlockMarkers.ts` (backslash-escapes line-leading block markers so user text is inline-only).
- **Links:** `host/openChatLink.ts`. `chatLinkUrlTransform(value, key)` (lines 106-110) lets `file:` and `path:N` hrefs through and otherwise defers to react-markdown's `defaultUrlTransform` (the import at line 5 is the only other `react-markdown` use in `libs/ui/src`). `classifyChatLinkHref` handles workspace paths, `path:N[-M][:C]` line suffixes, `file://` and `http(s)`. `useChatLinkProps` (`components/sessionChat/useChatLinkProps.ts`) makes spans clickable and never navigates the webview. Tests: `openChatLink.test.ts:76-80`.
- **User messages do not run Markdown over the whole text.** `UserMessageView.tsx:200` calls `splitChipSegments(prepareChatMarkdownText(text), availableCommands)` (`chips/chipSegments.ts:59`). Command tokens that exactly match an Available Command become command chips, and complete `[label](href)` links become Markdown Link Chips (`@` mentions). Only the remaining text fragments reach `ChatMarkdown`, as inline fragments with escaped block markers (`UserTextFragment`, lines 171-190). Edge whitespace is kept outside Markdown because it trims. The clipboard walker (`userMessageClipboard.ts`, `onUserMessageCopy` at line 162) reads `data-copy-text` from chip hosts (line 149).
- **Agent messages have no pills.** Links render as underlined spans; `/cmd` and `$skill` text is plain.
- **Pill vocabulary:** `/name` and `$name` are Command Chips (`commandInvocation`, `chipSegments.ts:14`; Codex skills are `$name`, Claude skills `/name`); `@` is a Markdown Link Chip whose draft text is `[@label](path-or-file-uri)` (`libs/ui/GLOSSARY.md`, "Filesystem Mention" and "Markdown Link Chip"). One visual component serves composer and transcript: `chips/ChipContent.tsx`.
- **Hosts:** Tauri `csp: null` (`apps/desktop/src-tauri/tauri.conf.json:25`). The VS Code webview CSP is `default-src 'none'; img-src data:; ... script-src 'nonce-...'` (`apps/vscode/src/sidebarViewProvider.ts:118,153`): no remote images, no `wasm-unsafe-eval`.
- **Other consumers of the dependency:** `pnpm why unified` shows only `react-markdown` and `remark-gfm` pulling the unified tree. `libs/ui/package.json:56-57` declares both; `apps/desktop/package.json:46` declares `react-markdown` but nothing under `apps/*/src` imports it.

## 3. Behavior comparison (measured)

Method: `@tanstack/markdown@1.2.3` and `react-markdown@10.1.0` + `remark-gfm@4.0.1` installed in an empty scratch directory outside the repo; each input rendered with `renderToStaticMarkup`. TanStack options: `frontmatter:false, headingIds:false` (what the migration must use); `urlTransform` that allows `file:` links where noted. "RM" is the current configuration (`skipHtml`).

| Input                                                                      | TanStack                                                | react-markdown (current) | Verdict                                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------- |
| Setext `Heading\n===`                                                      | literal paragraph; `Sub\n---` becomes `<p>` + `<hr/>`   | `h1` / `h2`              | Gap (documented unsupported)                                      |
| Indented code (4 spaces)                                                   | paragraph                                               | `pre > code`             | Gap (documented unsupported)                                      |
| Fenced code, 4-backtick wrapper with inner ```                             | correct                                                 | correct                  | Parity                                                            |
| Tilde fences, fences in list items, nested lists, block quotes, CRLF       | correct                                                 | correct                  | Parity                                                            |
| GFM table, alignment, task list, `~~x~~`                                   | correct                                                 | correct                  | Parity                                                            |
| `~one~` single-tilde strike                                                | `del`                                                   | `del`                    | Parity                                                            |
| Bare URL, `<https://x>`                                                    | literal text                                            | linked                   | Gap unless `autolinksExtension()` (then http(s) and `<...>` link) |
| `www.x.com`, `a@b.co`                                                      | literal even with the extension                         | linked                   | Gap (documented)                                                  |
| `&amp; &lt; &copy; &#35;`                                                  | rendered as `&amp;amp;`: user sees `&amp;`              | decoded                  | **Regression**; needs a decode extension                          |
| Raw HTML (`<b>`, `<script>`, `<div>`, `<br>` in a table cell, `<details>`) | escaped, shown as visible text                          | dropped, inner text kept | Behavior change; visible clutter, safer than a sanitizer gap      |
| `<path>`, `<agent>` placeholders in prose                                  | shown literally                                         | dropped (text vanishes)  | TanStack better                                                   |
| Two-space hard break                                                       | no `<br>` (soft newline)                                | `<br>`                   | Gap                                                               |
| `\` hard break                                                             | `<br>`                                                  | `<br>`                   | Parity                                                            |
| `codex/*` ... `docs/*`                                                     | wrongly emphasised (`<em>`)                             | literal                  | One emphasis-flanking bug (corpus file 0057)                      |
| `[x](file:///tmp/a.md)`, `[y](a.ts:14)` with default policy                | label only, no `<a>`                                    | `<a href="">`            | Needs `urlTransform` (works, see below)                           |
| `[z](javascript:...)`, `data:` link                                        | label only, no `<a>`                                    | `<a href="">`            | Safe in both; TanStack renders plain text, not a styled span      |
| Image `file:` and `data:`                                                  | `<img>` without `src`                                   | same                     | Parity                                                            |
| Leading `---\nfoo\n---`                                                    | **swallowed as frontmatter** unless `frontmatter:false` | rendered                 | Must set `frontmatter:false`                                      |
| Edge whitespace (`'  hi **w**  '`)                                         | trimmed                                                 | trimmed                  | Parity: `UserTextFragment` workaround stays                       |
| `\- not a list` backslash escapes                                          | literal                                                 | literal                  | `escapeMarkdownBlockMarkers` still works                          |

Unclosed constructs while streaming (TanStack, with the streaming extension): empty trailing `# `, `> ` and `- ` render nothing; an open fence renders the code so far; a partial closing fence leaves a trailing `` ` ``/` ` ``inside the code block (the shadcn guide trims it with `PARTIAL_FENCE`, see [Streaming](#streaming)); unclosed `**`,`` ` `` and `[l](http://x` stay literal. `react-markdown` linkifies the half-typed `http://x` and does no such trimming.

### Proxy corpus

The repo's sample ACP messages (`docs/research/sample_acp_meessages/*.json`) contain session metadata, not agent text, so there is no real chat history in the repo. As a proxy I rendered 299 agent-style documents through both renderers: every repo `.md` file (excluding `node_modules`, `.agents`, `.claude`), the last 60 issue and 60 PR bodies (largely agent-written), and one subagent fixture. After removing class, id and whitespace noise:

| Result                                                                                                                    | Documents |
| ------------------------------------------------------------------------------------------------------------------------- | --------- |
| Identical modulo whitespace                                                                                               | 265       |
| Differ only by two-space hard breaks                                                                                      | 12        |
| Differ only by a `---`...`---` block (setext `h2` in react-markdown, `hr`+`p` in TanStack; frontmatter-style ADR headers) | 4         |
| Flagged as different, of which 3 were whitespace artifacts of my normalization (real: about 15)                           | 18        |

The real ones are: raw HTML now visible (README `<p align>`, `<!-- -->` comments in `AGENTS.md` and `providers.md`, `<img>` in five issue bodies); placeholders like `<path>` now visible (an improvement); and the one `*` emphasis bug. Three of the 18 flagged files were trailing-space-in-code artifacts of my normalization, not real differences. No difference involved tables, lists, nested fences, links or inline code, which is where agent output concentrates. Caveat: repo docs are not chat output. The harness is `/tmp`-only; rerun it over saved histories from the hub DB before merging.

### Performance (Node, not a browser)

`renderToStaticMarkup`, Node 26.14, M-series Mac; parse plus React element build, no DOM commit. Content: repeated block of heading, paragraph, list, table and fence.

| Size                                                                              | TanStack (with streaming ext) | react-markdown + remark-gfm |
| --------------------------------------------------------------------------------- | ----------------------------- | --------------------------- |
| 1.4 KB                                                                            | 0.9 ms                        | 3.6 ms                      |
| 14 KB                                                                             | 4.5 ms                        | 21.9 ms                     |
| 142 KB                                                                            | 29 ms (parse alone 6 ms)      | 246 ms                      |
| 14 KB response streamed in 20-char steps (728 re-renders of the accumulated text) | 1.1 s total                   | 6.9 s total                 |

Vendor browser benchmark (not independently reproduced): TanStack React, 64 KiB unfinished fence in 32-char chunks, replay mean 678 ms, update p95 0.09 ms; Streamdown 5,933 ms (`reports/streaming-browser.md`, Chrome 152, 2026-09-12). Both renderers reparse the whole string per update, so neither is incremental; TanStack is just cheaper per pass. I did not measure the desktop or VS Code webview.

## 4. Pills in user and agent messages (customization)

**Mechanism (verified against 1.2.3 types and a working script).** A `MarkdownExtension` may provide `inlineParser: { markers, parse(ctx) }` and `transformInline(nodes)` (`dist/types.d.ts`, tarball `skills/custom-extensions/SKILL.md`). `parse` receives `source`, `index`, `inLink` and `parseInline`, and returns `{ node, length }` with an `InlineComponentNode` (`type:'inlineComponent'`, `name`, `tagName`, `properties`, `children`). `components[tagName]` maps it to any React component, and `components` entries are ordinary function components, so hooks such as `useChatLinkProps` work. Hooks do not run in code spans or fences, and `inlineComponent` needs no `allowHtml`.

Tested extension (scratch project; about 20 lines):

- `/` and `$`: `markers:'/$'`; decline when `inLink`; require the previous character to be whitespace or start; take the `\S+` token; accept only if it exactly matches an Available Command (the same rule as `findExactCommandMatch`); emit `inlineComponent` with `properties:{'data-copy-text':token}`.
- `@`: `transformInline` turns any `link` whose label starts with `@` into an `inlineComponent` carrying `href` and `data-copy-text="[label](href)"`.

Output for `Run /review on [@src/app.ts](src/app.ts) then $caveman` plus a code span and a normal link: command pills and a mention pill rendered, `` `/review` `` left as code, `[plain](http://x.io)` left as a link. Inside a fence, `/review` stays plain. `$5` and `src/review` do not pill. A pill inside `**/review**` is pilled (child containers restart at index 0; the whitespace check sees "start"), which is acceptable.

What this buys:

1. **Agent messages get pills.** The agent-side `/` and `$` pills would only show for commands that are in the session's Available Commands; `@` mentions appear wherever the agent writes `[@x](path)`. Product decision, not a library limit.
2. **User messages: one path.** Today `splitChipSegments` pre-splits the text and `UserTextFragment` wraps fragments. With the extension, the whole user message can be one parse, which also fixes the #370 problem that fences span fragments. Two options:
   - Minimal: keep the segment split, swap only the renderer. `UserTextFragment` stays.
   - Full: render each message with the pill extension and `data-copy-text`. `parseInline` plus `renderInlineReact` in a `whitespace-pre-wrap` span works for inline-only text (I verified the tokens and output). For block syntax (fences), use `parseMarkdown` with block-marker escaping kept. Newline, blank-line margin and edge-whitespace behavior inside `<p>` is **not yet verified** and must be checked against the current bubble before claiming the split code can be deleted.
3. **Shared grammar.** The token matcher should live in one place (`chips/chipSegments.ts` or a new sibling module) and be used by the composer's `buildComposerPieces`, `splitChipSegments`, and the new extension, so the pill set cannot drift between composer, user bubble and agent text.

Compare t3code: no parser hook. `ChatMarkdownRendererContext` supplies `skills`; component overrides for `p`, `li`, headings and others call `renderSkillInlineMarkdownChildren(children, skills, ...)`, which walks React children and replaces matching substrings in text nodes (`apps/web/src/components/ChatMarkdown.tsx:1323-1331`, `apps/web/src/components/chat/SkillInlineText.tsx`, `packages/shared/src/inlineSkills.ts`). A HAST pass (`markdownChipPunctuation.ts`) then fixes punctuation wrapping around chips. It works but is string-in-children post-processing, applied per element type.

Customization limits: the `components` map is keyed by emitted tag names, not AST type (`link` will not work, `a` will). `renderHtml` extension hooks do not run in React. Returned AST nodes are trusted, so extension code must validate hrefs itself.

## 5. Could it be the composer foundation?

**No.** What the composer needs (from `composer/editor/`, ADR-0009, `docs/research/2026-11-20-composer-lexical-vs-tiptap.md`):

- An editing surface with selection, IME, undo, paste (images), submit/Escape keys and menu keys (`CommandMenuKeyPlugin`, `SubmitOnEnterPlugin`, `ChipDeletePlugin`, `ImagePastePlugin`; about 1,600 lines including tests).
- The **view-over-text invariant**: editor text content equals the draft string and cursor offsets are draft offsets (ADR-0009; `editorDraft.ts` builds one paragraph with line breaks). Triggers (`composerTrigger.ts`), menu insertion, chips and cursor restore all use string offsets.
- Atomic chips whose text is their wire form (`ComposerCommandNode`, `ComposerMarkdownLinkNode`, `getTextContent()` returns the raw invocation).

`@tanstack/markdown` offers none of this: it parses a complete string to an AST and renders it; it has no editor, no selection model, and its AST has no source offsets (nothing maps a node back to a draft index). A `parseInline` pass could tokenize pills, but `splitChipSegments` already does that over offsets. The decision in the earlier note stands: Lexical keeps editing; the shared matcher from section 4 is the only reuse. If a rich editor is ever wanted, the t3code route (Tiptap with atom nodes `ComposerMentionExtension`, `ComposerSkillExtension`, ... in `ComposerPromptEditorTiptap.tsx:354-731`, plus `composer-rich-text-doc.ts` at 2,013 lines) is the precedent, and it is independent of the transcript Markdown choice.

## 6. Migration: what it would look like

### Scope and staging

1. **Facade swap (one PR, #657 follow-up, target `re-theme`).** Replace the internals of `ChatMarkdown.tsx`; keep its props (`text`, `className`) so the five consumers do not change.
2. **Compat extensions** (same PR or the next): entities, `<br>`, autolinks, hard breaks.
3. **Pills** in the agent and user paths, with shared matcher.
4. **Highlighting and code-block chrome** with #370 (separate PR).
5. **Dependency removal** after 1 merges.

Do not do 1 and 4 together; reviewing a Markdown engine swap together with a highlighter is how regressions hide.

### Files touched

| File                                                                                                           | Change                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `libs/ui/src/components/sessionChat/transcript/markdown/ChatMarkdown.tsx`                                      | `Markdown` from `@tanstack/markdown/react` with `frontmatter={false}`, `headingIds={false}`, `urlTransform`, `extensions`, `components`; `PROSE_CLASS` selectors checked against new output (`pre.tm-code`, `data-lang`, no `contains-task-list` classes) |
| `libs/ui/src/host/openChatLink.ts`                                                                             | replace `chatLinkUrlTransform(value, key)` and the `react-markdown` import with `(url, kind, defaultUrl)`; lines 5, 106-110                                                                                                                               |
| `libs/ui/src/host/openChatLink.test.ts`                                                                        | adapt the cases at lines 76-80 to the new signature (`kind` `'link'`/`'image'` replaces `'href'`/`'src'`)                                                                                                                                                 |
| new `.../transcript/markdown/` extension modules                                                               | `chatPillsExtension`, entity decode, `<br>` handler (names illustrative)                                                                                                                                                                                  |
| `libs/ui/src/components/sessionChat/chips/chipSegments.ts`                                                     | export the shared token matcher                                                                                                                                                                                                                           |
| `transcript/chatItems/UserMessageView.tsx`                                                                     | phase 3: drop or simplify `UserTextFragment` and pre-splitting (lines 131, 171-190, 200-203, 252-255) once the whitespace behavior is verified                                                                                                            |
| `transcript/chatItems/AgentMessageView.tsx`, `AgentThoughtView.tsx`, `ToolCallRow.tsx`, `SubagentTaskView.tsx` | no change in phase 1; phase 3 passes `availableCommands` for pills in agent text                                                                                                                                                                          |
| `libs/ui/package.json`, `apps/desktop/package.json:46`, `pnpm-workspace.yaml:64-65`                            | add `@tanstack/markdown` to the catalog; remove `react-markdown` and `remark-gfm` after the swap; run `pnpm i` (never hand-edit the lockfile)                                                                                                             |
| `libs/ui/docs/adr/0020-...md:40`                                                                               | line says Markdown keeps `react-markdown`; update                                                                                                                                                                                                         |
| `libs/ui/GLOSSARY.md`                                                                                          | "Chat Markdown Link" entry and a note that agent text now renders pills                                                                                                                                                                                   |

### Component mapping (`components` is keyed by emitted tag)

| Tag / node                                              | Mapping                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a`                                                     | existing `MarkdownLink` span (`useChatLinkProps`); unsafe links already arrive as plain text, so `href=''` handling goes away                                                                                                                                                          |
| `hoa-command-chip`, `hoa-mention-chip` (extension tags) | `ChipContent` via the `TranscriptChip` wrapper (adds `data-copy-text`, click props)                                                                                                                                                                                                    |
| `pre` / `code`                                          | `code` overrides apply to **both** inline and fenced code (verified), so use a `pre` override (child `code` receives a string) or the shadcn guide's block loop with `renderBlockReact` (top-level fences only, misses fences in lists and quotes). A `pre` override is the better fit |
| `img`                                                   | add an explicit component later; today remote images render as plain `<img>` and are blocked by the VS Code CSP (`img-src data:`)                                                                                                                                                      |
| `table`, `blockquote`, `ul`, `ol`, headings, `hr`       | styling stays in `PROSE_CLASS`; scroll wrapper for tables if wanted (#630 asks for horizontal scroll)                                                                                                                                                                                  |

### Plugins and compat layer

| Gap                                      | Fix                                                                                                 | Size               |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------ |
| Entities double-escaped                  | `transformInline` decoding common named and numeric entities in `text` nodes                        | small, required    |
| Bare URLs                                | `autolinksExtension()` (built in, http(s) only)                                                     | one line           |
| `<br>` in table cells (raw HTML visible) | `inlineParser` on `<` mapping `<br>`, `<br/>` to a `break` node; everything else stays visible text | small, recommended |
| Two-space hard break                     | `inlineParser` with marker `' '`                                                                    | small, optional    |
| Setext, indented code                    | accept and document, or `parseBlock` extensions if the real-history gate shows use                  | decide at the gate |
| `*` emphasis flanking bug                | accept; file upstream                                                                               | none               |
| `www.` and email autolinks               | accept                                                                                              | none               |

Put all of these in one `chatMarkdownExtensions` module with golden tests so upstream 1.x patch releases that change parser behavior show up as test diffs. The package says only the AST contract is stable across 1.x, not rendered bytes.

### Streaming

- Pass the full accumulated string each update (the package reparses everything; there is no incremental state): `extensions:[streamingMarkdownExtension(), ...]`, `frontmatter:false`, `headingIds:false` (a streamed heading's id would change as it grows). Source: package `AI Streaming` guide, shadcn.io markdown guide.
- Trim the partial closing fence while a fence is open (`PARTIAL_FENCE` regex from the guide). The `ChatItemView` already receives `running` (`ChatItemView.tsx:21`); wire it to a `streaming` prop.
- Keep `ChatItemView`'s `memo`; settled messages then skip rendering. Consider a ~50 ms update throttle as the guide suggests; I did not measure whether it is needed because the Node benchmark shows about 6 ms per 1.4 KB update.
- No block-level memoization is possible from the AST (no source offsets); do not plan around it.

### Link and URL policy

- Parse option `urlTransform(url, kind, defaultUrl)` replaces `chatLinkUrlTransform`. Return `url` for `kind==='link'` when it starts with `file:` or matches the existing `path:N` rule; otherwise return `defaultUrl`. `kind` distinguishes links from images, matching the existing `href`/`src` split. Verified: with this transform, `file:///tmp/notes.md` and `a.ts:14` keep their href while `javascript:` and `data:` are dropped.
- Default policy removes `javascript:`, `vbscript:`, `file:`, `data:` (observed output; shadcn.io guide). Raw HTML is escaped by default, so `allowHtml` stays off. TanStack is not an HTML sanitizer; that is acceptable because HOA never enables raw HTML.
- Host-aware click handling is unchanged: `classifyChatLinkHref`, `useChatLinkProps` and `openChatLink` consume the final `href` string, independent of the parser.
- Remote images: unchanged (loaded in Tauri, blocked in VS Code by CSP). Add an `img` override if the product wants a policy.

### Code blocks and highlighting (#370)

TanStack leaves highlighting external: a `highlighter(code, lang, options)` option returning escaped HTML for the `<code>` contents (`RenderOptions.highlighter`), or component-level rendering through `components.pre`. The shadcn.io guide pairs it with the shadcn.io Code Block and `useHighlightedCode`. Options to evaluate under #370, none verified here: shadcn.io `useHighlightedCode` (account token required; `docs/research/2026-12-16-shadcn-transcript-components.md`), `@tanstack/highlight` (a devDependency of the package; adapter named `createTanStackMarkdownHighlighter` in the tarball skill; not installed or tested), or `@pierre/diffs` as t3code does (`docs/research/2026-12-09-issue-370-t3code-syntax-highlighting.md`). The repo's `libs/ui/src/ui/code-block.tsx` is already a trimmed shadcn.io Code Block (container and content only; header, copy, line numbers and highlighting were left out). TanStack's fence AST carries `lang`, `meta`, `title`, `file` and `highlightLines`, so a `pre` override has what it needs for copy buttons and language labels. Highlighter output is a trusted boundary and must escape source.

### Clipboard

Agent messages copy `prepareChatMarkdownText(text)` (string, renderer independent). User messages use `data-copy-text` on pill hosts; the extension passes it through `properties` (verified). Selection inside prose is DOM text as today.

### Tests

- Existing pure-function tests are unaffected: `stripEmbeddedContextBlocks.test.ts`, `escapeMarkdownBlockMarkers.test.ts`, `chipSegments.test.ts`, `userMessageClipboard.test.ts`.
- Update `openChatLink.test.ts` (signature).
- New `chatMarkdownExtensions` tests as plain `it` (pure string to AST or static markup; no Effect involved): pills (command, `$skill`, `@` mention, not in code, not in links), entities, `<br>`, hard break, each documented gap as an explicit characterization test so a later upstream fix shows up.
- A regression corpus test: fixture Markdown files covering setext, indented code, nested fences, tables, task lists, raw HTML, partial fences and `file:` links, asserting structure not bytes.
- `UserMessageView.test.tsx` imports the real `ChatMarkdown` (line 15); `tileLightbox.test.tsx` mocks it. Re-run both.
- Per repo rules: no OTLP layers, `it.effect` only where Effects run, and `pnpm run local-ci` before done.

### Storybook

Root Storybook exists (#687). Add `ChatMarkdown.stories.tsx` with a matrix: prose, nested lists, table, task list, nested fences, all documented gaps, entities, raw HTML, pills in agent text, a streaming replay driven by a timer. Extend `AgentMessageView.stories.tsx` (currently two cases) and `ChipContent.stories.tsx`. #657 also asks for a devtools transcript preview tab; the same fixtures feed it.

### Desktop and VS Code webview

TanStack Markdown has no dependencies, no `eval`/`Function`, no WebAssembly and no DOM globals, so it needs no CSP change in the VS Code webview (`script-src 'nonce-...'`) or Tauri. React is already present. The hosts share `libs/ui`, so one implementation covers both. Hosts were not run for this investigation; verify manually with the story matrix in both.

### Dependency removal

`react-markdown` and `remark-gfm` (catalog lines `pnpm-workspace.yaml:64-65`, `libs/ui/package.json:56-57`, `apps/desktop/package.json:46` for `react-markdown` only). `pnpm why unified` shows no other workspace consumer; a fresh install of just those two packages resolves 102 distinct packages (`npm ls --all`, scratch project; the pnpm lockfile may dedupe some). Add `@tanstack/markdown` (about 280 KB on disk, 0 dependencies, `react` peer already satisfied).

### Risks to watch

- Young dependency with a deliberately narrower syntax profile; pin exactly and review changelogs. 1.2.3 shipped today, four days after 1.2.2 (npm time).
- The entity and raw-HTML differences are visible to users; the extension pack must land with the swap.
- Vendor claims (benchmarks, conformance) are the author's. Only the Node benchmark and the behavior table above are mine.

## 7. The alternative: copy t3code

Sources: local checkout of `pingdotgg/t3code` at `36697b50` (2026-12-11), npm `@pierre/words@0.3.0`. Earlier notes in `docs/research/external/markdown-rendering.md` describe t3code's old `react-markdown`/unified pipeline; that is obsolete. t3code removed remark from the web app in commit `0fb6ac6e65` (2026-11-21, PR #27866, "Markdown renders with Words as static islands").

What t3code does now:

- **Parser:** `@pierre/words`, a Markdown renderer "written in WebAssembly Text" claiming CommonMark 0.31.2 and GFM 0.29 (package README, Apache-2.0, 66-100 KB `.wasm`). t3code consumes a **forked tarball** built from `pingdotgg/pierre` branch `fork/t3-words` (`apps/web/deps/pierre-words-0.2.2-t3.4-...tgz`, `apps/web/deps/README.md`). The fork adds `singleTilde`, `windowsPaths`, `codeMeta`, `sourcePositions`, `directives`, `escapeHtml`, `leadingWhitespace`, `texDelimiters` and `autolinkBoundaries`. In the public 0.3.0 package I found only `escapeHtml` and `directives` names (grep); the rest do not appear to be public.
- **Pipeline:** `wordsHast.ts` (1,743 lines) converts to HAST; `markdownRenderer.ts` caches by text (500K chars budget) and maps HAST to React with `hast-util-to-jsx-runtime`. `ChatMarkdown.tsx` is 2,404 lines; `MarkdownCodeBlock.tsx` 375; plus `markdownIslands.ts`, `markdownStreamBlocks.ts`, `markdownChipPunctuation.ts` and others. Streaming and user-message variants are extension flags (`userMessage`, `leadingWhitespace`) on one parser.
- **Pills:** transcript text goes through the children-walking `SkillInlineText` (section 4). In the composer they are Tiptap atom nodes.
- **Imports from its monorepo:** `@t3tools/shared/*`, `@t3tools/client-runtime/*`, `gt-react` for i18n, `property-information`, `entities`, `html-url-attributes`, `hast-util-to-jsx-runtime`. A copy needs these re-plumbed or deleted.

What copying involves and costs for HOA:

1. **Licenses:** t3code is MIT, copyright 2026 T3 Tools Inc. (`LICENSE`): copied files need the copyright and permission notice. `TRADEMARK.md` exists in the repo; I did not read it. `@pierre/words` and the `pingdotgg/pierre` fork are Apache-2.0 (npm `license`, GitHub API): keep `LICENSE.md` and `NOTICE.md`, and mark modified files. The existing `docs/research` notes already use t3code as a reference; actual code reuse is a new step and needs those notices.
2. **WebAssembly vs the VS Code CSP.** I tested the webview's `script-src 'nonce-...'` (no `unsafe-eval`, no `wasm-unsafe-eval`) in headless Chrome 158 with `WebAssembly.instantiate` of a minimal module: it fails with `CompileError ... violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script`. Adding `'wasm-unsafe-eval'` makes it succeed. So Words in the VS Code webview requires loosening `sidebarViewProvider.ts:118,153`. (Tested in Chrome, not VS Code's bundled Electron.) Tauri has `csp: null` and needs nothing.
3. **Vendored binary:** to get t3code's behavior you need their fork tarball (a binary built from their branch, checked in). Public 0.3.0 is a different build. Either maintain a vendored artifact or accept different behavior.
4. **Port size:** at least `wordsHast.ts` (1.7k), the renderer and cache (about 100), the relevant parts of `ChatMarkdown.tsx` (a 2.4k line file tied to t3 contracts), `MarkdownCodeBlock`, and `SkillInlineText`. Estimate 4k+ lines of reviewed code, most written against t3code's data model, i18n and file-link handling.
5. **Fit with HOA rules:** t3code's `userMessage`, `leadingWhitespace` and `inert` flags exist because they had HOA's problems; those are real wins. But HOA already has working equivalents for host-aware links, path line numbers and chips.

Tradeoffs:

| Axis            | TanStack Markdown                                          | copy t3code (Words)                                                                                  |
| --------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Syntax fidelity | about 62% of CommonMark examples (vendor); documented gaps | CommonMark 0.31.2 and GFM 0.29 claimed (not verified)                                                |
| Pills           | parser-level hook, one place, skips code                   | regex over rendered children, per element type                                                       |
| Dependencies    | 0, about 7 KB gzip                                         | WASM binary (66-100 KB), HAST toolchain, vendored fork                                               |
| VS Code CSP     | no change                                                  | needs `wasm-unsafe-eval`                                                                             |
| Code to own     | extension pack of about 150-250 lines (my estimate)        | 4k+ lines, in a monorepo-coupled style                                                               |
| Streaming       | reparse, cheap; partial-fence trim                         | Words has an `isAnimating`/incomplete mode; t3code adds block splitting and incremental highlighting |
| Maturity        | 5 months old, active                                       | t3code's pipeline switched 2026-11-21 (about 4 weeks old); Words 0.3.0 pre-1.0                       |
| Maintenance     | upstream releases                                          | fork and tarball to keep in step                                                                     |

Words's higher conformance is the one thing TanStack cannot match. That is worth paying for only if the real-history gate shows many syntax gaps that matter, in which case `react-markdown` (which already has conformance and no CSP issue) remains a better fallback than a WASM fork.

## 8. Open and unverified

- Real saved-history comparison (the gate). Needs hub DB sessions, not this repo's fixtures.
- Whitespace, blank-line and baseline behavior of a single-parse user bubble versus the current segment approach.
- Browser and VS Code webview measurements (desktop and webview performance, rendering).
- `@tanstack/highlight`, `useHighlightedCode` and `@pierre/diffs` fit and CSP for #370.
- The vendor conformance report is dated 2026-09-30 and may not reflect 1.2.x; the repo root had no `LICENSE` file at time of checking.
- Words's CommonMark/GFM claim and fork-only options were read from README and `dist` names, not tested.

## Method and sources

- Package source and behavior: `npm view` and `npm pack @tanstack/markdown@1.2.3` and `@pierre/words@0.3.0` extracted in empty temp directories (no scripts run); test scripts kept in a separate directory; React 19, `react-markdown@10.1.0`, `remark-gfm@4.0.1` installed in a scratch project outside the repo. Docs fetched: [syntax profile](https://github.com/TanStack/markdown/blob/main/docs/core-concepts/syntax-profile.md), [AI streaming](https://github.com/TanStack/markdown/blob/main/docs/guides/ai-streaming.md), [shadcn.io Markdown guide](https://www.shadcn.io/ui/markdown) (these fetches return model summaries; claims on setext/indented code/hard breaks were confirmed by the tarball `skills/*.md` and my own runs). Vendor reports: `TanStack/markdown` `reports/conformance.md`, `sizes.md`, `streaming-browser.md`. The Context7 index was not used because the package is newer than its coverage; primary sources above were used instead.
- t3code: local checkout of `pingdotgg/t3code` at `36697b50`: `apps/web/src/components/ChatMarkdown.tsx`, `components/chat/{markdownRenderer.ts,SkillInlineText.tsx,markdownChipPunctuation.ts,MarkdownCodeBlock.tsx}`, `markdown/wordsHast.ts`, `components/ComposerPromptEditorTiptap.tsx`, `apps/web/deps/README.md`, `packages/shared/src/inlineSkills.ts`, `LICENSE`, git log for `0fb6ac6e65`.
- HOA: files cited inline; `docs/research/2026-11-20-composer-lexical-vs-tiptap.md`, `2026-12-09-issue-370-t3code-syntax-highlighting.md`, `2026-12-16-shadcn-transcript-components.md`, `libs/ui/docs/adr/0009-*.md`, `0020-*.md`, `libs/ui/GLOSSARY.md`.
- CSP test: local page served with the VS Code webview's `script-src 'nonce-...'` policy, headless Chrome 158.0.8127.110, with and without `'wasm-unsafe-eval'`.
