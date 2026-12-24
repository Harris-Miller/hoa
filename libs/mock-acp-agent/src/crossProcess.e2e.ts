import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NodeServices } from '@effect/platform-node';
import { assert, layer, it as liveIt } from '@effect/vitest';
import { ClientRpcs, connectAcpAgent, CursorUpdate } from '@lib/effect-acp';
import { Effect, Exit, Fiber, Queue, Schedule, Schema, Scope, Stream } from 'effect';
import { ChildProcess } from 'effect/process';

import { RELEASE_GATE_METHOD } from './agent.ts';

const MOCK_CWD = resolve(join('mock', 'cwd'));
const mainPath = fileURLToPath(new URL('./main.ts', import.meta.url));

const spawnCommand = (...args: readonly string[]) =>
  ChildProcess.make(process.execPath, [mainPath, ...args], {
    extendEnv: true,
    stderr: 'inherit',
    stdin: 'pipe',
    stdout: 'pipe',
  });

type Update = { readonly sessionId: string; readonly update: Record<string, unknown> };

/** Spawns the mock as a real child process behind the production client wire code. */
const connect = Effect.fn('connect')(function* (
  scenario: string,
  options?: {
    readonly clientCapabilities?: Record<string, unknown>;
    readonly permissionOutcome?: 'cancelled' | 'selected' | 'rejected';
    readonly args?: readonly string[];
  },
) {
  const updates = yield* Queue.unbounded<Update>();
  const handlers = ClientRpcs.toLayer(
    Effect.succeed({
      'elicitation/complete': () => Effect.void,
      'elicitation/create': () => Effect.succeed({ action: 'accept' as const, content: { name: 'demo' } }),
      'fs/read_text_file': () => Effect.succeed({ content: '' }),
      'fs/write_text_file': () => Effect.succeed({}),
      'session/request_permission': () =>
        Effect.succeed(
          options?.permissionOutcome === 'cancelled'
            ? { outcome: { outcome: 'cancelled' as const } }
            : {
                outcome: {
                  optionId: options?.permissionOutcome === 'rejected' ? 'reject' : 'allow',
                  outcome: 'selected' as const,
                },
              },
        ),
      'session/update': payload =>
        Queue.offer(updates, { sessionId: payload.sessionId, update: payload.update as Record<string, unknown> }).pipe(
          Effect.asVoid,
        ),
      'terminal/create': () => Effect.succeed({ terminalId: 'stub-terminal' }),
      'terminal/kill': () => Effect.succeed({}),
      'terminal/output': () => Effect.succeed({ output: '', truncated: false }),
      'terminal/release': () => Effect.succeed({}),
      'terminal/wait_for_exit': () => Effect.succeed({ exitCode: 0, signal: null }),
    }),
  );
  const connection = yield* connectAcpAgent(spawnCommand(`--scenario=${scenario}`, ...(options?.args ?? [])), handlers);
  const initialize = yield* connection.agent.initialize({
    clientCapabilities: options?.clientCapabilities ?? {},
    protocolVersion: 1,
  });
  const take = (count: number) => Effect.forEach(Array.from({ length: count }), () => Queue.take(updates));
  return { connection, initialize, take, updates };
});

/** The wire schema types are open unions; read plain fields untyped. */
const field = (value: unknown, key: string): unknown => (value as Record<string, unknown> | undefined)?.[key];

const messageText = (value: Update): unknown => (value.update.content as { text?: string } | undefined)?.text;

