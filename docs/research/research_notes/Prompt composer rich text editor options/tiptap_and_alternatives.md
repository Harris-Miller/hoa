# Non-Lexical editor options for an AI-chat Prompt Composer (Tiptap, ProseMirror, CodeMirror 6, others)

Date of research: 2026-12-09. Extends `docs/research/2026-11-20-composer-lexical-vs-tiptap.md` (in-repo; not repeated here).

Framing axis (from the in-repo doc / ADR-0009): the repo's composer keeps **editor text == draft string** ("view over text"). Options split cleanly by document model:

- **Plain string + decorations/overlay**: CodeMirror 6, textarea+overlay, `contenteditable="plaintext-only"`, Prompt Area's segment model. Offsets in the editor equal offsets in the draft.
- **Node tree**: ProseMirror, Tiptap, Slate/Plate, BlockNote, Milkdown. Needs serialization plus a position map both ways (chip = 1 position, N characters; block boundaries count).

Source-quality note: many comparison blogs found are vendor-authored (dev.to "eddyter" posts, a Lexkit claim); they are excluded or flagged. Mirror hosts (gh.r-mj.com, *.workers.dev) are flagged where used.

---

## 1. Tiptap: version, free vs paid, mention/suggestion, React integration, markdown, scale

### Takeaway

Tiptap is on v3.x (v3.35.2 shown on GitHub releases; year not visible on the page), MIT core, with most formerly-Pro extensions now MIT; the paid part is Cloud/AI/Collaboration/Conversion/Documents bundles, none of which a prompt composer needs. It has an official but **Beta** `@tiptap/markdown` extension, React 19 in peer deps, and well-trodden mention/suggestion plumbing. The cost for this repo is the node-tree model (offset mapping + serialization), not licensing.

### Cited Findings

