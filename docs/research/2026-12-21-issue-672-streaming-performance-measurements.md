# Issue #672: streaming performance, baseline and final measurements

Research date: 2026-12-21. Scope: [issue #672](https://github.com/Harris-Miller/hoa/issues/672). Records the measurements taken before and after the streaming changes (block-wise Markdown `d09842c4`, 50 ms text coalescing `fdaace31`, scroll-pin fix `ecf79e2b`, follow-up fixes `c2b912d8`; see [ADR 0022](../../libs/ui/docs/adr/0022-coalesce-streamed-text-at-the-harness-event-fold.md)). The numbers below are copied from the measurement log of the run; nothing was re-derived or rounded. The recorder and driver scripts were temporary and are not committed.

## Methodology

- **App:** the desktop app (Tauri, WKWebView) built with `vite --mode e2e` (production React, debug Rust), window 1000x750 logical, driven by the mock ACP agent. The baseline was built from a clean `b147def2`; "after" from the commits above.
- **Fixtures:** the mock agent's long-stream params (see `bbbb82e9`).
  - **F1:** short session, Markdown, 820 chunks x 40 chars (32 KiB), 16 ms per chunk, 1.5 s start delay.
  - **F2:** 200 history items (100 tool call / message pairs in one turn, folded in a Work region) plus the F1 stream.
  - **F3:** the same 200 history items plus 3277 chunks x 40 chars (128 KiB), 16 ms per chunk. Ideal stream time 3277 x 16 ms = 52.4 s.
  - **Unpaced burst:** F3 with `chunkDelayMs = 0` (all chunks back to back).
- **Metrics**, recorded in-page while streaming:
  - rAF frame gap p50 / p95 / max; `blockedMs` = sum of (gap - 16.7 ms) over gaps above 17 ms; counts of gaps over 50 ms and over 100 ms.
  - Timer lag: lateness of a 10 ms `setTimeout` loop, p50 / p95 / max.
  - Typing latency: an `execCommand` insert in the Composer every 250 ms, time to the next frame, p50 / p95 / max.
  - `muts cb`: MutationObserver callbacks on the transcript scroller (commits).
  - WebContent process CPU seconds, from `ps` cputime deltas over the window. This includes about 12% of a core of recorder overhead, measured with the idle app (WebContent +1.42 s per 12 s idle with the recorder only). `desktop` is the app process.
  - `scrollGapAtEnd`: distance from the bottom after the stream; 0 means the transcript stayed pinned.
- **Unit-level profile** (happy-dom / Node, same machine): `ChatMarkdown` full-render cost and reducer / regrouping cost.
- Each configuration ran three trials.

## Targets (set before optimizing)

- **F3:** frame-gap p95 <= 34 ms; gaps over 100 ms <= 2; `blockedMs` <= 20% of baseline (<= 7000 ms); typing p95 <= 50 ms; WebContent CPU <= 40% of baseline (<= 28 s per 62 s).
- **F1 / F2:** WebContent CPU <= 60% of baseline (<= 10 s per 17 s); no regression in gap p95 (<= 28 ms).
- **Seam:** Markdown characters parsed over a 200-chunk stream <= 3x final length (baseline about N/2 x per chunk, quadratic overall); finished blocks parsed once. This one is asserted by a unit test (`transcriptStreaming.test.tsx`, "parsed in proportion to its length"), not by the in-app runs.

## Host and caveats

- Apple M2 Max, 12 cores, 64 GiB, macOS 27.2.1 (Darwin 27.2.0), Node 26.14.0, pnpm 12.27.0. Other apps were running during the baseline (Docker, other WebContent processes).
- **Occlusion:** macOS throttles an occluded webview (rAF and timers to about 1 s). "After" runs made without the app frontmost were invalid and are excluded, except where labelled. The final runs held the app frontmost. Final F3 trial 1 still hit occlusion gaps in its first 9 s (1.3 s, 1.2 s, 1.5 s, 2.1 s), so its starred figures are not comparable; trials 2 and 3 had none.
- The recorder's CPU overhead is included in every CPU figure. The intermediate run's recorder-only overhead was about 7.3 s per 62 s, giving a net of about 28.5 s versus a baseline net of about 62.4 s.
- Single machine, debug Rust, one window size. No measurements on WebKitGTK, WebView2 or the VS Code webview.

## Baseline

Columns: stream ms | frames | gap p50/p95/max (ms) | blockedMs | gaps >50 | timer lag p50/p95/max | typing p50/p95/max | muts cb | CPU.

### F1: short session, 32 KiB (17 s CPU window)

| Trial | streamMs | frames | gap      | blockedMs | >50 | timer lag | typing   | muts cb | WebContent CPU |
| ----- | -------- | ------ | -------- | --------- | --- | --------- | -------- | ------- | -------------- |
| 1     | 13949    | 757    | 17/27/37 | 1896      | 0   | 7/18/27   | 16/29/36 | 721     | 15.44 s        |
| 2     | 13902    | 753    | 17/28/38 | 1848      | 0   | 7/18/30   | 11/31/32 | 723     | 15.65 s        |
| 3     | 14039    | 756    | 17/28/38 | 2028      | 0   | 7/18/29   | 17/30/36 | 720     | 15.96 s        |

### F2: 200 history items + 32 KiB

| Trial | streamMs | frames | gap      | blockedMs | >50 | >100 | timer lag | typing   | muts cb | WebContent CPU / desktop |
| ----- | -------- | ------ | -------- | --------- | --- | ---- | --------- | -------- | ------- | ------------------------ |
| 1     | 14554    | 780    | 18/28/37 | 2195      | 0   | 0    | 8/18/29   | 16/32/36 | 740     | 15.89 s / 1.04 s         |
| 2     | 14594    | 789    | 18/28/42 | 2136      | 0   | 0    | 8/19/34   | 15/30/36 | 746     | 15.53 s / 1.03 s         |
| 3     | 14504    | 780    | 18/29/40 | 2205      | 0   | 0    | 8/19/33   | 15/33/39 | 740     | 16.55 s / 1.00 s         |

F1 and F2 are close: at 32 KiB history length is not the driver, reply length is.

### F3: 200 history items + 128 KiB (62 s CPU window)

| Trial | streamMs | frames | gap        | blockedMs | >50 | >100 | timer lag  | typing     | muts cb | WebContent CPU / desktop |
| ----- | -------- | ------ | ---------- | --------- | --- | ---- | ---------- | ---------- | ------- | ------------------------ |
| 1     | 58263    | 1586   | 22/107/153 | 34115     | 394 | 106  | 15/101/140 | 54/120/142 | 1440    | 69.70 s / 2.66 s         |
| 2     | 58269    | 1537   | 24/109/147 | 34935     | 402 | 113  | 18/104/142 | 52/122/140 | 1400    | 69.63 s / 2.57 s         |
| 3     | 58211    | 1530   | 23/111/158 | 34931     | 400 | 116  | 16/105/152 | 52/121/141 | 1395    | 69.45 s / 2.58 s         |

Scroll gap at the end was 0 (pinned); 7.7k DOM nodes.

### Unit-level profile

- `ChatMarkdown` full render: 8.2K chars 30 ms, 32.8K 80 ms, 65.6K 165 ms, 131K 314 ms. Linear per render, so quadratic per stream.
- Reducer over 3277 chunks and 201 items: 0.7 ms total. `groupChatItems` x 3277 over 201 items: 19.6 ms total. State copying and regrouping are not material.

## After

### Intermediate: block-wise Markdown only (`d09842c4`), F3 trial 1

Unfocused but not throttled: streamMs 55616 | frames 3338 | gap 17/19/26 | blockedMs 1095 | gaps >50: 0 | >100: 0 | timer lag 5/8/12 | typing 3/14/17 | muts cb 3331 | WebContent CPU 35.83 s (62 s) / desktop 4.13 s. Net of recorder overhead (about 7.3 s) about 28.5 s versus a baseline net of about 62.4 s.

### Final build (blocks + 50 ms coalescing + scroll-pin fix), F3, app held frontmost

| Trial | streamMs | frames | gap          | blockedMs | >50 | >100 | timer lag | typing      | muts cb | scrollGapAtEnd | WebContent CPU / desktop |
| ----- | -------- | ------ | ------------ | --------- | --- | ---- | --------- | ----------- | ------- | -------------- | ------------------------ |
| 1 \*  | 55317    | 3012   | 17/23/2095\* | 7212\*    | 3\* | 3\*  | 2/7/992\* | 8/18/1005\* | 940     | 0              | 19.44 s / 3.11 s         |
| 2     | 55446    | 3326   | 17/22/34     | 2792      | 0   | 0    | 2/6/18    | 7/16/20     | 944     | 0              | 20.97 s / 2.98 s         |
| 3     | 55386    | 3323   | 17/23/36     | 2871      | 0   | 0    | 2/7/22    | 7/16/20     | 936     | 0              | 22.23 s / 2.97 s         |

\* Trial 1 contains the occlusion gaps described above. After the first 9 s its steady state was: blockedMs 2356, gap p95 23, max 33.

Experiment: the same 128 KiB sent as 819 chunks of 160 chars at 64 ms gave CPU 19.19 s and 869 mutation callbacks, so the per-commit cost is about 6.7 ms.

### Final build, F2 (200 items + 32 KiB), app held frontmost (18 s CPU window)

| Trial | streamMs | frames | gap      | blockedMs | >50 | >100 | timer lag | typing  | muts cb | scrollGapAtEnd | WebContent CPU / desktop |
| ----- | -------- | ------ | -------- | --------- | --- | ---- | --------- | ------- | ------- | -------------- | ------------------------ |
| 1     | 13847    | 832    | 17/20/34 | 415       | 0   | 0    | 2/5/20    | 7/16/20 | 242     | 0              | 4.75 s / 1.05 s          |
| 2     | 13852    | 831    | 17/20/25 | 336       | 0   | 0    | 2/5/13    | 9/17/22 | 243     | 0              | 4.53 s / 0.82 s          |
| 3     | 13822    | 829    | 17/20/30 | 355       | 0   | 0    | 2/5/11    | 7/16/17 | 241     | 0              | 5.09 s / 0.84 s          |

### Final build (`c2b912d8`), F1 (short session, 32 KiB), app held frontmost (18 s CPU window)

| Trial | streamMs | frames | gap      | blockedMs | >50 | >100 | timer lag | typing  | muts cb | scrollGapAtEnd | WebContent CPU / desktop |
| ----- | -------- | ------ | -------- | --------- | --- | ---- | --------- | ------- | ------- | -------------- | ------------------------ |
| 1     | 13769    | 828    | 17/20/27 | 409       | 0   | 0    | 2/6/17    | 6/17/25 | 227     | 0              | 5.17 s / 0.87 s          |
| 2     | 13823    | 830    | 17/20/31 | 368       | 0   | 0    | 2/5/21    | 8/16/17 | 228     | 0              | 4.91 s / 0.97 s          |
| 3     | 13816    | 830    | 17/20/25 | 307       | 0   | 0    | 2/5/14    | 8/15/16 | 228     | 0              | 5.25 s / 0.82 s          |

### Unpaced burst: 200 items + 3277 x 40 chars, `chunkDelayMs = 0`

- **Baseline:** 29 commits (mutation callbacks) over 2071 ms; 41 frames in a 2771 ms window; gap p95 142, max 152; 9 gaps over 100 ms; blockedMs 1468; WebContent CPU +7.53 s (14 s window).
- **Final:** trial 1 had 1 commit and a max gap of 227 ms (the window was hidden at the end and throttled, so it is not comparable). Trial 2 had 3 commits over 195 ms, max gap 137, 1 gap over 100 ms, blockedMs 161, CPU +1.16 s (8 s window).

### Live interaction on the final build

Text selection was kept while the reply grew from 31 to 60 paragraphs; scrolling up was not yanked back; scrolling back to the bottom re-pinned (gap 0).

## Against the targets

| Target                             | Baseline      | Final                       | Met |
| ---------------------------------- | ------------- | --------------------------- | --- |
| F3 gap p95 <= 34 ms                | 107-111       | 22-23 (trials 2, 3)         | yes |
| F3 gaps over 100 ms <= 2           | 106-116       | 0 (trials 2, 3)             | yes |
| F3 blockedMs <= 7000               | 34115-34935   | 2792-2871 (trials 2, 3)     | yes |
| F3 typing p95 <= 50 ms             | 120-122       | 16 (trials 2, 3)            | yes |
| F3 WebContent CPU <= 28 s per 62 s | 69.45-69.70 s | 20.97-22.23 s (trials 2, 3) | yes |
| F1 / F2 CPU <= 10 s per 17 s       | 15.44-16.55 s | 4.53-5.25 s (18 s window)   | yes |
| F1 / F2 gap p95 <= 28 ms           | 27-29         | 20                          | yes |

F3 trial 1 is excluded from this table because of the occlusion gaps; its steady-state figures (blockedMs 2356, gap p95 23, max 33) agree with trials 2 and 3.

## Retained and skipped

The issue's seven changes are candidates; the measurements above decided which stayed.

| Change                                         | Decision | Why                                                                                                         |
| ---------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| 1 Separate live state for the open text        | Skipped  | Reducer cost over 3277 chunks was 0.7 ms in total; coalescing already removes the per-chunk snapshot write. |
| 2 Coalescing at ordering barriers              | Retained | 50 ms window; every snapshot write drains the buffer first.                                                 |
| 3 Per-row subscriptions                        | Skipped  | Rows are already memoized by item reference; the transcript commits once per window, not once per row.      |
| 4 Incremental grouping                         | Skipped  | `groupChatItems` x 3277 over 201 items was 19.6 ms in total.                                                |
| 5 Block-wise Markdown                          | Retained | The quadratic cost: a full render is linear per render, so quadratic per stream (314 ms at 131K chars).     |
| 6 Virtualization / scroll-follow without reads | Skipped  | Targets were met without it; scroll-follow now ignores growth under an unmoved position instead.            |
| 7 Render-budget tests                          | Partial  | See below.                                                                                                  |

**Render-budget gate (change 7) is only partly met.** The seam test asserts transcript commits per window and the Markdown characters parsed (<= 3x the final length). It does not assert per-row or list render counts ("earlier rows render zero times", "regrouping of settled turns does not run"): with changes 3 and 4 skipped there is no per-row budget to hold, and a regression there would show in the transcript commit count only if it added commits.

## Remaining scaling limits

Streaming is no longer quadratic for a long run of ordinary blocks, but these cases still are:

- **One huge open block.** A block settles only when the next one starts. A single long list, an unclosed code fence or one very long paragraph is re-parsed in full on every publish, so its cost per publish grows with that block's length.
- **Document-wide syntax.** Any link reference definition (`[x]: url`), footnote (`[^`) or raw HTML makes the whole message render as one block from then on, which is the old full-parse cost. The check over-matches by design (a line that merely looks like a definition also triggers it).
- **Fixture bias.** The fixtures are plain paragraphs, the best case for block splitting. Replies dominated by lists, tables in one block or code fences were not measured.
- **History size.** Grouping and the transcript list are still proportional to the item count; the profile shows this is small at 200 items (about 20 ms per 3277 regroupings). Thousands of items were not measured. The transcript is not virtualized.
- **Reload.** `session/load` replay and message mount cost were not measured. A message whose text never changes after mount renders as one block and is parsed once (`60bfd4a0`); splitting only starts when the text grows.
- **Hosts.** Only the desktop app on macOS was measured. VS Code, Windows and WebKitGTK were not.

## Commits after the measured build

The numbers above are from `c2b912d8`. Later commits were verified by tests and `pnpm run local-ci`, not re-measured: chunk-buffer hardening (narrower error handling, a shared live-update helper, `HeldChunks` rename) and the mount-time split skip (`60bfd4a0`), which only removes work for text that never changes.