layer(NodeServices.layer)('mock-acp-agent over stdio', it => {
  it.effect('streams a scripted turn with stable ids and end_turn', () =>
    Effect.gen(function* () {
      const { connection, initialize, take } = yield* connect('basic-stream');
      assert.strictEqual(initialize.protocolVersion, 1);
      assert.strictEqual(field(initialize.agentCapabilities, 'loadSession'), false);

      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      assert.strictEqual(session.sessionId, 'mock-session-1');
      assert.strictEqual(field(session.configOptions?.[0], 'id'), 'model');

      const result = yield* connection.agent['session/prompt']({
        prompt: [{ text: 'hi', type: 'text' }],
        sessionId: session.sessionId,
      });
      assert.strictEqual(result.stopReason, 'end_turn');

      const updates = yield* take(6);
      assert.deepStrictEqual(
        updates.map(u => u.update.sessionUpdate),
        [
          'agent_thought_chunk',
          'tool_call',
          'tool_call_update',
          'agent_message_chunk',
          'agent_message_chunk',
          'agent_message_chunk',
        ],
      );
      assert.deepStrictEqual(updates.slice(3).map(messageText), ['Hello', ', ', 'world.']);
      assert.ok(updates.slice(3).every(u => u.update.messageId === 'basic-msg-1'));
    }).pipe(Effect.scoped),
  );

  it.effect('fails extra prompts with a clear error', () =>
    Effect.gen(function* () {
      const { connection } = yield* connect('basic-stream');
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const prompt = { prompt: [{ text: 'hi', type: 'text' as const }], sessionId: session.sessionId };
      yield* connection.agent['session/prompt'](prompt);
      const error = yield* connection.agent['session/prompt'](prompt).pipe(Effect.flip);
      assert.strictEqual(field(error, 'code'), -32602);
    }).pipe(Effect.scoped),
  );

  it.effect('replays history on session/load and rejects unknown ids', () =>
    Effect.gen(function* () {
      const { connection, initialize, take } = yield* connect('load-history');
      assert.strictEqual(field(initialize.agentCapabilities, 'loadSession'), true);

      yield* connection.agent['session/load']({ cwd: MOCK_CWD, mcpServers: [], sessionId: 'history-session-1' });
      const replay = yield* take(2);
      assert.deepStrictEqual(
        replay.map(u => [u.update.sessionUpdate, u.update.messageId, messageText(u)]),
        [
          ['user_message_chunk', 'hist-user-1', 'What is 2+2?'],
          ['agent_message_chunk', 'hist-agent-1', 'Four.'],
        ],
      );

      const failure = yield* connection.agent['session/load']({
        cwd: MOCK_CWD,
        mcpServers: [],
        sessionId: 'nope',
      }).pipe(Effect.flip);
      assert.strictEqual(field(failure, 'code'), -32602);
    }).pipe(Effect.scoped),
  );

  it.effect('forks and rewinds session history', () =>
    Effect.gen(function* () {
      const { connection, take } = yield* connect('load-history');
      yield* connection.agent['session/load']({ cwd: MOCK_CWD, mcpServers: [], sessionId: 'history-session-1' });
      yield* take(2);
      const fork = yield* connection.sessionFork({
        cwd: MOCK_CWD,
        mcpServers: [],
        sessionId: 'history-session-1',
        _meta: { jetbrains: { air: { fork: { version: 1, messageId: 'hist-agent-1' } } } },
      });
      yield* connection.agent['session/load']({ cwd: MOCK_CWD, mcpServers: [], sessionId: fork.sessionId });
      assert.deepStrictEqual((yield* take(2)).map(messageText), ['What is 2+2?', 'Four.']);
      const userMessage = yield* connection
        .sessionFork({
          cwd: MOCK_CWD,
          mcpServers: [],
          sessionId: 'history-session-1',
          _meta: { jetbrains: { air: { fork: { version: 1, messageId: 'hist-user-1' } } } },
        })
        .pipe(Effect.flip);
      assert.strictEqual(field(userMessage, 'code'), -32602);
      const unknownMessage = yield* connection
        .sessionFork({
          cwd: MOCK_CWD,
          mcpServers: [],
          sessionId: 'history-session-1',
          _meta: { jetbrains: { air: { fork: { version: 1, messageId: 'missing' } } } },
        })
        .pipe(Effect.flip);
      assert.strictEqual(field(unknownMessage, 'code'), -32602);
      yield* connection.sessionRewind({ sessionId: 'history-session-1', cursorId: 'before:hist-user-1' });
      const unknownCursor = yield* connection
        .sessionRewind({ sessionId: 'history-session-1', cursorId: 'before:hist-user-1' })
        .pipe(Effect.flip);
      assert.strictEqual(field(unknownCursor, 'code'), -32602);
    }).pipe(Effect.scoped),
  );

  const AIR = { _meta: { jetbrains: { air: { version: 1, capabilities: ['sessionRewind'] } } } };
  const HIST = { cwd: MOCK_CWD, mcpServers: [], sessionId: 'history-session-1' };
  const airCapabilities = (rewindCursors: boolean) => ({
    ...(rewindCursors ? AIR : {}),
    session: { cursors: {} },
  });

  for (const reason of ['busy', 'backgroundWork', 'providerRefused', 'persistFailed', 'beforeCompaction'] as const) {
    it.effect(`rewind refusal "${reason}" leaves history untouched`, () =>
      Effect.gen(function* () {
        const { connection, take } = yield* connect('load-history', {
          args: [`--param=refuse=${reason}`],
          clientCapabilities: airCapabilities(true),
        });
        yield* connection.agent['session/load'](HIST);
        yield* take(3);
        const result = yield* connection.sessionRewind({
          sessionId: 'history-session-1',
          cursorId: 'before:hist-user-1',
        });
        assert.deepStrictEqual(result, { rewound: false, reason });
        yield* connection.agent['session/load'](HIST);
        assert.deepStrictEqual(
          (yield* take(3)).map(value => field(value.update, 'sessionUpdate')),
          ['user_message_chunk', 'agent_message_chunk', 'cursor_update'],
        );
      }).pipe(Effect.scoped),
    );
  }

  it.effect('advertises sessionRewind only when declared by the client and enabled by the scenario', () =>
    Effect.gen(function* () {
      const air = (value: { readonly initialize: unknown }) =>
        field(field(field(field(value.initialize, '_meta'), 'jetbrains'), 'air'), 'capabilities');
      const enabled = yield* connect('load-history', { args: ['--param=rewind=true'], clientCapabilities: AIR });
      assert.deepStrictEqual(air(enabled), ['sessionRewind']);
      const undeclared = yield* connect('load-history', { args: ['--param=rewind=true'] });
      assert.isUndefined(field(undeclared.initialize, '_meta'));
      const disabled = yield* connect('load-history', { clientCapabilities: AIR });
      assert.isUndefined(field(disabled.initialize, '_meta'));
    }).pipe(Effect.scoped),
  );

  it.effect('announces decodable cursors after load and fork only when the client declared them', () =>
    Effect.gen(function* () {
      const declared = yield* connect('load-history', {
        args: ['--param=rewind=true'],
        clientCapabilities: airCapabilities(true),
      });
      yield* declared.connection.agent['session/load'](HIST);
      const loaded = yield* declared.take(3);
      const cursor = loaded[2]?.update;
      const decoded = Schema.decodeUnknownSync(CursorUpdate)(cursor);
      assert.deepStrictEqual(decoded.capabilities, { fork: {}, rewind: {} });
      assert.deepStrictEqual(decoded.anchor, { messageId: 'hist-user-1', position: 'before', type: 'user_message' });
      assert.strictEqual(decoded.cursorId, 'before:hist-user-1');
      yield* declared.connection.sessionFork({ cwd: MOCK_CWD, mcpServers: [], sessionId: 'history-session-1' });
      const forked = yield* declared.take(1);
      assert.strictEqual(field(forked[0]?.update, 'sessionUpdate'), 'cursor_update');

      const plain = yield* connect('load-history', { args: ['--param=rewind=true'], clientCapabilities: AIR });
      yield* plain.connection.agent['session/load'](HIST);
      assert.deepStrictEqual(
        (yield* plain.take(2)).map(value => field(value.update, 'sessionUpdate')),
        ['user_message_chunk', 'agent_message_chunk'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('cursors advertise fork only when rewind is not offered', () =>
    Effect.gen(function* () {
      const { connection, take } = yield* connect('load-history', { clientCapabilities: airCapabilities(true) });
      yield* connection.agent['session/load'](HIST);
      const cursor = (yield* take(3))[2]?.update;
      assert.deepStrictEqual(Schema.decodeUnknownSync(CursorUpdate)(cursor).capabilities, { fork: {} });
    }).pipe(Effect.scoped),
  );

  it.effect('cancel stops a turn blocked on a gate with stopReason cancelled', () =>
    Effect.gen(function* () {
      const { connection, take } = yield* connect('cancel-midstream');
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const prompt = yield* connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: session.sessionId,
      }).pipe(Effect.forkScoped);

      const [first] = yield* take(1);
      assert.strictEqual(messageText(first), 'before-gate');
      yield* connection.notify('session/cancel', { sessionId: session.sessionId });

      const result = yield* Fiber.join(prompt);
      assert.strictEqual(result.stopReason, 'cancelled');
    }).pipe(Effect.scoped),
  );

  it.effect('releasing the gate lets the turn finish', () =>
    Effect.gen(function* () {
      const { connection, take } = yield* connect('cancel-midstream');
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const prompt = yield* connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: session.sessionId,
      }).pipe(Effect.forkScoped);

      yield* take(1);
      yield* connection.notify(RELEASE_GATE_METHOD, { name: 'hold' });

      const result = yield* Fiber.join(prompt);
      assert.strictEqual(result.stopReason, 'end_turn');
      const [last] = yield* take(1);
      assert.strictEqual(messageText(last), 'after-gate');
    }).pipe(Effect.scoped),
  );

  it.effect('session/new rejects once the configured session ids are exhausted', () =>
    Effect.gen(function* () {
      const { connection } = yield* connect('basic-stream');
      const first = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      assert.strictEqual(first.sessionId, 'mock-session-1');
      const second = yield* Effect.flip(connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] }));
      assert.strictEqual(field(second, 'code'), -32602);
    }).pipe(Effect.scoped),
  );

  it.effect('permission: a selected outcome continues, a cancelled outcome cancels the turn', () =>
    Effect.gen(function* () {
      const allowed = yield* connect('permission');
      const s1 = yield* allowed.connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const done = yield* allowed.connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: s1.sessionId,
      });
      assert.strictEqual(done.stopReason, 'end_turn');

      const denied = yield* connect('permission', { permissionOutcome: 'cancelled' });
      const s2 = yield* denied.connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const cancelled = yield* denied.connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: s2.sessionId,
      });
      assert.strictEqual(cancelled.stopReason, 'cancelled');
    }).pipe(Effect.scoped),
  );

  it.effect('rejected permission fails the tool without running subsequent steps', () =>
    Effect.gen(function* () {
      const { connection, take, updates: queue } = yield* connect('permission', { permissionOutcome: 'rejected' });
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const result = yield* connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: session.sessionId,
      });
      assert.strictEqual(result.stopReason, 'end_turn');
      const updates = yield* take(2);
      assert.strictEqual(updates[1]?.update.status, 'failed');
      assert.strictEqual(yield* Queue.size(queue), 0);
    }).pipe(Effect.scoped),
  );

  it.effect('elicitation: an accepted form continues the turn', () =>
    Effect.gen(function* () {
      const { connection } = yield* connect('elicitation');
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const result = yield* connection.agent['session/prompt']({
        prompt: [{ text: 'go', type: 'text' }],
        sessionId: session.sessionId,
      });
      assert.strictEqual(result.stopReason, 'end_turn');
    }).pipe(Effect.scoped),
  );

  it.effect('session/set_config_option updates and echoes the options', () =>
    Effect.gen(function* () {
      const { connection } = yield* connect('basic-stream');
      const session = yield* connection.agent['session/new']({ cwd: MOCK_CWD, mcpServers: [] });
      const result = yield* connection.agent['session/set_config_option']({
        configId: 'model',
        sessionId: session.sessionId,
        value: 'other-model',
      });
      assert.strictEqual(field(result.configOptions[0], 'currentValue'), 'other-model');
    }).pipe(Effect.scoped),
  );

  it.effect('exits 0 when stdin closes', () =>
    Effect.gen(function* () {
      const handle = yield* spawnCommand('--scenario=basic-stream');
      yield* Stream.empty.pipe(Stream.run(handle.stdin));
      const code = yield* handle.exitCode;
      assert.strictEqual(Number(code), 0);
    }).pipe(Effect.scoped),
  );

  it.effect('exits 2 on a usage error', () =>
    Effect.gen(function* () {
      const handle = yield* spawnCommand('--scenario=does-not-exist');
      assert.strictEqual(Number(yield* handle.exitCode), 2);
    }).pipe(Effect.scoped),
  );
});