- Tiptap 3.0 is stable; common extensions bundled into `@tiptap/extensions`, `@tiptap/extension-list`, `@tiptap/extension-table`, `@tiptap/extension-text-style`; "better transaction deduping"; several former Pro features moved to open source — [Tiptap 3.0 release notes](https://tiptap.dev/blog/release-notes/tiptap-3-0-is-stable)
- Latest GitHub release seen: v3.35.2, dated "07 Dec" (the page showed no year; consistent with Dec 2026 but not confirmed) — [Tiptap GitHub releases](https://github.com/ueberdosis/tiptap/releases)
- Open-sourced under MIT (announced 2025-06-06): Details/DetailsContent/DetailsSummary, Emoji, DragHandle, FileHandler, InvisibleCharacters, Mathematics, TableOfContents, UniqueID. Future paid plans are "full feature bundles" (Content AI, Collaboration, Conversion, Documents) — [Tiptap: We're open-sourcing more of Tiptap](https://tiptap.dev/blog/release-notes/were-open-sourcing-more-of-tiptap)
- Official pricing page states the Tiptap Editor is open source (MIT) and free; paid tiers are for cloud features/documents; 30-day trial of all paid products — [Tiptap pricing](https://tiptap.dev/pricing), [Tiptap trial](https://tiptap.dev/docs/resources/tiptap-trial). Third-party price figures (Start $49 / Team $149 / Business $999) are from aggregators and unverified — see search results via [Tiptap pricing explained (dev.to, third party)](https://dev.to/eddyter/tiptap-pricing-explained-2026-free-vs-pro-vs-cloud-cost-breakdown-3l5g) (vendor content; low trust).
- Liveblocks (Feb 2025): Tiptap is MIT with some non-open "pro" extensions; core smaller than Quill/Slate/Lexical; can be slow without best practices such as `shouldRerenderOnTransaction: false`; advanced work requires ProseMirror internals; "most well-rounded choice" — [Liveblocks: which rich text editor framework in 2025](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)
- **Mention/Suggestion**: `@tiptap/extension-mention` and `@tiptap/suggestion` exist with changelogs; the Mention docs show a custom inline atom node (`group: 'inline', inline: true, atom: true`, attrs `id`/`label`) and a `shouldShow` option for suppressing suggestions — [Mention API](https://tiptap.dev/api/nodes/mention), [@tiptap/suggestion changelog](https://tiptap.dev/docs/resources/changelog/suggestion), [Mention changelog](https://tiptap.dev/docs/resources/changelog/extension-mention). Custom inline nodes can have React NodeViews — [Tiptap schema docs](https://tiptap.dev/docs/editor/core-concepts/schema)
- Typist (Doist) issue: mention suggestion does not appear after inline code marks / inside code blocks — [Doist/typist#154](https://github.com/Doist/typist/issues/154)
- **React integration**: `useEditor` with `immediatelyRender` and `shouldRerenderOnTransaction`; `useEditorState` with selector + `equalityFn` for scoped re-render — [Tiptap performance guide](https://tiptap.dev/docs/guides/performance)
- **Default conflict on `shouldRerenderOnTransaction`**: the v3 upgrade guide and What's New say it is disabled (false) by default in v3 and that UI relying on editor state may "not rerender as expected" — [Upgrade guide v2→v3](https://tiptap.dev/docs/guides/upgrade-tiptap-v2), [What's new in v3](https://tiptap.dev/docs/resources/whats-new). The performance guide (written for v2.5+) says by default `useEditor` re-renders on every change — [Tiptap performance guide](https://tiptap.dev/docs/guides/performance). Reading: v2 default true, v3 default false.
- React NodeViews: "must render synchronously", Tiptap creates new elements per node view and mounts the React component into them; "performance suffers when a document has many node views"; guide says Tiptap is performant enough to edit an entire book and problems usually come from integration; also a `flushSync` warning when updating React state inside Tiptap callbacks during a render (wrap in `queueMicrotask`) — [Tiptap performance guide](https://tiptap.dev/docs/guides/performance)
- **Markdown**: `@tiptap/markdown` is tagged **Beta** ("early release … may have edge cases"); uses MarkedJS; supports `contentType: 'markdown'`; limitation notes: comments unsupported, one child node per table cell — [Tiptap Markdown docs](https://tiptap.dev/docs/editor/markdown). The v3 What's New page still lists Markdown as "what's next" (stale relative to the package existing) — [What's new](https://tiptap.dev/docs/resources/whats-new). Custom inline nodes can declare their markdown form via `createInlineMarkdownSpec` (e.g. `[mention id="user123" label="John"]`) — [Tiptap markdown utilities](https://tiptap.dev/docs/editor/markdown/api/utilities). Recent markdown fixes: 3.35.1 (spaces moved outside mark delimiters), 3.32.0 (`!` before link escaped), 3.31.4 (inline code with backticks, pipes in tables) — [Tiptap releases](https://github.com/ueberdosis/tiptap/releases)
- Releases show ongoing IME/React/perf work: 3.32.3 fixed bubble/floating menus after IME (incl. Korean); 3.31.4 fixed Enter/Shift-Enter in React node views on iOS/Android; 3.35.0 faster typing in large collaborative docs; 3.31.4 large markdown ordered list parse 19s to ~160ms (578KB doc) — [Tiptap releases](https://github.com/ueberdosis/tiptap/releases)
- **React 19**: a Socket diff of `@tiptap/react` 3.29.x shows peer `react-dom: ^17 || ^18 || ^19` — [Socket diff 3.29.0](https://socket.dev/npm/package/@tiptap/react/diff/3.29.0). 3.30.2 added a `"use client"` directive — [@tiptap/react changelog](https://tiptap.dev/docs/resources/changelog/react). Tiptap UI Components docs say React 19 upgrade for those components is still in progress (not the core package) — [Tiptap UI components](https://tiptap.dev/docs/ui-components/getting-started)
- **Known composer-style users of Tiptap**: 21st.dev "Rich Prompt Input" (MIT, Tiptap, inline mention chips for people/files, slash commands) — [21st.dev rich-prompt-input](https://21st.dev/@aadixc0de/components/rich-prompt-input); Semi UI `AIChatInput` (Tiptap, input slots and skill slots) — [Semi AIChatInput docs](https://app.unpkg.com/@douyinfe/semi-ui@2.99.2/files/content/ai/aiChatInput/index-en-US.md); t3code's composer (from in-repo doc: Tiptap default since 2026-09-16 commit `d359e94`, Lexical deleted 2026-10-27) — in-repo `docs/research/2026-11-20-composer-lexical-vs-tiptap.md`
- Intentface chat PR lists chip behaviors a composer must get right (backspace removes whole chip, arrows skip chip as a unit, pasted files become attachments) — [Intentface/intentface-chat#33](https://github.com/Intentface/intentface-chat/pull/33)

### Inferences

- Minimal-schema Tiptap setup (Document + Paragraph + Text + HardBreak + custom inline atom chip node + History + Placeholder + Suggestion plugin; no StarterKit lists/headings/marks) is the realistic configuration; every needed piece is MIT. Licensing is not a blocker.
- Markdown-ish styling (`> `, lists, fenced code) in Tiptap is easiest if blocks become real nodes, which is exactly the node-tree cost ADR-0009 rejected (and t3code paid with ~7,700 lines in `composer-*` modules vs ~2,000 for this repo's whole editor folder — in-repo doc). A Tiptap migration only makes sense if the product wants true rich editing; for "styled plain text" it re-imports the offset-map problem.
- Chip performance: React NodeViews per chip are cheap at the dozens scale typical of a prompt, but the per-node-view mount cost is documented, so use plain `renderHTML`/vanilla NodeView for chips unless they need interactive React UI.
- Mark `shouldRerenderOnTransaction: false` + `useEditorState` as the default React setup (v3 default is already false per upgrade guide).

### Gaps

- Gzipped bundle sizes for `@tiptap/core`/`react`/`pm`: bundlephobia returned HTTP 429; no figure obtained. Only qualitative claim (Liveblocks: core smaller than Quill/Slate/Lexical).
- Exact `@tiptap/react` peer range from the npm page (evidence is a Socket diff).
- Tiptap Suggestion plugin behavior under IME composition: no specific issue found; only tangential composition fixes (`appendTransaction` guards, table-of-contents skip during IME).
- Tiptap behavior in WKWebView/Tauri specifically: no direct source found.
- Whether Team/Start price figures are current (third-party only); irrelevant if only MIT packages are used.
- Whether "v3.35.2" is dated 2026 (page showed "07 Dec" only).

---

## 2. Raw ProseMirror: why AI products use it, view features, effort vs Tiptap

### Takeaway

ProseMirror is the MIT, battle-tested engine under Tiptap/Remirror/BlockNote/Milkdown; it exposes everything needed (inline atom nodes, NodeViews, decorations, input rules, plugin state) but requires writing the React glue, suggestion plugin and keymaps yourself. Same node-tree/offset cost as Tiptap, with less out-of-the-box and a steeper learning curve.

### Cited Findings

- ProseMirror: MIT, "one of the most battle-tested editors", excellent docs, powers Tiptap, Remirror, BlockNote; "needs a lot of code for a basic editor", steep learning curve; Liveblocks recommends starting from Tiptap/Remirror/BlockNote unless you want to build from scratch — [Liveblocks 2025 comparison](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)
- NodeView interface (`dom`, `contentDOM`, `update`, `selectNode`, `stopEvent`, `ignoreMutation`, `destroy`), `nodeViews` prop with `getPos` — [ProseMirror reference](https://prosemirror.net/docs/ref/)
- `Decoration.inline` and node/widget decorations; `inputRules` plugin and `wrappingInputRule` (e.g. `> ` wrapping) — [ProseMirror reference](https://prosemirror.net/docs/ref/)
- Vercel's ai-chatbot text editor uses ProseMirror (for the artifact/document editor, not necessarily the prompt box) — [vercel/ai-elements issue #179 via mirror gh.r-mj.com](https://gh.r-mj.com/vercel/ai-elements/issues/179) (mirror host; canonical GitHub copy not fetched)
- jsdom: a PM user hit `getClientRects is not a function`; Remirror ships jsdom polyfills (fake `createRange`, no-op `scrollIntoView`); jest-prosemirror tests state, not view — [ProseMirror discuss: toggleMark scrollIntoView](https://discuss.prosemirror.net/t/make-togglemarks-scrollintoview-optional/5555), [Remirror jsdom-polyfills](https://codeclimate.com/github/remirror/remirror/packages/jest-remirror/src/jsdom-polyfills.ts/source)
- A ProseMirror IME thread exists for Safari composing problems in table cells (specific, not general) — [discuss.prosemirror.net](https://discuss.prosemirror.net/t/ime-composing-problems-on-td-or-th-element-in-safari-browser/4501)

### Inferences

- The "many AI products use ProseMirror" claim is only partially evidenced here (Vercel's artifact editor; Tiptap-based composer components). No source found for specific commercial AI chat prompt boxes built on raw ProseMirror; treat the claim as unverified.
- Versus Tiptap: raw PM saves little for this use case. You still need a suggestion plugin (Tiptap's `@tiptap/suggestion` is a thin wrapper over PM plugin state + decorations, MIT, and reusable alone), React NodeView glue (Tiptap's is the pain point to solve anyway), and keymaps. Using Tiptap Core with a minimal schema gets the benefit of both.
- Effort ranking (inference): raw PM > Tiptap for glue; both equal on the offset map/serialization problem.

### Gaps

- No bundle-size numbers (bundlephobia 429).
- No primary source on WKWebView-specific ProseMirror behavior.
- No direct evidence on which AI products use raw ProseMirror for the prompt input.

---

## 3. CodeMirror 6 as a chat input

### Takeaway

CM6 is the best match for ADR-0009 ("editor text == draft"): chips are decorations over literal text, so no offset translation layer. It has first-class widgets, replace-decorations, atomic ranges, and `@codemirror/autocomplete` for the `@`/`/` menus. Downsides: not designed for prose-with-images, jsdom is explicitly unsupported by the maintainer, and I found no evidence of production AI chat inputs on it.

### Cited Findings

- Widgets/replace: `Decoration.widget` (inline by default, `side`, `inlineOrder`, `block`) and `Decoration.replace` (replaces a range with a widget or hides it) — [CodeMirror reference](https://codemirror.net/docs/ref/)
- `EditorView.atomicRanges` makes ranges atomic for cursor motion (`moveByChar` etc.) but does **not** prevent programmatic selection from entering them; decorations given as functions must not introduce replacing decorations that cover line breaks; if decorated ranges should act as atomic units for motion and deletion, also give them to `atomicRanges` — [CodeMirror reference](https://codemirror.net/docs/ref/)
- Autocomplete: dedicated `@codemirror/autocomplete` package with custom completion sources — [CodeMirror Autocomplete (Context7)](https://github.com/codemirror/autocomplete)
- Community mention extension exists (`@uiw/codemirror-extensions-mentions`), dropdown-style rather than chips — [npm](https://www.npmjs.com/package/@uiw/codemirror-extensions-mentions)
- Forum: inline widget examples for v6; line breaks now allowed in inline-styled widgets in recent `@codemirror/view` — [discuss.codemirror.net: quick inline widget example](https://discuss.codemirror.net/t/quick-inline-widget-example-for-v6/4679)
- **jsdom**: maintainer Marijn: "The editor view isn't supported under jsDOM. You may get it to work, but no guarantee"; community stubs for `getClientRects`/`getBoundingClientRect` suppress the error (jsdom issue #3729) — [discuss.codemirror.net getClientRects thread](https://discuss.codemirror.net/t/typeerror-textrange-getclientrects-is-not-a-function/9547)
- Latest `@codemirror/view` seen on jsDelivr: 6.43.0 (active maintenance) — [jsDelivr @codemirror/view@6.43.0](https://cdn.jsdelivr.net/npm/@codemirror/view@6.43.0/dist/index.d.ts)
- CM6 is MIT (project-level fact; not independently re-verified in this pass).

### Inferences

- With CM6 the draft string maps 1:1 to doc offsets; a chip is a `Decoration.replace` over `@path/to/file` (or a token form) + `atomicRanges`. Backspace-deletes-whole-chip and arrow-skip behavior follow from atomic ranges, but programmatic selection (e.g. restore cursor) can still land inside, so cursor restore logic needs a guard.
- Markdown-ish styling = `@codemirror/lang-markdown` syntax tree + line/mark decorations (the same pattern as this repo's Lexical "view over text"), and `Decoration.line` handles block-ish styling (quote bar, code background) without the soft-wrap measuring plugin that #355 needed (inference: line decorations apply to the full wrapped line box; verify with a spike).
- Image paste/drop: not a CM6 concern (handle via DOM paste/drop handlers; image thumbnails as block widgets or outside the editor).
- IME/WebKit: CM6 uses its own contenteditable with composition handling; no source found on its WKWebView behavior, so a spike is required.
- jsdom caveat applies equally to ProseMirror/Tiptap; it is not a differentiator. Use Vitest browser mode/Playwright for view tests (my suggestion, not from a source); pure state/transaction logic in CM6 (`EditorState`) is testable without a DOM (inference).

### Gaps

- No evidence found of any AI IDE or chat product using CM6 for its prompt composer (search returned only building blocks).
- No bundle sizes (429).
- No source on CM6 large-document performance beyond the architectural fact of viewport rendering (not fetched); prompts are small anyway.
- No source on CM6 behavior in WKWebView/Safari IME.
- CM6 license and React 19 compatibility (it is vanilla, no React dependency) not separately sourced.

---

## 4. Other options: Slate/Plate, BlockNote, Milkdown, Novel, Quill, react-mentions, textarea+overlay, `contenteditable="plaintext-only"`

### Takeaway

Rule out BlockNote, Milkdown, Novel, Quill, and Plate (document-editor products, heavy, wrong model). Slate is viable but you own everything and it is another node-tree model. react-mentions is effectively abandoned. Textarea+overlay and `plaintext-only` are the lightest, jsdom-testable options but cannot render chips or images inline cleanly. A custom segment-based contenteditable (Prompt Area style) is a viable "build-your-own" path.

### Cited Findings

- **Slate**: MIT; used by Discord, Grafana, Sanity.io; lacks out-of-box features; **Plate**: MIT with optional paid template, React-only, heavier bundle — [Liveblocks 2025](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025). Slate is actively released: slate-react 0.147.9 (latest) and slate 0.147.8, "07 Dec" (no year shown), with fixes mostly for selection and input handling (Android/Firefox); patch release cadence 1-2 weeks; page says nothing about React 19 — [Slate releases](https://github.com/ianstormtaylor/slate/releases)
- **BlockNote**: MPL-2.0; some export packages (docx/PDF) need a subscription for closed-source products; built on Tiptap/ProseMirror; heavier — [Liveblocks 2025](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025). Active: v0.52.0 dated 2026-07-20 (v0.52.1 noted as latest in search result) — [BlockNote releases mirror](https://newreleases.io/project/github/TypeCellOS/BlockNote/release/v0.52.0)
- **Milkdown**: MIT, "plugin-driven WYSIWYG markdown editor framework" on ProseMirror and remark; 12.1k stars, 17 open issues, uses changesets — [Milkdown GitHub](https://github.com/Milkdown/milkdown). Release dates not visible on the page.
- **Novel**: Apache-2.0, built on Tiptap, 16.5k stars, 110 open issues; release/last-commit dates not shown on the page — [Novel GitHub](https://github.com/steven-tey/novel)
- **Quill**: BSD-3-Clause; Quill 2 (April 2024) TS rewrite; roughly twice the size of Tiptap or Slate; no pure decorations; less active; Liveblocks — [Liveblocks 2025](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)
- **react-mentions**: original package 4.4.10 last updated 2023-06-30 per Socket; GitHub issue reports breakage with Next 15 / React 19; forks exist (react-mentions-continued 5.1.0, react-mentions-ts 6.0.0); no official React 19 statement found — [Socket react-mentions](https://socket.dev/npm/package/react-mentions), [signavio/react-mentions#764 via mirror](https://github.aipraa306.workers.dev/signavio/react-mentions/issues/764) (mirror host)
- **Prompt Area** (shadcn-registry React component for AI chat inputs): segment-based model with pure engine, contenteditable + decoration layer; supports `@` mentions, commands, hashtags, file attachments (drag/drop, paste, thumbnails), debounced undo/redo snapshots; zero extra dependencies; author dismisses Tiptap (large bundle, document-editing paradigm), Lexical (complex plugin system), Plate (heavy) as not designed for prompt inputs. IME, license, slash-command and image details not covered — [Prompt Area on dev.to](https://dev.to/kachar/prompt-area-designed-for-ai-chat-uis-42ag). This is the author's opinion, from a small single-maintainer project.
- **`contenteditable="plaintext-only"`**: caniuse lists Safari 5.1 to 26.5 and iOS 5+ as supported (WebKit-originated value) and Firefox 136+; Mozilla bug reports paste issues in Firefox; historical difference: WebKit inserts `<br>` on Enter vs newline in others — [caniuse](https://caniuse.com/mdn-html_global_attributes_contenteditable_plaintext-only), [WebKit bug 54041](https://bugs.webkit.org/show_bug.cgi?id=54041), [Mozilla bug 1291467](https://bugzilla.mozilla.org/show_bug.cgi?id=1291467) (snippet-level; Safari details unverified)

### Inferences

- `plaintext-only` is supported on WebKit (Tauri macOS WKWebView) and Chromium (VS Code webview), but it cannot host non-text children, so chips would need overlay/measurement tricks. Useful only for a "plain text + highlight overlay" design where chips are drawn behind or beside the text; this is fragile (caret/selection alignment, wrapping must match exactly) and is why overlay approaches rarely get chips deleted atomically.
- Textarea + overlay is the only family that tests cleanly under jsdom (inference: it has no custom layout code), but fails the chip/image/undo requirements. Do not recommend.
- react-mentions: rule out (stale; textarea+overlay model; React 19 issues); react-mentions forks are unvetted.
- Custom contenteditable with chips (Prompt Area-style) means owning IME, undo/redo, selection mapping and paste, i.e. the same problems Lexical/PM/CM6 already solve. Highest custom-code cost for the least maturity.
- Slate: viable but gives no advantage over Tiptap/PM for this use case and has the same node-tree offset problem; not recommended.

### Gaps

- Milkdown and Novel: no release dates or last-commit dates found (GitHub pages came back without release data); maintenance status unverified. Novel has 110 open issues vs Milkdown's 17.
- No React 19 confirmation for Slate/Plate or Milkdown.
- Plate's current version/status not researched.
- No Safari/WKWebView-specific caret/IME test results for any option.

---

## 5. "Plain text with chips" best practice and comparison articles

### Takeaway

No authoritative "best practice" article on plain-text-with-chips was found. The available 2025-2026 comparisons are general rich-text-editor surveys that favor Tiptap for general use, and the only composer-specific write-ups are small projects. The practical consensus visible in sources: pick an engine with atomic inline nodes/widgets (Tiptap/PM, CM6, Lexical) rather than textarea tricks, and store chips as structured segments or as markers in the text.

### Cited Findings

- Liveblocks "Which rich text editor framework should you choose in 2025" (Feb 2025): Tiptap "most well-rounded"; Lexical (MIT, Meta, no 1.0, heavier core than Tiptap/Slate, no pure decorations) suggested only if you need its features; BlockNote for block-based editing — [Liveblocks](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)
- Other surveys exist (Velt, Nutrient headless vs WYSIWYG 2025, starterdocs) but were not fetched; many dev.to 2026 posts are vendor marketing — [Velt comparison](https://velt.dev/blog/best-rich-text-editors-react-comparison), [Nutrient: headless vs WYSIWYG](https://www.nutrient.io/blog/headless-vs-wysiwyg/)
- Chip behaviors considered "must have" by one project (backspace removes whole chip; arrow keys skip it; pasted files become attachments) — [Intentface/intentface-chat#33](https://github.com/Intentface/intentface-chat/pull/33)
- Prompt Area's design rationale (segment model + pure testable engine, decoration layer) — [dev.to](https://dev.to/kachar/prompt-area-designed-for-ai-chat-uis-42ag)
- t3code's own switch from Lexical to Tiptap and the cost it incurred (offset drift, serialization, clipboard) — in-repo `docs/research/2026-11-20-composer-lexical-vs-tiptap.md` (sourced there from `t3code/docs/internals/composer-editors.md`)

### Inferences

- Document-model decision matrix (my synthesis, not from a source):

| Option                               | Model                             | Chip support                          | Offset map needed | License                      | jsdom test of view  | Custom code (relative)                   | Fit for "view over text" ADR-0009 |
| ------------------------------------ | --------------------------------- | ------------------------------------- | ----------------- | ---------------------------- | ------------------- | ---------------------------------------- | --------------------------------- |
| Lexical (current)                    | tree, but single paragraph + text | custom nodes (existing)               | no (ADR-0009)     | MIT                          | partial             | existing                                 | yes                               |
| CodeMirror 6                         | string + decorations              | `Decoration.replace` + `atomicRanges` | no                | MIT                          | unsupported (stubs) | medium (menus, paste, image UI)          | best                              |
| Tiptap (minimal schema)              | node tree                         | inline atom node + Mention/Suggestion | yes               | MIT core                     | unsupported (stubs) | medium-high (serialization + offset map) | poor                              |
| Raw ProseMirror                      | node tree                         | same as Tiptap, more glue             | yes               | MIT                          | unsupported (stubs) | high                                     | poor                              |
| Slate/Plate                          | node tree                         | custom inline void elements           | yes               | MIT                          | not researched      | high                                     | poor                              |
| BlockNote / Milkdown / Novel / Quill | document editors                  | via PM/Tiptap                         | yes               | MPL-2 / MIT / Apache-2 / BSD | n/a                 | wrong tool                               | no                                |
| react-mentions / textarea overlay    | string + overlay                  | highlight only                        | no                | MIT (stale)                  | easy                | low but limited                          | partial (no chips as atoms)       |
| plaintext-only + custom chips        | string + custom                   | custom                                | custom            | n/a                          | easy                | very high                                | depends                           |

- Recommendation for the report writer: CM6 is the only non-Lexical engine that preserves ADR-0009's "text is the draft" invariant without a mapping layer; Tiptap is the lowest-friction choice if abandoning that invariant (t3code's route, but at ~7,700 lines of mapping/tests per the in-repo doc). Neither unlocks anything the current Lexical setup cannot do for the stated requirements; the gain is mostly in block-style CSS (Tiptap) or line decorations (CM6). Consistent with the in-repo decision to keep Lexical unless true rich editing is needed.
- CM6 is recommended for a time-boxed spike only if a migration is considered: chip atomicity + cursor restore, IME in WKWebView, wrapped-line quote bar via `Decoration.line`, image paste.

### Gaps

- No HN/Reddit threads on scale experiences were retrieved (search returned none relevant).
- No Velt/Nutrient article content read (listed only).
- No independent evidence about how commercial AI products (Cursor, Claude, ChatGPT, Linear etc.) build their prompt composers; I did not verify any such claim.
- Bundle sizes for all options and WKWebView-specific behavior remain unquantified (bundlephobia HTTP 429; no WebKit-specific sources).
