# Lexical (Meta) as the basis for a coding-agent Prompt Composer (as of 2026-12-09)

Method notes for the report writer:

- "Cited" items are from fetched pages, the GitHub API (releases, issues, comments), the npm registry, or source code I read from the installed `lexical@0.54.0` / `@lexical/*@0.54.0` npm tarballs. For source-code citations I give the GitHub path at tag `v0.54.0`; the file was read from the npm tarball, and the GitHub path is inferred from the package layout.
- The repo now lives at `github.com/meta/lexical` (`facebook/lexical` redirects; GitHub API returns `meta/lexical`). Both URL forms appear below.
- Bundle sizes are my own esbuild measurements (esbuild 0.28, `--minify --conditions=production`, `NODE_ENV=production`, gzip -9). They are not bundlephobia numbers.
- Where I make an inference it is under "Inferences". Nothing under "Cited Findings" is my speculation.
- I found no Lexical-specific reports for Tauri/WKWebView, WebView2 or WebKitGTK beyond the one playground issue noted below. Absence of reports is not evidence of absence of bugs.

---

## 1. Current version, release cadence, API stability, maintainer/backing risk

### Takeaway

Lexical is still 0.x (latest stable 0.54.0, released 2026-12-02) with a roughly monthly release cadence and a "Breaking Changes" section in most minors. The core team says 0.5x is "a big step towards Lexical 1.0", so API churn (Extensions / `$config` migration) is active right now. Maintenance is very active but concentrated in a handful of people.

### Cited Findings

