# @lib/mock-acp-agent

A scripted mock ACP Agent for deterministic tests. It runs as a real stdio process, so tests exercise the same client wire code as production (`connectAcpAgent` from `@lib/effect-acp`). Stable ACP V1 only. See [`GLOSSARY.md`](./GLOSSARY.md) for the terms.

## Run

```sh
pnpm --filter=@lib/mock-acp-agent run start --scenario=basic-stream
node libs/mock-acp-agent/src/main.ts --list-scenarios
```

| Flag / env                   | Meaning                                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--scenario=<name>`          | Scenario to serve. Falls back to `HOA_MOCK_ACP_SCENARIO`.                                                      |
| `--param=key=value` (repeat) | Parameters for generated scenarios (see `long-stream`). Falls back to `HOA_MOCK_ACP_PARAMS` (comma-separated). |
| `--session-count=<n>`        | Pad the scenario's session ids to `n` (`mock-session-2`, …). Falls back to `HOA_MOCK_ACP_SESSION_COUNT`.       |
| `--list-scenarios`           | Print scenario names and descriptions to stderr, exit 0.                                                       |

Stdout carries protocol traffic only; logs go to stderr. Exit codes: `0` when stdin closes, `2` on a usage error or unknown scenario.

## In the live app

The desktop test build spawns this agent as the `mock-acp` launch target, with `HOA_MOCK_ACP_SCENARIO` and a padded session pool (`HOA_MOCK_ACP_SESSION_COUNT`: the app probes config options on a throwaway session first). See "Live-app testing with the mock ACP agent" in [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## Scenarios

| Name               | What it does                                                                         |
| ------------------ | ------------------------------------------------------------------------------------ |
| `basic-stream`     | Thought, a tool call that completes, three message chunks.                           |
| `load-history`     | Session `history-session-1` with two history messages replayed by `session/load`.    |
| `cancel-midstream` | A chunk, a `hold` gate, a final chunk. Cancel the prompt or release the gate.        |
| `permission`       | Requests permission, then continues (a `cancelled` outcome cancels the turn).        |
| `elicitation`      | Form-mode `elicitation/create`, then continues (a `cancel` action cancels the turn). |
| `long-stream`      | Many small deterministic chunks for streaming perf (#672).                           |

`long-stream` params: `chunks=<n>` (default 2000), `chunkSize=<chars>` (default 40), `markdown=true` (stream Markdown sections instead of plain words), `chunkDelayMs=<ms>` (pause after every chunk), `history=<n>` (n completed tool call + message pairs before the stream) and `startDelayMs=<ms>` (quiet gap between the history and the stream). In the live app pass them to the launcher: `pnpm run tauri:e2e -- --scenario=long-stream --param=chunks=820 --param=markdown=true`.

## Scenario format

A scenario is plain data validated by the Schema in [`src/scenario.ts`](./src/scenario.ts):

| Field               | Notes                                                                                                                                                                                                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`              | Required.                                                                                                                                                                                                                                                                                                |
| `turns`             | Required. `[{ steps: Step[] }]`; the nth `session/prompt` on a session runs turn n.                                                                                                                                                                                                                      |
| `sessionIds`        | Ids handed out by `session/new`, in order (default `['mock-session-1']`); `session/new` errors once exhausted.                                                                                                                                                                                           |
| `sessions`          | `{ [sessionId]: { history: [{ messageId, role: 'user' \| 'agent', text }] } }` for `session/load`.                                                                                                                                                                                                       |
| `configOptions`     | `session/new` select options. Default: a `model` select, so a Client reaches `usable`.                                                                                                                                                                                                                   |
| `agentCapabilities` | Merged into the `initialize` response. `loadSession` is true when `sessions` is non-empty.                                                                                                                                                                                                               |
| `rewind`            | Set to `{}` to enable AIR rewind (advertised in `initialize` `_meta.jetbrains.air.capabilities` only when the client also declared `sessionRewind`). `refuse` (`busy`, `backgroundWork`, `providerRefused`, `persistFailed`, `beforeCompaction`) makes every rewind answer `{ rewound: false, reason }`. |
| `hangClose`         | `true` accepts `session/close` and never answers it. The `permission` scenario takes `close=true` or `close=hang` to advertise close.                                                                                                                                                                    |
| `ignoreCancel`      | `true` accepts and ignores `session/cancel` (a stuck agent).                                                                                                                                                                                                                                             |

