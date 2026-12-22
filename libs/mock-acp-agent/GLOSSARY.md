# mock-acp-agent

A scripted [ACP](https://agentclientprotocol.com/) **Agent** run as a child process over stdio, for deterministic tests. It speaks stable V1 only. Terms shared with the wire protocol (**Agent**, **Client**, **Session**) are defined in [`libs/effect-acp/GLOSSARY.md`](../effect-acp/GLOSSARY.md).

## Language

**Scenario**:
A named, validated description of how the mock behaves for one process lifetime: its sessions, history, config options, capabilities and **Turn scripts**. Plain data in a `.ts` module, decoded by an Effect Schema at startup, so a malformed one fails at load, not mid-turn. Chosen with `--scenario=<name>` or `HOA_MOCK_ACP_SCENARIO`.
_Avoid_: Fixture, recording, replay

**Turn script**:
The ordered **Steps** run for one `session/prompt`. The nth prompt on a Session runs the nth Turn script; a prompt beyond the last one fails with invalid params.
In code this is `Turn` / `Scenario.turns`.
_Avoid_: "Turn" alone in prose (ambiguous with the Harness's Prompt turn)

**Step**:
One action in a Turn script: `message`, `thought`, `toolCall`, `plan`, `permission`, `elicit`, `delay`, `gate` or `stop`. Steps run strictly in order, and cancellation is observed between them.

**Gate**:
A named release point a `gate` Step blocks on. It is an agent-global latch: once released it stays open for every later turn and Session of the process. The Client releases it with the `_mock/release_gate` notification (`{ name }`); `session/cancel` ends a turn blocked on one.
_Avoid_: Sleep, timer (use a `delay` Step for fixed waits)

**Session history**:
Pre-existing messages declared per Session id in a Scenario and replayed by `session/load`. Every entry has a fixed `messageId`, so replays are byte-identical.

**Cursor**:
A `before:<messageId>` position the mock announces (`cursor_update`) for each user message in a Session's history when the Client declared `session.cursors`. `_session/rewind` takes one; `rewind` on a Scenario enables it (and `rewind.refuse` makes it refuse with a fixed reason).
