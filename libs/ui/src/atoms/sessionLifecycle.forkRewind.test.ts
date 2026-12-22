import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { AgentCapabilityMissing } from '../host/agentCapabilities.ts';
import { reduceSessionUpdate } from '../host/sessionUpdateReducer.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import type { FakeAgentOpts } from './fakeAgent.testing.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { SessionRewindCursorUnavailable, SessionRewindRefused, SessionRewindRunningTurn } from './sessionLifecycle.ts';

const target = { launchTarget: CODEX, sessionId: 's1' } as const;
const setup = Effect.fnUntraced(function* (
  options: FakeAgentOpts = {},
  flags: { readonly advertised?: boolean; readonly running?: boolean } = {},
) {
  const { advertised = true, running = false } = flags;
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, { ...options, rewind: true });
  const recording = makeRecordingAnalytics();
  const atoms = createSessionLifecycleAtoms(createHostRuntime(Layer.merge(mockHostLayer, recording.layer)));
  let { transcript } = initialSessionSnapshot('s1', 'active');
  for (const id of ['one', 'two']) {
    transcript = reduceSessionUpdate(transcript, {
      sessionUpdate: 'user_message_chunk',
      messageId: id,
      content: { type: 'text', text: id },
    });
    transcript = reduceSessionUpdate(transcript, {
      sessionUpdate: 'cursor_update',
      cursorId: `before:${id}`,
      capabilities: { rewind: {} },
      anchor: { type: 'user_message', messageId: id, position: 'before' },
    });
  }
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [{ cwd: '/proj', sessionId: 's1', title: 'Old' }],
    sessions: {
      s1: {
        ...initialSessionSnapshot('s1', 'active'),
        cwd: '/proj',
        transcript,
        ...(running ? { pendingClientRequest: 'prompt' as const } : {}),
      },
    },
  }));
  advertise(registry, CODEX, {
    agentCapabilities: { loadSession: true, sessionCapabilities: { fork: {} } },
    _meta: { jetbrains: { air: { capabilities: advertised ? ['sessionRewind'] : [], version: 1 } } },
  });
  return {
    atoms,
    calls,
    events: recording.events,
    registry,
    snapshot: () => registry.get(backendHarnessSnapshotAtom(CODEX)),
  };
});
describe('fork and rewind', () => {
  it.effect('forks at a message', () =>
    Effect.gen(function* () {
      const received: NonNullable<FakeAgentOpts['mcp']>['received'] = [];
      const s = yield* setup({ mcp: { received } });
      yield* runAtomFn(s.registry, s.atoms.forkSessionAtMessageAtomFn, {
        ...target,
        cwd: '/proj',
        atMessage: { messageId: 'two' },
      });
      assert.includeMembers(s.calls, ['fork:s1', 'load:fork-1']);
      assert.strictEqual(s.snapshot().sessions['fork-1'].status, 'active');
      assert.deepStrictEqual(received[0].meta, { jetbrains: { air: { fork: { version: 1, messageId: 'two' } } } });
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'session_forked_at_message', properties: { launch_target: CODEX } },
      ]);
    }).pipe(Effect.scoped),
  );
  it.effect('forks normally', () =>
    Effect.gen(function* () {
      const received: NonNullable<FakeAgentOpts['mcp']>['received'] = [];
      const s = yield* setup({ mcp: { received } });
      yield* runAtomFn(s.registry, s.atoms.forkSessionAtomFn, { ...target, cwd: '/proj' });
      assert.includeMembers(s.calls, ['fork:s1', 'load:fork-1']);
      assert.strictEqual(s.snapshot().sessions['fork-1'].status, 'active');
      assert.isUndefined(received[0].meta);
      assert.deepStrictEqual(summarize(s.events), [{ name: 'session_forked', properties: { launch_target: CODEX } }]);
    }).pipe(Effect.scoped),
  );
  it.effect('rewinds and trims the transcript', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.atoms.rewindSessionAtomFn, { ...target, cursorId: 'before:two' });
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      assert.strictEqual(s.snapshot().sessions.s1.transcript.items.length, 1);
      assert.deepStrictEqual(summarize(s.events), [{ name: 'session_rewound', properties: { launch_target: CODEX } }]);
    }).pipe(Effect.scoped),
  );
  it.effect('preserves transcript on refusal', () =>
    Effect.gen(function* () {
      const s = yield* setup({ rewindResponse: { rewound: false, reason: 'busy' } });
      const before = s.snapshot().sessions.s1.transcript;
      const error = yield* Effect.flip(
        runAtomFn(s.registry, s.atoms.rewindSessionAtomFn, { ...target, cursorId: 'before:two' }),
      );
      assert.instanceOf(error, SessionRewindRefused);
      assert.strictEqual(error.reason, 'busy');
      assert.strictEqual(s.snapshot().sessions.s1.transcript, before);
      assert.deepStrictEqual(s.events, []);
    }).pipe(Effect.scoped),
  );
  it.effect('refuses an unresolvable cursor before any RPC', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const error = yield* Effect.flip(
        runAtomFn(s.registry, s.atoms.rewindSessionAtomFn, { ...target, cursorId: 'before:gone' }),
      );
      assert.instanceOf(error, SessionRewindCursorUnavailable);
      assert.deepStrictEqual(s.calls, []);
      assert.deepStrictEqual(s.events, []);
    }).pipe(Effect.scoped),
  );
  for (const running of [true, false]) {
    it.effect(running ? 'refuses during a prompt' : 'refuses without capability', () =>
      Effect.gen(function* () {
        const s = yield* setup({}, { advertised: running, running });
        const error = yield* Effect.flip(
          runAtomFn(s.registry, s.atoms.rewindSessionAtomFn, { ...target, cursorId: 'before:two' }),
        );
        if (running) assert.instanceOf(error, SessionRewindRunningTurn);
        else assert.instanceOf(error, AgentCapabilityMissing);
        assert.deepStrictEqual(s.calls, []);
        assert.deepStrictEqual(s.events, []);
      }).pipe(Effect.scoped),
    );
  }
});