`session/fork` copies history through the requested `_meta.jetbrains.air.fork.messageId` (or all history if omitted) into a newly allocated session; enable it with `agentCapabilities: { sessionCapabilities: { fork: {} } }`. `_session/rewind` removes history from the user message identified by cursor `before:<messageId>` onward; a configured `refuse` answers `{ rewound: false, reason }` and leaves history unchanged. Unknown message ids and cursors return invalid params (-32602).

**Cursors.** When the client declares `clientCapabilities.session.cursors`, the mock sends a `session/update` `cursor_update` for every user message in the session's history, after `session/load` replay and after `session/fork`: `{ cursorId: 'before:<messageId>', anchor: { type: 'user_message', messageId, position: 'before' }, capabilities: { fork: {}, rewind: {} } }`. `rewind` is included only when rewind is enabled by the scenario and the client declared AIR `sessionRewind`. Nothing is sent when the client did not declare cursors.

The `load-history` scenario takes params `rewind=true` (enable rewind) and `refuse=<reason>` (enable it and refuse), for example `--param=rewind=true`.

### Steps

| `kind`       | Fields                                                  | Effect                                                                                   |
| ------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `message`    | `text`, `messageId?`                                    | `agent_message_chunk`                                                                    |
| `thought`    | `text`, `messageId?`                                    | `agent_thought_chunk`                                                                    |
| `toolCall`   | `toolCallId`, `title`, `status`, `toolKind?`, `update?` | `tool_call`, or `tool_call_update` when `update: true`                                   |
| `plan`       | `entries: [{ content, priority, status }]`              | `plan`                                                                                   |
| `permission` | `toolCallId`, `title`, `options`                        | Request permission; rejection fails the tool and ends the turn, cancellation cancels it. |
| `elicit`     | `message`, `properties`                                 | form-mode `elicitation/create`; `cancel` action ends the turn `cancelled`                |
| `delay`      | `ms`                                                    | Wait; cancel interrupts it. Prefer gates for test synchronization.                       |
| `gate`       | `name`                                                  | Block until released or cancelled                                                        |
| `stop`       | `reason`                                                | End the turn with that stop reason                                                       |

A turn with no `stop` step ends `end_turn`. Ids are fixed in the scenario (`sessionId`, `messageId`, `toolCallId`), never random, so assertions are stable.

## Adding a scenario

1. Add `src/scenarios/<name>.ts` exporting a `ScenarioDefinition` (`name`, `description`, `make(params)` returning plain data).
2. Register it in `src/scenarios/registry.ts`.
3. Cover it in `src/crossProcess.e2e.ts` if it adds protocol behavior.

## Gates and cancellation

Gates replace wall-clock sleeps. A test waits for the chunk streamed before the gate, then either sends `session/cancel` (the turn stops at once with `cancelled`) or notifies `_mock/release_gate` with `{ name }` (the turn continues). Cancellation also interrupts `delay`, `permission` and `elicit` waits. Gates are agent-global latches: once released they stay open for every later turn and session. A `session/cancel` with no turn in flight is a no-op. With `ignoreCancel`, cancel does nothing, simulating a stuck agent.

## Data policy

Scenarios contain synthetic data only. Never commit real session content, prompts, paths or other private data.

## Tests

`src/crossProcess.e2e.ts` spawns `node src/main.ts` and drives it through `connectAcpAgent`. It runs under `pnpm run test:e2e` (CI `e2e` job), not `pnpm run test`/`local-ci`, with no build step.