// Real clock: the poll below sleeps, which a TestClock never advances.
liveIt.live('process exits when the scope closes, even with a turn blocked on a gate', () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const handle = yield* Scope.provide(spawnCommand('--scenario=cancel-midstream'), scope);
    const requests = [
      { id: 1, jsonrpc: '2.0', method: 'initialize', params: { clientCapabilities: {}, protocolVersion: 1 } },
      { id: 2, jsonrpc: '2.0', method: 'session/new', params: { cwd: MOCK_CWD, mcpServers: [] } },
      {
        id: 3,
        jsonrpc: '2.0',
        method: 'session/prompt',
        params: { prompt: [{ text: 'go', type: 'text' }], sessionId: 'mock-session-1' },
      },
    ];
    // stdin stays open (never ends), so only scope closure can stop the process.
    yield* Stream.make(...requests.map(request => `${JSON.stringify(request)}\n`)).pipe(
      Stream.concat(Stream.never),
      Stream.encodeText,
      Stream.run(handle.stdin),
      Effect.forkIn(scope),
    );
    // The turn streams 'before-gate' then blocks on the gate: wait until the prompt is in flight.
    yield* Stream.runHead(Stream.decodeText(handle.stdout).pipe(Stream.filter(chunk => chunk.includes('before-gate'))));

    const pid = Number(handle.pid);
    yield* Scope.close(scope, Exit.void);

    const alive = () =>
      Effect.sync(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      });
    yield* alive().pipe(
      Effect.repeat({ schedule: Schedule.spaced('25 millis'), until: isAlive => !isAlive }),
      Effect.timeout('5 seconds'),
    );
    assert.isFalse(yield* alive());
  }).pipe(Effect.provide(NodeServices.layer)),
);