- npm dist-tags: `latest` = 0.54.0, `next` = 0.6.1-next.0 (stale), `nightly` = 0.54.1-nightly.20261209.0. A nightly was published 2026-12-09. — [npm registry: lexical](https://registry.npmjs.org/lexical)
- 0.54.0 was published 2026-12-02T16:48Z. — [npm registry: lexical](https://registry.npmjs.org/lexical)
- Release dates from the GitHub API: 0.39.0 2025-12-10; 0.40 2026-02-02; 0.41 02-25; 0.42 03-19; 0.43 04-09; 0.44 04-27; 0.45 05-28; 0.46 06-26; 0.47 07-09; 0.48 07-16; 0.49 07-30; 0.50 09-02; 0.51 09-17; 0.52 09-28; 0.53 10-28; 0.54 12-02. That is 16 minors in about 12 months, i.e. about 1.3 releases/month. Back in 2025 it was similar (0.23.1 on 2025-01-09 through 0.38.2 on 2025-10-31). — [GitHub releases](https://github.com/facebook/lexical/releases) (data pulled via the GitHub releases API)
- Breaking-change history over the last 8 minors (from release notes):
  - 0.47: React 17 support dropped (React 18 is the minimum); composing into a segmented TextNode now keeps its DOM element.
  - 0.49: built-in nodes move to the `$config()` protocol, removing static `importJSON`/`importDOM`/`clone`/`transform`; `LexicalCommand` payloads become invariant.
  - 0.50: replacing a named slot value via the tree API fails; the Lexical JSON clipboard payload's `excludeFromCopy` channel changes; behavior changes include a terminating `<br>` in HTML export and a default `aria-live` region.
  - 0.51: npm packages become ESM-only; `exportJSON` reads properties directly; Prism re-exports removed from `@lexical/code`; `LexicalComposer` deprecated.
  - 0.52: `SELECTION_CHANGE_COMMAND` now runs before DOM reconciliation; `getCommonAncestor` removed.
  - 0.53: removes extensions deprecated in 0.52; removes unchecked node generic type args.
  - 0.54: Markdown import defaults to CJK-friendly emphasis parsing.
    — [GitHub releases page](https://github.com/facebook/lexical/releases), [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- v0.51.0 notes: "This is a big step towards Lexical 1.0, the next few releases are expected to be focused on moving everything (including docs and examples) to the latest Extension and `$config` APIs and removing deprecated functionality." `LexicalComposer` is deprecated in favour of `LexicalExtensionComposer` and "is expected to be removed in a future major". — [v0.51.0 release notes](https://github.com/facebook/lexical/releases/tag/v0.51.0)
- Recent commit authorship (commits since 2026-09-09, GitHub API, first 100-per-page pages): zurfyx 192, etrepum 49, potatowagon 48, dependabot 35, mayrang 27, SamChou19815 20, vjeux 14, rinarakaki 8. — [GitHub commits API](https://api.github.com/repos/facebook/lexical/commits?since=2026-09-09T00:00:00Z)
- Repo stats via API: 24,085 stars, MIT license, not archived, last push 2026-12-09, 394 open issues (excluding PRs). — [GitHub repo API](https://api.github.com/repos/facebook/lexical)
- v0.47 release notes explicitly thank a non-core contributor (@mayrang) "plowing through IME, accessibility, and other input related issues" — i.e. IME work is partly community-driven. — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- Weekly npm downloads (week 2026-12-01 to 12-07): `lexical` 10.5M, `@lexical/react` 9.1M, `@tiptap/react` 34.5M. — [npm downloads API: lexical](https://api.npmjs.org/downloads/point/last-week/lexical), [@lexical/react](https://api.npmjs.org/downloads/point/last-week/@lexical/react), [@tiptap/react](https://api.npmjs.org/downloads/point/last-week/@tiptap/react)
- A Liveblocks comparison (2025, vendor-authored, older) says Lexical "hasn't received a 1.0 release" and "needs more time to mature" before they would recommend it over Tiptap. — [Liveblocks: which rich text editor framework](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)
- A maintainer (etrepum) answered a large-docs request saying "I don't think something like this makes sense in lexical" and asked for realistic profiled repros, which shows the maintainers' stance: improve the reconciler, no multi-editor chunking. — [issue #8743](https://github.com/meta/lexical/issues/8743)

### Inferences

- Pin exact versions (not `^0.x`) and budget a migration PR for each monthly minor; 7 of the last 8 minors (0.47, 0.49, 0.50, 0.51, 0.52, 0.53, 0.54; only 0.48 listed none) carry breaking-change notes. This is an inference from the notes; each is usually small.
- Starting new code on `LexicalComposer` is starting on a deprecated API. A new composer should start on `LexicalExtensionComposer` / `defineExtension` (see Section 2), which is also where the docs are moving.
- Bus-factor: the active core is small (about 5 people in 90 days). I did not verify who is employed by Meta, so I cannot say how much of the work is paid Meta time versus community. The `facebook/` to `meta/` org rename and the fact that Lexical "www" builds are still maintained in-tree for Meta suggest Meta still depends on it internally (v0.51 notes: "the CommonJS build remains in-tree only for Meta's www"), which lowers abandonment risk. That is an inference.
- Collaboration (`@lexical/yjs`, new `@lexical/y`) is irrelevant for a single-user composer. `yjs` is an optional peer of `@lexical/react` (`peerDependenciesMeta.yjs.optional = true`), but `@lexical/react` still has `@lexical/yjs` as a regular dependency (checked in its 0.54.0 package.json), so it is installed but need not be imported/bundled. Many open issues are `[lexical-y]` collab bugs (e.g. #9599, #9670, #9681), which can be ignored for this use case.

### Gaps

- I could not determine how many of the core maintainers are Meta employees, or any Meta statement of long-term commitment or a 1.0 date.
- GitHub contributor stats were limited to the 100/page commits window; "bus factor" is approximate.

---

## 2. React 19 compatibility, architecture (nodes, decorator nodes, plugins/extensions, editor state), package choices

### Takeaway

`@lexical/react` 0.54.0 declares `react >=18` and the docs say there are no known StrictMode issues "when hooks are used correctly"; React 19 is supported in practice. The architecture is an immutable EditorState of nodes, mutated only inside `editor.update()`, with decorator nodes rendering React via portals. For a plain-text prompt composer the relevant packages are `lexical`, `@lexical/react`, `@lexical/plain-text`, `@lexical/history`, `@lexical/utils`, optionally `@lexical/clipboard`/`@lexical/markdown`/code highlighters.

### Cited Findings

- `@lexical/react@0.54.0` peerDependencies: `react >=18.x`, `react-dom >=18.x`, `yjs >=13.5.37` (optional), `typescript >=5.2` (optional). — [npm registry: @lexical/react/latest](https://registry.npmjs.org/@lexical/react/latest)
- v0.47 dropped React 17: "If you are already on React 18 or 19, no changes are required." — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- Official FAQ: "When hooks are used correctly, there are no known issues with React StrictMode and Lexical." In React 19 `useMemo` results are cached across StrictMode re-renders, so one editor serves both renders; `initialConfig` is read only on the first render; listeners fire only on state changes. — [Lexical React FAQ](https://lexical.dev/docs/react/faq)
- Legacy plugin set documented: `PlainTextPlugin`, `RichTextPlugin`, `ContentEditable` (passed as prop), `HistoryPlugin`, `OnChangePlugin` (`ignoreHistoryMergeTagChange` defaults to true, `ignoreSelectionChange` defaults to false), `MarkdownShortcutPlugin`, `TypeaheadMenuPlugin`. Docs recommend the extension equivalents where they exist (`PlainTextExtension`, `HistoryExtension`). — [Lexical React plugins docs](https://lexical.dev/docs/react/plugins)
- New API direction: `LexicalExtensionComposer` takes a root extension built with `defineExtension`, with `configExtension(ReactExtension, {decorators: [...]})` etc.; migration from `LexicalComposer` is "two things": convert `initialConfig` to an extension and swap the wrapper. — [Lexical extensions: React](https://lexical.dev/docs/extensions/react), [Migration guide](https://lexical.dev/docs/extensions/migration)
- Nodes: custom nodes use `$config()` with `this.config('type', {extends: ..., stateConfigs: [...]})`; NodeState (`createState`, `$getState`, `$setState`) holds serializable per-node data. — Context7 `/websites/lexical_dev`, [Lexical nodes concept](https://lexical.dev/docs/concepts/nodes)
- Decorator nodes: `createDOM()` creates a host element Lexical reconciles; `decorate()` output is rendered into that host by the framework integration; in React this is `createPortal(decorate(), host)`; `updateDOM()` returning `false` keeps the host in place; `DecoratorNode` is inline by default; store only serializable data (no React elements/functions/Map/Set); keep transient UI state inside the component, not the node; implement `exportDOM()` for copy/paste outside Lexical. — [Lexical decorators concept](https://lexical.dev/docs/concepts/decorators)
- Source: the legacy React decorator path (`useReactDecorators`) subscribes via `useSyncExternalStore(editor.registerDecoratorListener, editor.getDecorators)` and builds a `createPortal(<ErrorBoundary><Suspense>{decorators[key]}</Suspense></ErrorBoundary>, element, key)` for every decorator on each snapshot change. — [lexical-react/src/shared/useReactDecorators.tsx @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-react/src/shared/useReactDecorators.tsx) (read from npm tarball)
- Editor state is immutable and read/written only through `editor.update()` / `editor.read()` (docs and test guide describe `editor.update`/`editor.read`). — [Lexical testing guide](https://lexical.dev/docs/testing)
- Package unpacked sizes at 0.54.0: lexical 4.19 MB, @lexical/react 0.93 MB, rich-text 0.26 MB, plain-text 32 KB, markdown 0.53 MB, code 10.5 KB, history 76 KB, clipboard 166 KB, utils 185 KB, selection 142 KB, link 211 KB, list 356 KB, extension 745 KB, mdast 934 KB. — [npm registry](https://registry.npmjs.org/lexical/0.54.0) (each package `/latest`)
- Package layout detail: `@lexical/react` depends on (not peer) `@lexical/yjs`, `table`, `list`, `link`, `mark`, `hashtag`, `markdown`, `overflow`, `devtools-core`, `@floating-ui/react`, etc. — [npm: @lexical/react/latest](https://registry.npmjs.org/@lexical/react/latest) (dependency list checked in the installed package.json)
- `@lexical/code` is now a thin (10 KB) package; highlighters are separate `@lexical/code-shiki` and `@lexical/code-prism`; `@lexical/code-core` holds `CodeNode`. v0.51 removed Prism re-exports from `@lexical/code`. — [npm: @lexical/code-shiki](https://registry.npmjs.org/@lexical/code-shiki/latest), [npm: @lexical/code-prism](https://registry.npmjs.org/@lexical/code-prism/latest), [v0.51 notes](https://github.com/facebook/lexical/releases/tag/v0.51.0)

### Inferences

- React 19 works but "supported" status is only declared via `>=18` peers; I found no dedicated React-19 migration doc and no React-19-specific bug list. The one React-concurrency bug found is #9875 (Typeahead anchor appended during render, leaks a `role="listbox"` div on discarded renders/Suspense; reproduced with React 19) and #9976 (menu opened in `startTransition`, laggy when the host app is busy) — both are relevant if the composer sits inside a heavy React tree. See Section 3.
- Effect-TS integration: Lexical's imperative `editor.update`/listener model fits `Effect.acquireRelease`-style registration (registerX returns a cleanup function). That is my inference; I found no Effect-specific sources.

### Gaps

- No official statement about React Compiler or React 19 `use`/Actions compatibility with Lexical was found.
- I did not test the extension API (`LexicalExtensionComposer`) in a running app; maturity of `@lexical/extension` (745 KB unpacked) vs legacy plugins for a plain-text editor is unverified beyond docs/release notes.

---

## 3. Typeahead, mentions and slash menus

### Takeaway

`LexicalTypeaheadMenuPlugin` (`@lexical/react`) is the official building block: it watches text before the caret, runs a `triggerFn`, reports a query, and renders your menu in a portal. It is serviceable for `@file`/`/command` but has several open issues: it only matches inside a plain simple TextNode, it opens via `startTransition`, and its anchor is appended during render.

### Cited Findings

- Documented API: `triggerFn`, `options`, `onQueryChange`, `onSelectOption(option, textNode, closeMenu)`, `menuRenderFn(anchorRef, {options, selectedIndex, selectOptionAndCleanUp})`; helper `useBasicTypeaheadTriggerMatch(trigger, {minLength=1, maxLength=75, allowWhitespace=false, punctuation})` matches when the trigger is preceded by whitespace, `(`, or line start. The docs example replaces the text node with a mention node: `textNode.replace($createMentionNode(option.name))`. — Context7 `/websites/lexical_dev`, [Lexical React plugins](https://lexical.dev/docs/react/plugins), [useBasicTypeaheadTriggerMatch API](https://lexical.dev/docs/api/modules/lexical_react_LexicalTypeaheadMenuPluginUtils)
- Source: `getTextUpToAnchor` returns `null` unless the selection anchor is a text node whose `isSimpleText()` is true (type `'text'` and mode 0). The text passed to `triggerFn` is only the text of that single TextNode up to the caret. The update listener calls `openTypeahead` inside `startTransition(...)`. It closes the menu unless `editor.isComposing()`. — [LexicalTypeaheadMenuPlugin.tsx @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-react/src/LexicalTypeaheadMenuPlugin.tsx) (read from npm tarball)
- Open issue #6269 (2024-06, still open, last activity 2026-08): custom TextNode subclasses are excluded from typeahead because of `isSimpleText()`; overriding it causes text-normalization problems; maintainers have not decided on a fix. — [issue #6269](https://github.com/meta/lexical/issues/6269)
- Open issue #9976 (2026-11-24): the plugin opens the menu in `startTransition`; in a large document where the host app keeps rendering, reporter measured a median 12 s from the trigger key to the menu versus 1.3 s as a normal update; they keep a forked copy of the plugin. Related #9332 and #9953 fix "rendered `resolution` lags the editor" bugs with the same cause. — [issue #9976](https://github.com/meta/lexical/issues/9976)
- Open issue #9875 (2026-11-11): `useMenuAnchorRef` appends the anchor `div role="listbox"` during render, leaking one per discarded render (Suspense/transition) — repro on React 19 + Lexical 0.53. — [issue #9875](https://github.com/meta/lexical/issues/9875)
- Open issue #6277: mentions menu "auto hides" when the composer is in a scrollable area. #4296: `selectedIndex` jumps to the item under the mouse cursor when navigating with arrow keys. #5691: no way to set match order across multiple typeaheads. #6314: typeahead does not work with the code-highlight plugin. — [#6277](https://github.com/meta/lexical/issues/6277), [#4296](https://github.com/meta/lexical/issues/4296), [#5691](https://github.com/meta/lexical/issues/5691), [#6314](https://github.com/meta/lexical/issues/6314) (titles/labels from the GitHub issues API)
- Third-party: `lexical-beautiful-mentions` offers multiple triggers, async `onSearch`, programmatic insert, node overrides; limitations: conversion utils only work for mentions without spaces, "Clipboard support for mentions requires `RichTextPlugin`". npm shows latest 0.1.48, last modified 2025-08-17, peer deps `lexical >=0.11.0`, `react >=17.x`; 192k weekly downloads. — [lexical-beautiful-mentions on GitHub](https://github.com/sodenn/lexical-beautiful-mentions), [npm registry](https://registry.npmjs.org/lexical-beautiful-mentions), [downloads API](https://api.npmjs.org/downloads/point/last-week/lexical-beautiful-mentions)
- LobeHub's `@lobehub/editor` is a Lexical-based editor with a Mention plugin (`INSERT_MENTION_COMMAND`), a Slash plugin ("/" and "@" menu, async search) and a `ChatInput` component aimed at AI chat. I did not verify its current API against the live repo. — [Lobe Editor docs](https://editor.lobehub.com/components/plugins/mention), [Slash plugin](https://editor.lobehub.com/components/plugins/slash)
- Issue #9949 (open, 2026-11): markdown shortcuts and typed triggers behave differently when text arrives multiple characters at once (dictation/predictive text/text replacement): `registerMarkdownShortcuts` returns early when the anchor moved by more than one character unless the update carries `COMPOSITION_END_TAG`. This affects markdown shortcuts; typeahead trigger matching reads the whole text before the caret so it is not directly affected, but custom keystroke-based triggers would be. — [issue #9949](https://github.com/meta/lexical/issues/9949)

### Inferences

- A `/` slash menu that must only open at the very start of the message needs a custom `triggerFn`. `triggerFn(text, editor)` receives the editor, so it can check inside `editor.read` that the anchor TextNode is the first child of the first paragraph and offset 0. This is my inference from the signature seen in the source (`triggerFn(text, editor)`), not an officially documented recipe.
- File-path autocomplete (`@src/comp...`) fits the default matcher only if the path characters are not in the `punctuation` set; the default `PUNCTUATION` set includes `.,+*?$@|#{}()^\-\[\]\\/!%'"~=<>_:;` (from the Lexical source, per my memory of `LexicalMenu.tsx` — not re-verified here), so `/`, `.`, `-`, `_` in paths will likely need a custom `triggerFn`/regex. Verify before relying on it.
- If chips are implemented as TextNode subclasses (token/segmented mode), typeahead continues to work for the text typed after the chip because the new text typed after a chip lives in a fresh simple TextNode; the #6269 limitation bites only when the caret is inside a custom TextNode (e.g. hashtag-like entities). Inference.
- Because #9976/#9875 both stem from React transitions/render purity, a composer inside a heavy React tree (agent chat transcript re-rendering during streaming) is exactly the scenario that can bite. Forking/wrapping `LexicalMenu` is a realistic need.

### Gaps

- No official slash-command recipe in the docs; only `@` mention example.
- I did not verify the exact `PUNCTUATION` constant in 0.54.

---

## 4. Plain text + chips pattern, serialization to plain text/markdown, cursor/token mapping

### Takeaway

Two viable chip models: (A) inline `DecoratorNode` (React chip, atomic, `getTextContent()` you define) or (B) `TextNode` in `token`/`segmented` mode (text is real text; atomic delete). Plain-text mode has known decorator problems (arrow-key navigation, clipboard), so B or a RichText-based "plain" setup deserves strong consideration. Serialization to string is easy (`getTextContent`) but block elements join with `"\n\n"`, so use a single paragraph with LineBreak nodes.

### Cited Findings

- Source: `ElementNode.getTextContent()` concatenates children's text and inserts `DOUBLE_LINE_BREAK` between consecutive non-inline element children. A `DecoratorNode` uses the base `LexicalNode.getTextContent()` (empty unless overridden). — [LexicalElementNode.ts @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical/src/nodes/LexicalElementNode.ts) (read from npm tarball); docs say to override `getTextContent` "for custom nodes that should have a representation in plain text format (for copy + paste, for example)" — [LexicalNode API](https://lexical.dev/docs/api/classes/lexical.LexicalNode)
- Source: `@lexical/plain-text` copy handler writes `text/plain` from `selection.getTextContent()`; paste uses `$insertDataTransferForPlainText`; paste/cut get their own history entries via `PASTE_TAG`/`CUT_TAG`; the plugin also registers DROP and DRAGSTART handlers and KEY_ARROW_LEFT/RIGHT, Enter→`INSERT_LINE_BREAK_COMMAND`. — [lexical-plain-text/src/index.ts @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-plain-text/src/index.ts) (read from npm tarball)
- Open bug #4214 (2023-03, active until 2026-09) and duplicate #9282: inline DecoratorNodes behave differently under PlainTextPlugin versus RichTextPlugin: after selecting a decorator, arrow-key selection state is lost; in #9282 "an arrow key on a node-selected decorator sends what is typed next to the top of the document". Maintainer etrepum "questioned whether decorators are expected to work well in plain text at all". A user forked PlainTextPlugin to reuse rich-text arrow handlers and rich-text paste. PR #9286 is open. — [issue #4214](https://github.com/meta/lexical/issues/4214), [issue #9282](https://github.com/meta/lexical/issues/9282)
- v0.47 notes describe "a segmented `TextNode` (e.g. a mention)" as a supported pattern and fixed IME composition inside such a node (the node temporarily switches to `normal` mode during composition, keeping its DOM element). — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- `lexical-beautiful-mentions`: "Clipboard support for mentions requires `RichTextPlugin`" (i.e. it does not copy/paste its mentions under PlainTextPlugin). — [GitHub README](https://github.com/sodenn/lexical-beautiful-mentions)
- Decorator nodes: `isIsolated()` exists but per the maintainer "doesn't work" for the PM-style isolating behaviour requested in #4837. — [issue #4837](https://github.com/meta/lexical/issues/4837)
- Android: backspace on inline images and "mention deleting one by one" bugs (#5042, #5687) are open/stale. — [#5042](https://github.com/meta/lexical/issues/5042), [#5687](https://github.com/meta/lexical/issues/5687) (titles from the issues API)
- Open #3761: some keyboard shortcuts do not work in inputs inside DecoratorNodes; #3748: decorator-block selection quirks; #7618: triple-click does not select all text in a node if followed by a DecoratorBlockNode. — [#3761](https://github.com/meta/lexical/issues/3761), [#3748](https://github.com/meta/lexical/issues/3748), [#7618](https://github.com/meta/lexical/issues/7618)
- v0.47 fixed several decorator-adjacent navigation bugs ("ArrowUp/Down no longer skip block decorators", block cursor between decorators and shadow roots). — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- Markdown serialization: `@lexical/markdown` provides `$convertToMarkdownString` / `$convertFromMarkdownString` with transformers (custom transformers possible); an experimental `@lexical/mdast` (micromark-based) alternative exists, with `@lexical/markdown` "the supported default for production apps". `$generateNodesFromMarkdownString` added in 0.47. — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- Async-state pattern recommended by maintainers for nodes like uploading images: store an ID on the node and resolve URL/state at runtime in the React component (instead of mutating node state after upload) because async updates pollute undo history. — [issue #4171 comments](https://github.com/meta/lexical/issues/4171)

### Inferences

- Token-accurate offset mapping (selection ↔ prompt string): Lexical has no built-in "selection → offset in serialized string" API that I found. With an inline decorator chip, you must define `getTextContent()` to return the exact serialized token (e.g. `@src/foo.ts`) and walk the tree (or use `$getSelection().anchor` + `getTextContent` of preceding siblings) to compute offsets. With a TextNode token chip, offsets are the text lengths and the mapping is nearly direct. That favours model B for "token-accurate cursor mapping". Both are inferences from the API; I found no Lexical doc describing this mapping.
- The combination "PlainTextPlugin + inline DecoratorNode chips" is the exact configuration with the known unresolved arrow-key bug (#4214/#9282) and with weaker copy/paste (plain-text paste ignores Lexical JSON clipboard in favour of text/plain). Using `RichTextPlugin` with block/format commands disabled, or `registerRichText`-style handlers, would sidestep it, at the cost of rich-text keyboard shortcuts you must disable. That is an inference from the issue discussion (a user's fork did precisely this).
- Newlines: build content as a single `ParagraphNode` with `LineBreakNode`s (what Enter does under plain-text) so that `getTextContent()` yields `\n`, not `\n\n`.

### Gaps

- No source showing a production coding-agent composer built on Lexical with inline decorator chips in plain-text mode (LobeHub's is the closest, with unverified details).
- I did not verify TextNode `token` vs `segmented` mode semantics from current docs (the `TextNode` API page returned 404); my understanding that `token` deletes as a unit and `segmented` deletes by word segment comes from prior knowledge and is not cited here.

---

## 5. Markdown shortcuts and syntax highlighting

### Takeaway

`MarkdownShortcutPlugin` converts typed markdown into rich nodes (headings, lists, bold...) — i.e. it is a WYSIWYG-conversion feature, not "keep the literal markdown source and highlight it". For a prompt composer that sends literal markdown to an agent you probably do not want it. Code-block highlighting exists (Shiki/Prism) but applies to `CodeNode`s, not to highlighting literal markdown/syntax in a plain-text editor.

### Cited Findings

- `MarkdownShortcutPlugin` "adds markdown-style shortcuts for headings, lists, code blocks, quotes, links, and inline styles (bold, italic, strikethrough)"; no extension equivalent was listed in the docs page. — [Lexical React plugins](https://lexical.dev/docs/react/plugins)
- #9949 (open): shortcuts do not fire for multi-character insertions (dictation, predictive text, text replacement) because of an early return in `registerMarkdownShortcuts`. — [issue #9949](https://github.com/meta/lexical/issues/9949)
- 0.54.0: Markdown import now defaults to CJK-friendly emphasis parsing (listed as a breaking change). — [GitHub releases](https://github.com/facebook/lexical/releases)
- `@lexical/code` is 10.5 KB; highlighting is in `@lexical/code-shiki` (63 KB unpacked, "uses shikijs engine") and `@lexical/code-prism` (72 KB). — [npm: code-shiki](https://registry.npmjs.org/@lexical/code-shiki/latest), [npm: code-prism](https://registry.npmjs.org/@lexical/code-prism/latest)
- Open #6314: "LexicalTypeaheadMenuPlugin not works with CodeHighlightPlugin". Open #5569: pasting code from VS Code in Safari generates multiple code blocks. — [#6314](https://github.com/meta/lexical/issues/6314), [#5569](https://github.com/meta/lexical/issues/5569)
- Lexical lacks "pure decorations" (ProseMirror-style non-document styling): its decorator nodes "mutate the document" (Liveblocks, 2025, vendor-authored). — [Liveblocks comparison](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025)

### Inferences

- For "highlight markdown/slash-command/path syntax while keeping literal text", Lexical's approach would be TextNode transforms that split text into styled TextNode subclasses (like `CodeHighlightNode`) — which changes the node tree on every edit and can fight IME and typeahead (#6269). A ProseMirror/CodeMirror decoration model is structurally a better match for this; for Lexical it is extra custom work and a risk area. This is an inference from the architecture (no pure decorations) rather than a measured claim.
- Fenced code inside prompts: could be handled by a `CodeNode` + Shiki, but that turns the prompt into a rich document; serialization back to fenced markdown goes through `@lexical/markdown` transformers.

### Gaps

- No evidence found of a Lexical-based composer that highlights literal markdown inline in a plain-text editor.

---

## 6. Paste and drop handling (text, files, images)

### Takeaway

Core plain-text handlers exist for paste/cut/copy/drop; file/image drop needs your own `DROP_COMMAND`/`PASTE_COMMAND` handler at higher priority. Images are a node you build yourself (playground has an ImageNode), with async-upload history caveats.

### Cited Findings

- `@lexical/plain-text` registers handlers for `PASTE_COMMAND`, `CUT_COMMAND`, `COPY_COMMAND`, `DROP_COMMAND` and `DRAGSTART_COMMAND` at `COMMAND_PRIORITY_EDITOR`; paste inserts the `DataTransfer` as plain text, with `PASTE_TAG` making the paste its own undo entry (#8609). — [lexical-plain-text/src/index.ts @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-plain-text/src/index.ts) (read from npm tarball)
- Commands are prioritised so app code can intercept with a higher priority (`COMMAND_PRIORITY_*`) — evident from the registration API in the source above; [Commands docs](https://lexical.dev/docs/concepts/commands).
- Open #9900: "Allow paste command when a node is selected via NodeSelection" (enhancement) — pasting while a chip/decorator is node-selected is not handled. — [issue #9900](https://github.com/meta/lexical/issues/9900) (title from issues API)
- Open #7251: pasting from clipboard on mobile behaves differently from menu paste; #9151: pasting disjoint `<pre>` into a code block loses content; #5569: VS Code paste into Safari creates multiple code blocks; #4177: image paste ignores caret position. — [#7251](https://github.com/meta/lexical/issues/7251), [#9151](https://github.com/meta/lexical/issues/9151), [#5569](https://github.com/meta/lexical/issues/5569), [#4177](https://github.com/meta/lexical/issues/4177) (titles from issues API)
- #9245 (open): "Convert pasted plain-text Markdown using the markdown transformers" is a feature request, i.e. not built in. — [issue #9245](https://github.com/meta/lexical/issues/9245) (title from issues API)
- Perf: pasting 20,000 identical paragraphs takes about 4 s on Chrome/M4 (copy and cut also slow; deletion is fast) per a community comment in #8743. — [issue #8743 comments](https://github.com/meta/lexical/issues/8743)
- `@lexical/clipboard` is 166 KB unpacked; Lexical JSON clipboard payload format changed in 0.50 (`excludeFromCopy`). — [npm: @lexical/clipboard](https://registry.npmjs.org/@lexical/clipboard/latest), [GitHub releases](https://github.com/facebook/lexical/releases)

### Inferences

- A coding-agent composer typically needs: pasted large text blocks collapsed into a chip ("pasted 400 lines"), image paste → attachment, file drop → path chip. All of these must be built in custom `PASTE_COMMAND`/`DROP_COMMAND` handlers; Lexical gives the hook points but no component. Effort is moderate and well-defined (see Section 13).
- Pasting very large text (e.g., 1 MB logs) goes through node creation per line; the 20,000-paragraph/4 s data point suggests tens of thousands of lines could stall the UI. Mitigate by collapsing large pastes into a single attachment chip before inserting nodes. Inference.

### Gaps

- No Tauri-specific drag/drop (native file drop events come from Tauri, not DOM) information was found; that is a Tauri-level concern.

---

## 7. IME/composition and cross-browser (WebKit/WKWebView, WebView2, WebKitGTK)

### Takeaway

Lexical treats IME as a first-class, actively fixed area (many fixes in 0.47, mobile fixes in 0.52) and its E2E tests run on Chromium, Firefox and WebKit, but long-lived IME/Safari bugs remain open, and I found no evidence about WKWebView-in-Tauri, WebView2 or WebKitGTK specifically.

### Cited Findings

- Lexical e2e tests (Playwright) drive the playground in Chromium, Firefox and WebKit; browser-mode unit tests (vitest + Playwright) can run IME composition in Chromium or Firefox. — [Lexical testing guide](https://lexical.dev/docs/testing)
- v0.47: "a long list of IME/composition, selection, and navigation fixes", including preventing text duplication on iOS Safari when formatting during composition, Android Chrome ZWSP and speech-to-text deduplication, per-editor `InputState` instead of module globals. — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0)
- v0.52 was "an ad-hoc release targeting a few fixes to mobile text input"; `SELECTION_CHANGE_COMMAND` now runs before DOM reconciliation. — [v0.52.0 notes](https://github.com/facebook/lexical/releases/tag/v0.52.0)
- Open composition-labelled issues: #4753 Cursor positioning during composition in specific fonts with composite languages like Korean (active 2026-12-01); #6940 iOS dictation deletes words; #6377 CJK composition broken in Android Firefox. — [#4753](https://github.com/meta/lexical/issues/4753), [#6940](https://github.com/meta/lexical/issues/6940), [#6377](https://github.com/meta/lexical/issues/6377)
- Open Safari-labelled issues: #7106 extra empty selection area on Safari; #5569 VS Code paste creates multiple code blocks in Safari; #6108 cursor bigger than text in Safari. — [#7106](https://github.com/meta/lexical/issues/7106), [#5569](https://github.com/meta/lexical/issues/5569), [#6108](https://github.com/meta/lexical/issues/6108) (titles from issues API)
- Lexical PR #8154 addresses selected text not being deleted after IME input on macOS Safari (root cause: Safari fires `compositionend` before `keydown`). — [PR #8154 via search result](https://github-users.yhajoa.workers.dev/facebook/lexical/pull/8154) (secondary mirror; I did not open the PR itself)
- Safari and long lines: issue #5683 "Slow Performance in Safari with Large Character Counts" (typing lag with very long lines, still reproducible in 0.37); maintainer: "Safari doesn't handle wrapping long lines well, if you don't use extremely long lines then there will be less of a problem." — [issue #5683](https://github.com/meta/lexical/issues/5683)
- Tauri/WKWebView: the only Lexical issue mentioning Tauri that I found is #9065 (open): "can't scroll on block dragging in macOS webview (tauri)", reported against the Lexical Playground's draggable-block feature in Lexical 0.49 / Tauri CLI 2.11.4; related to #7111 (editor does not scroll while dragging a block). It is about block dragging, not typing. — [issue #9065](https://github.com/meta/lexical/issues/9065), [issue #7111](https://github.com/meta/lexical/issues/7111)
- WebKit engine bugs relevant to contenteditable with non-editable islands (which is what an inline decorator is): WebKit bug 226091 (cursor disappears when moved across a `contenteditable=false` region in an editable element on iOS Safari), bug 327674 (stale caret after `Selection.collapse()`), bug 304068 (dead-key composition abort gives empty `event.data`). — [WebKit 226091](https://bugs.webkit.org/show_bug.cgi?id=226091), [327674](https://bugs.webkit.org/show_bug.cgi?id=327674), [304068](https://bugs.webkit.org/show_bug.cgi?id=304068) (surfaced in a search; I did not open each page)
- Source: decorator hosts are set `contentEditable = 'false'` by the reconciler, and `$reconcileDecoratorBoundaryAnchors` is applied to block elements. — [LexicalReconciler.ts @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical/src/LexicalReconciler.ts) (read from npm tarball)

### Inferences

- WebView2 is Chromium-based, so it is behaviourally closest to Lexical's primary target (Chrome). WKWebView (macOS) is Safari-engine and WebKitGTK is a different WebKit port with older engine versions in distros; Playwright's WebKit build is the closest CI proxy but is not identical to either. Lexical's WebKit e2e coverage is therefore supportive evidence, not proof. No source tested these three Tauri webviews with Lexical.
- Inline non-editable decorator chips are the pattern most exposed to WebKit caret bugs (e.g. 226091); TextNode-based chips avoid `contenteditable=false` islands entirely. This is inference from the WebKit bug titles, not tested.
- Plan for a spike test matrix: macOS WKWebView (Tauri), Windows WebView2, Linux WebKitGTK, plus VS Code webview (Electron/Chromium), covering Korean/Japanese/Chinese IME, dead keys, caret across chips, and paste.

### Gaps

- No reports or tests of Lexical on WebKitGTK or WebView2 specifically.
- I did not examine which WebKit bug IDs Lexical works around in `LexicalEvents`/`LexicalUtils` for current Safari versions.

---

## 8. Performance and scalability — why implementations "didn't scale well"

### Takeaway

Lexical's core is fast (a contributor benchmark shows about 0.7 s for 107k nodes), and decorator re-rendering is gated on dirty nodes. The reported scale failures are almost always at the app layer: expensive import/serialization, per-keystroke `onChange` work, React decorator trees re-rendering, Yjs overhead, transitions starving the typeahead menu, and very long single lines on Safari. For a prompt composer the realistic risk is "many chips + React re-render + serialization on every update + large pastes" rather than raw document size.

### Cited Findings

- Contributor benchmark in real Chromium (comment in #8743 by @mayrang, not an official benchmark): 107k nodes (about 1000 pages incl. table-like shadow roots and decorator nodes): EditorState construction 146 ms; + Reconciler 211 ms; + transforms + history 225 ms; browser reflow 269 ms; `$generateNodesFromDOM` of 3.8 MB HTML 300 ms. Core tops out around 700 ms, "so ~97% of the 28 s is outside the core". Caveat given in the comment: their transforms are lightweight; heavy per-node transforms multiply across dirty nodes. — [issue #8743](https://github.com/meta/lexical/issues/8743)
- Same thread: the reporter's 30 MB / 100+ page doc took about 28 s to import plus 30–40 s unresponsive; maintainer: default `importDOM` "is not performant"; use `DOMImportExtension` or roll custom serialization; "all of the flexibility is not great for performance"; Yjs/CRDT adds overhead; "the only correct way to make things better is to start with an actual use case, profile". — [issue #8743](https://github.com/meta/lexical/issues/8743)
- Same thread: pasting 20,000 identical paragraphs takes about 4 s; copy and cut are also slow; deletion is fast. — [issue #8743](https://github.com/meta/lexical/issues/8743)
- #5139 (open): selecting and deleting 20,000 custom TextNodes took "dozens of times" longer than built-in nodes (2023, Lexical 0.12). — [issue #5139](https://github.com/meta/lexical/issues/5139)
- Source: in the reconciler, `decorate()` is called only when a decorator node is reconciled (dirty node or dirty parent path), and the result goes through `reconcileDecorator`, which skips the update if `currentDecorators[key] === decorator` (identity check) when no pending map exists; otherwise it clones the whole decorators map (`Object.assign({}, current)`), O(N). After reconciliation, if a pending map exists the editor fires `decorator` listeners. — [LexicalReconciler.ts](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical/src/LexicalReconciler.ts), [LexicalUtils.ts `cloneDecorators`](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical/src/LexicalUtils.ts), [LexicalUpdates.ts](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical/src/LexicalUpdates.ts) (read from npm tarball)
- Source: the React integration's `useReactDecorators` re-creates a portal element (with a fresh `ErrorBoundary` + `Suspense` wrapper) for every decorator key on each decorator-map change, but passes the same underlying `decorators[key]` element object. — [useReactDecorators.tsx @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-react/src/shared/useReactDecorators.tsx)
- `OnChangePlugin` fires on every editor update (`ignoreSelectionChange` defaults to false, so selection changes also fire it). — [Lexical React plugins](https://lexical.dev/docs/react/plugins)
- Update-listener / update batching: a third-party mirror of Lexical's performance guide advises batching mutations into one `editor.update()`, memoizing plugins and narrowing update listeners. It is a secondary source (the mirror URL now returns HTTP 410, so I could not re-verify the page). — [mintlify mirror, via search snippet](https://mintlify.com/facebook/lexical/advanced/performance)
- #9976: with a busy host React tree the typeahead menu opened (via transition) a median 12 s after the trigger keypress vs 1.3 s as a normal update. — [issue #9976](https://github.com/meta/lexical/issues/9976)
- Safari: lag with very long lines (#5683, still reproducible in 0.37, maintainer attributes to Safari's line wrapping). — [issue #5683](https://github.com/meta/lexical/issues/5683)
- Maintainer position: virtualization would be a reconciler improvement; no multi-editor chunking. — [issue #8743](https://github.com/meta/lexical/issues/8743)
- A Lexical decorator bug (still open): decorator content not rendered on subsequent renders if the editor is behind Suspense (#5549). — [issue #5549](https://github.com/meta/lexical/issues/5549)
- Cross-editor generic advice (not Lexical-specific): do not store serialized content in React state on every keystroke; debounce serialization. — search results synthesising Tiptap/Slate guidance, e.g. [Tiptap performance guide](https://tiptap.dev/docs/guides/performance)

### Inferences

- The reasons a Lexical-based composer would "not scale well" in a coding-agent app, ranked by likelihood from the evidence above (inference, not a verified diagnosis of the removed implementation):
  1. Per-update work in `OnChangePlugin`/update listeners: serializing `editorState.toJSON()` or `getTextContent()` and pushing it into React/Effect state each keystroke (and on selection changes unless `ignoreSelectionChange` is set), re-rendering the surrounding app (a big transcript).
  2. Controlled-value sync loops: writing external state back via `editor.update` causes another update → listener → state set. Lexical has no "controlled" mode (`initialConfig`/`editorState` is read once, per the FAQ), so two-way sync is hand-rolled.
  3. Decorator chips whose `decorate()` returns a new React element every time (or components subscribing to Effect atoms/context) so each dirty reconcile cascades; each decorator is also a React portal subtree. With 100s of chips, every decorator-map change rebuilds N portal elements.
  4. Text-entity transforms (mention/path/URL detection) running on every dirty TextNode.
  5. Large pastes creating tens of thousands of nodes (4 s per 20k lines).
  6. React transitions deprioritising the typeahead (#9976) when the host tree is busy streaming agent output.
  7. Safari/WKWebView long-line wrapping (#5683).
- Mitigations: keep the editor outside the hot React tree (separate subtree/memoized boundary); subscribe to updates with `registerUpdateListener` and read `dirtyElements`/`tags` instead of serializing every time; debounce draft persistence; make `decorate()` return a stable element or `React.memo` component keyed on node key + NodeState; keep chip state in NodeState, not React state; collapse big pastes into attachment chips; avoid per-node transforms; fork/wrap the typeahead menu to open outside `startTransition`.
- The core data suggests node counts in a prompt (a few thousand at most) are three orders of magnitude below the 107k-node benchmark; thus failures would come from per-update app work, not Lexical core. This is the strongest takeaway but remains an inference, since I could not see the removed implementation.

### Gaps

- No Lexical-specific benchmark for N inline decorator chips with React portals (e.g. 500 chips) was found. Searches returned no such report.
- The official `lexical.dev` site has no dedicated performance page that I could load; the Mintlify mirror returned HTTP 410 on fetch (snippets only).
- The 107k-node benchmark is a single contributor comment.

---

## 9. Undo/redo with decorators and async updates

### Takeaway

`@lexical/history` is an editor-state snapshot stack with merge heuristics; decorators snapshot fine because their data lives in nodes, but state outside nodes and async updates are not handled well. Paste/cut have their own history boundaries.

### Cited Findings

- `HistoryPlugin` wraps `@lexical/history` (76 KB unpacked); `OnChangePlugin` defaults `ignoreHistoryMergeTagChange` true. — [Lexical React plugins](https://lexical.dev/docs/react/plugins), [npm: @lexical/history](https://registry.npmjs.org/@lexical/history/latest)
- Plain-text paste/cut use `PASTE_TAG`/`CUT_TAG` as history boundaries (#8609 fix). — [lexical-plain-text/src/index.ts @0.54.0](https://github.com/meta/lexical/blob/v0.54.0/packages/lexical-plain-text/src/index.ts)
- #4171 (open since 2023): async updates produce unwanted history entries (e.g. undoing back to an image's "loading" state); `discrete: true` + `history-merge` only squash when no other updates intervened; maintainers' recommended pattern is storing an ID on the node and resolving state in the React component. — [issue #4171](https://github.com/meta/lexical/issues/4171)
- Selection restoration on undo of a node selection ("puts back a caret, not the node selection") is an open bug (#9572, `[lexical-y][lexical-history]`). — [issue #9572](https://github.com/meta/lexical/issues/9572) (title from issues API)
- Undo-related open bugs in the issue list are mostly collab (`[lexical-y]`) — irrelevant here.
- HMR: `HMRExtension` preserves editor state, selection and undo history across HMR. — [Lexical React FAQ](https://lexical.dev/docs/react/faq)

### Inferences

- For a composer where chips can be resolved asynchronously (file existence checks, image upload), keep status out of nodes (ID in node, status in external store) or tag updates `history-merge` so undo does not resurrect loading states.
- If the composer's draft is also persisted/restored (e.g. per session), create the editor with `createEmptyHistoryState` or clear history after restore to avoid "undo to empty".

### Gaps

- I did not test undo across chip insertion via typeahead (replace TextNode → chip) for correct merge granularity.

---

## 10. Bundle size

### Takeaway

My measurement: Lexical is not the "22 KB" figure quoted in older vendor comparisons. With esbuild production minification, core + plain-text + history is about 74 KB gzip; the full React plain-text composer with typeahead is about 82 KB gzip over a React baseline of 69 KB gzip. A markdown-capable rich-text build is about 107 KB gzip.

### Cited Findings

- My esbuild measurements (esbuild 0.28, `--bundle --minify --format=esm --conditions=production --define:process.env.NODE_ENV='"production"'`, installs of 0.54.0 packages, React 19): `lexical` core only (createEditor, `$getRoot`) 196 KB raw / 66 KB gzip; core + `@lexical/plain-text` 217 / 73 KB; core + plain-text + `@lexical/history` 221 / 74 KB; React app with `LexicalComposer` + `PlainTextPlugin` + `ContentEditable` + `HistoryPlugin` + `OnChangePlugin` + `LexicalTypeaheadMenuPlugin` + `react-dom` 470 / 151 KB (React-DOM alone: 223 / 69 KB, so Lexical+@lexical/react ≈ 82 KB gzip); `@lexical/markdown` + `@lexical/rich-text` 320 / 107 KB. — own measurement (reproducible: install `lexical@0.54.0 @lexical/react@0.54.0 ...`, bundle entries with esbuild)
- `lexical@0.54.0` has `sideEffects: false`, ESM-only, and ships `Lexical.prod.js` of 234 KB (raw) as the production entry. — [npm: lexical@0.54.0](https://registry.npmjs.org/lexical/0.54.0), package.json in the installed tarball
- A third-party vendor comparison (older, vendor-authored) claimed Lexical's core is about 22 KB gzipped vs 45 KB for Tiptap. The Liveblocks article says Lexical's core "is heavier" than Tiptap's and Slate's. — [vendor comparison via search summary](https://dev.to/eddyter/10-best-tiptap-alternatives-in-2026-honest-comparison-327), [Liveblocks](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025) — conflicting; my measurement agrees with "heavier"
- Core unpacked size jumped from about 1.1 MB (v0.20.0) to 4.19 MB (v0.54.0) (includes dev builds, types, Flow types, source). — [npm: lexical@0.20.0](https://registry.npmjs.org/lexical/0.20.0), [lexical@0.54.0](https://registry.npmjs.org/lexical/0.54.0)

### Inferences

- For a desktop Tauri app (local assets) and a VS Code webview (local), 75–150 KB gzip is a non-issue for download; parse/execute cost is minor. It matters mostly if the composer is lazy-loaded in a multi-page app.
- Core size appears to have grown ~3x as the extension/NodeState/DOM-slot machinery was added; further growth is plausible, so a size budget check in CI would be prudent. (Inference; I only compared two unpacked sizes, which also include other files.)

### Gaps

- I did not run bundlephobia/pkg-size; numbers are single-tool esbuild measurements, and tree-shaking behavior may differ under Vite/Rollup.

---

## 11. Testing story (jsdom / vitest)

### Takeaway

Lexical's own testing guidance matches the repo's `@effect/vitest` approach for logic (headless editor in jsdom) but says typing/IME/clipboard/selection behaviour needs a real browser (vitest browser mode or Playwright).

### Cited Findings

- Three tiers: jsdom unit tests with vitest (full suite about 20 s); vitest browser mode (Playwright-backed; Chromium or Firefox) for real input, IME composition, selection and clipboard; Playwright E2E in Chromium, Firefox and WebKit. — [Lexical testing guide](https://lexical.dev/docs/testing)
- jsdom works for node creation, transforms, serialization, command dispatch, extension config, non-text keyboard commands; text inserted via selection API or `CONTROLLED_TEXT_INSERTION_COMMAND` after a selection is set. jsdom does not implement `contentEditable` editing; synthetic typing, IME composition, mouse/arrow-driven selection and clipboard `DataTransfer` need a real browser. — [Lexical testing guide](https://lexical.dev/docs/testing)
- Build a test editor with `buildEditorFromExtensions`, read via `editor.update`/`editor.read`; `@lexical/fast-check` generates values from node serialization schemas. — [Lexical testing guide](https://lexical.dev/docs/testing)
- `@lexical/headless` (30 KB unpacked) exists for non-DOM editors. — [npm: @lexical/headless](https://registry.npmjs.org/@lexical/headless/latest)
- Bug #9875's repro runs Lexical + React 19 in Node with jsdom and a handful of global shims (`ResizeObserver`, `requestAnimationFrame`, etc.), i.e. the React plugin tree can be rendered in jsdom with polyfills. — [issue #9875](https://github.com/meta/lexical/issues/9875)

### Inferences

- A prompt composer can have most logic (serialization, chip nodes, token/offset mapping, transforms) covered by `it.effect` tests against `buildEditorFromExtensions` in jsdom, with a small number of browser-mode tests for typing, IME and typeahead. Test cost for typeahead + caret-mapping flows is higher than for a `<textarea>`.
- In this repo's conventions (CLAUDE.md), tests that render themed components wrap in `ThemeProvider`; nothing Lexical-specific blocks this.

### Gaps

- No guidance on testing under Tauri's WKWebView (e.g. via the repo's tauri-driver) was found.

---

## 12. Accessibility

### Takeaway

Lexical is investing in accessibility (new `@lexical/a11y` package, WCAG AA pass in the playground, default `aria-live` region), but the typeahead menu a11y has open bugs and a custom decorator chip must supply its own semantics.

### Cited Findings

- 0.47 added experimental `@lexical/a11y` (ARIA live regions, focus management, roving tab index, focus trap) with React wrappers in `@lexical/react`; a Keyboard Accessibility guide documents the keyboard contracts; the playground adopted them as part of "a WCAG AA reference pass". 0.50 added screen reader heading announcements and a default `aria-live` region. — [v0.47.0 notes](https://github.com/facebook/lexical/releases/tag/v0.47.0), [GitHub releases](https://github.com/facebook/lexical/releases)
- Typeahead menu anchor is `div role="listbox" aria-label="Typeahead menu"` (per #9875 title/repro); `useLexicalAriaLiveRegion` hook exists in `@lexical/react`. — [issue #9875](https://github.com/meta/lexical/issues/9875), `@lexical/react` file listing (`useLexicalAriaLiveRegion.ts`, read from tarball)
- `accessibility` is an existing issue label. — [GitHub labels API](https://api.github.com/repos/facebook/lexical/labels)

### Inferences

- `ContentEditable` renders `role="textbox"` content; chips as decorators need `aria-label`s and must be reachable with arrow keys; this interacts with the plain-text decorator arrow bug (#4214). Not verified.

### Gaps

- No screen-reader testing results for Lexical on macOS VoiceOver/NVDA found.

---

## 13. Open issues that could bite (consolidated) and effort comparison

### Takeaway

The biggest risks for this use case: (1) inline decorator chips under PlainTextPlugin (arrow keys, clipboard), (2) typeahead plugin transition/render-purity bugs and `isSimpleText` gating, (3) per-release API churn toward 1.0, (4) lack of pure decorations for syntax highlighting, (5) untested status on WKWebView/WebKitGTK/WebView2. Lexical removes a lot of the work for mention chips and slash menus relative to raw contenteditable, but not to nothing.

### Cited Findings (issue list; all open at time of fetch)

- #4214 / #9282 / PR #9286: decorators + PlainTextPlugin arrow keys. — [#4214](https://github.com/meta/lexical/issues/4214), [#9282](https://github.com/meta/lexical/issues/9282)
- #6269: typeahead excludes custom TextNodes (`isSimpleText()`). — [#6269](https://github.com/meta/lexical/issues/6269)
- #9976, #9875: typeahead transition/lag and render-time anchor leak. — [#9976](https://github.com/meta/lexical/issues/9976), [#9875](https://github.com/meta/lexical/issues/9875)
- #9949: markdown shortcuts not firing for multi-char input. — [#9949](https://github.com/meta/lexical/issues/9949)
- #4171: async updates and history. — [#4171](https://github.com/meta/lexical/issues/4171)
- #4753: composition caret positioning for Korean in specific fonts (active 2026-12-01). — [#4753](https://github.com/meta/lexical/issues/4753)
- #9900: paste when a node is NodeSelection-selected not handled. — [#9900](https://github.com/meta/lexical/issues/9900)
- #5683: Safari typing lag with long lines. — [#5683](https://github.com/meta/lexical/issues/5683)
- #9065: Tauri/macOS webview block-drag scrolling (playground draggable block). — [#9065](https://github.com/meta/lexical/issues/9065)
- #5549: decorator not rendered if behind Suspense. — [#5549](https://github.com/meta/lexical/issues/5549)
- #4837: `isIsolated` for decorators "doesn't work". — [#4837](https://github.com/meta/lexical/issues/4837)
- #8743: very large documents (maintainers: not a goal for chunking; reconciler virtualization is the only approach they consider sensible). — [#8743](https://github.com/meta/lexical/issues/8743)
- Ecosystem: Tiptap's migration guide maps Lexical `DecoratorNode` to Tiptap Node Views and offers prebuilt BubbleMenu; it gives no specific Lexical defects. — [Tiptap: migrate from Lexical](https://tiptap.dev/docs/guides/migrate-from-lexical)
- Comparison roundups for 2025–2026 are mostly vendor-authored and general; none benchmarked chat-input scenarios (submit handling, mentions, paste). — [Liveblocks](https://liveblocks.io/blog/which-rich-text-editor-framework-should-you-choose-in-2025), [Velt](https://velt.dev/blog/best-rich-text-editors-react-2026), [dev.to roundups](https://dev.to/eddyter/10-best-tiptap-alternatives-in-2026-honest-comparison-327)

### Inferences — effort estimates (my judgement, not sourced)

Relative to a ground-up contenteditable / textarea overlay, assuming TS + React + Effect and a team that has not used Lexical before:

| Feature                                                              | Lexical effort                  | Notes                                                                                                                         |
| -------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Plain editor + undo/redo + Enter/Shift+Enter submit semantics        | Low (1–2 days)                  | `PlainTextPlugin`, `HistoryPlugin`, `KEY_ENTER_COMMAND` at high priority                                                      |
| `@file` mention chip (insert, atomic delete, serialize)              | Low–Medium                      | Typeahead plugin + custom node. Choose TextNode-token vs Decorator; both documented patterns                                  |
| Slash commands (`/` only at start; arguments)                        | Medium                          | Custom `triggerFn`; menu UI yours; argument parsing yours                                                                     |
| File path autocomplete with async filesystem search                  | Medium                          | Menu `options` via `onQueryChange`; punctuation/trigger regex customization; debounce/cancellation (Effect)                   |
| Image/file attachments (paste/drop)                                  | Medium                          | Custom `PASTE_COMMAND`/`DROP_COMMAND` handlers and node; async state outside nodes (#4171); Tauri native drop events separate |
| Large-paste collapsing                                               | Low–Medium                      | Intercept paste at higher priority                                                                                            |
| Token-accurate cursor mapping (selection ↔ prompt string with chips) | Medium–High                     | No built-in; easier with TextNode chips; needs property tests with `@lexical/fast-check` or similar                           |
| Inline markdown/syntax highlighting of literal text                  | High                            | No pure decorations; text-node splitting transforms                                                                           |
| Cross-webview IME/caret QA (WKWebView, WebView2, WebKitGTK, VS Code) | Medium–High (testing, not code) | Real-browser tests only; no known-good reports                                                                                |
| Staying current with Lexical's monthly breaking changes              | Ongoing, Low per release        | Pin versions; adopt Extensions API early                                                                                      |

- Relative to alternatives: Lexical is lighter on bespoke React work than building on ProseMirror directly (Tiptap hides much of that), but Tiptap/ProseMirror have decorations (good for highlighting) and are on a 1.x/stable API. This note does not evaluate them; other researchers cover those.

### Gaps

- No evidence whether any shipping coding-agent product uses Lexical for its prompt box (LobeHub's chat input is the nearest example, unverified).
- No head-to-head Lexical-vs-ProseMirror benchmarks for chat-input scenarios were found.
- I could not reproduce or see the prior (removed) implementation, so the "why it did not scale" attribution above is an informed hypothesis list, not a diagnosis.
