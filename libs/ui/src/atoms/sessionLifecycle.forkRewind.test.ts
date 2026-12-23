import { assert, describe, it } from '@effect/vitest';
import { Effect, Fiber, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { systemError } from 'effect/PlatformError';
import type { AtomRegistry } from 'effect/reactivity';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { initialSessionSnapshot } from '../host/acpSessionBootstrap.ts';
import { AgentCapabilityMissing } from '../host/agentCapabilities.ts';
import { ImageAttachmentRejected } from '../host/composerImageAttachment.ts';
import { reduceSessionUpdate } from '../host/sessionUpdateReducer.ts';
import type { UserMessageImageRef } from '../host/sessionUpdateReducer.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { composerAtom, composerFocusEndAtom, createComposerAtoms } from './composer.atoms.ts';
import { editFromHere } from './editFromHere.ts';
import { advertise, CODEX, freshRegistry, gated, installFakeAgent } from './fakeAgent.testing.ts';
import type { FakeAgentOpts } from './fakeAgent.testing.ts';
import { updateHarnessSnapshot } from './harnessSnapshot.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { SessionRewindCursorUnavailable, SessionRewindRefused, SessionRewindRunningTurn } from './sessionLifecycle.ts';

const target = { launchTarget: CODEX, sessionId: 's1' } as const;
const edit = (itemId: 'one' | 'two') => ({ ...target, cursorId: `before:${itemId}`, itemId });
const PNG = 'aGVsbG8=';
/** Only `/proj/disk.png` is still on disk. */
const disk = layerNoop({
  exists: () => Effect.succeed(true),
  readFile: path =>
    path === '/proj/disk.png'
      ? Effect.succeed(new Uint8Array([1, 2, 3]))
      : Effect.fail(systemError({ _tag: 'NotFound', method: 'readFile', module: 'FileSystem' })),
});
/** Replace the second user message of the seeded transcript. */
const setMessage = (
  registry: AtomRegistry.AtomRegistry,
  patch: { readonly text?: string; readonly images?: readonly UserMessageImageRef[] },
) => {
  updateHarnessSnapshot(registry, CODEX, current => {
    const session = current.sessions.s1;
    const items = session.transcript.items.map(item => (item.id === 'two' ? { ...item, ...patch } : item)) as never;
    return { ...current, sessions: { s1: { ...session, transcript: { ...session.transcript, items } } } };
  });
};
const setup = Effect.fnUntraced(function* (
  options: FakeAgentOpts = {},
  flags: { readonly advertised?: boolean; readonly running?: boolean } = {},
) {
  const { advertised = true, running = false } = flags;
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, { ...options, rewind: true });
  const recording = makeRecordingAnalytics();
  const atoms = createSessionLifecycleAtoms(createHostRuntime(Layer.mergeAll(mockHostLayer, disk, recording.layer)));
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
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
  const runtime = createHostRuntime(Layer.mergeAll(mockHostLayer, disk, recording.layer));
  const composer = createComposerAtoms(runtime);
  return {
    atoms,
    attachments: () => registry.get(composerAtom).attachments,
    calls,
    composer,
    draft: () => registry.get(composerAtom).draft,
    type: (draft: string) => runAtomFn(registry, composer.editComposerAtomFn, { draft }),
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
  it.effect('rewinds, trims the transcript and recalls the prompt into an empty draft', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      assert.strictEqual(s.snapshot().sessions.s1.transcript.items.length, 1);
      assert.strictEqual(s.draft(), 'two');
      assert.strictEqual(s.registry.get(composerFocusEndAtom), 's1');
      assert.isUndefined(s.snapshot().sessions.s1.pendingClientRequest);
      assert.deepStrictEqual(summarize(s.events), [
        { name: 'session_rewound_for_edit', properties: { launch_target: CODEX } },
      ]);
    }).pipe(Effect.scoped),
  );
  it.effect('preserves transcript on refusal', () =>
    Effect.gen(function* () {
      const s = yield* setup({ rewindResponse: { rewound: false, reason: 'busy' } });
      const before = s.snapshot().sessions.s1.transcript;
      const error = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.instanceOf(error, SessionRewindRefused);
      assert.strictEqual(error.reason, 'busy');
      assert.strictEqual(s.snapshot().sessions.s1.transcript, before);
      assert.strictEqual(s.draft(), '');
      assert.isUndefined(s.snapshot().sessions.s1.pendingClientRequest);
      assert.deepStrictEqual(s.events, []);
    }).pipe(Effect.scoped),
  );
  it.effect('refuses an unresolvable cursor before any RPC', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const error = yield* Effect.flip(
        runAtomFn(s.registry, s.atoms.editFromHereAtomFn, { ...edit('two'), cursorId: 'before:gone' }),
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
        const error = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
        if (running) assert.instanceOf(error, SessionRewindRunningTurn);
        else assert.instanceOf(error, AgentCapabilityMissing);
        assert.deepStrictEqual(s.calls, []);
        assert.deepStrictEqual(s.events, []);
      }).pipe(Effect.scoped),
    );
  }
  it.effect('appends the recalled prompt after the draft with a blank line', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.type('my draft');
      setMessage(s.registry, { text: '**bold**  two\n    code [@a.ts](file:///proj/a.ts) /review' });
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.strictEqual(s.draft(), 'my draft\n\n**bold**  two\n    code [@a.ts](file:///proj/a.ts) /review');
    }).pipe(Effect.scoped),
  );

  it.effect('recalls the first message and strips generated replay context', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      setMessage(s.registry, {
        text: '<system-reminder>r</system-reminder>\nfix  it\n<context ref="file:///a">body</context>',
      });
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.strictEqual(s.draft(), 'fix  it');
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('one'));
      assert.strictEqual(s.draft(), 'fix  it\n\none');
      assert.lengthOf(s.snapshot().sessions.s1.transcript.items, 0);
    }).pipe(Effect.scoped),
  );

  it.effect('restores images of an image-only prompt alongside existing attachments', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.type('keep');
      const kept = {
        byteLength: 5,
        id: 'kept',
        mimeType: 'image/png',
        name: 'kept.png',
        previewDataUrl: `data:image/png;base64,${PNG}`,
        uri: 'file:///proj/kept.png',
      };
      yield* runAtomFn(s.registry, s.composer.editComposerAtomFn, { attachments: [kept] });
      setMessage(s.registry, {
        images: [
          { mimeType: 'image/png', name: 'kept.png', previewDataUrl: kept.previewDataUrl, uri: kept.uri },
          { mimeType: 'image/png', name: 'inline.png', previewDataUrl: kept.previewDataUrl },
          { mimeType: 'image/png', name: 'disk.png', uri: 'file:///proj/disk.png' },
        ],
        text: '',
      });
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.strictEqual(s.draft(), 'keep');
      assert.deepStrictEqual(
        s.attachments().map(a => [a.name, a.byteLength, a.uri]),
        [
          ['kept.png', 5, 'file:///proj/kept.png'],
          ['inline.png', 5, undefined],
          ['disk.png', 3, 'file:///proj/disk.png'],
        ],
      );
    }).pipe(Effect.scoped),
  );

  for (const [name, images] of [
    ['an unavailable image', [{ mimeType: 'image/png', name: 'gone.png', uri: 'file:///proj/gone.png' }]],
    ['an image with no recoverable source', [{ mimeType: 'image/png', name: 'gone.png' }]],
    [
      'too many images',
      Array.from({ length: 11 }, () => ({ mimeType: 'image/png', previewDataUrl: `data:image/png;base64,${PNG}` })),
    ],
  ] as const) {
    it.effect(`stops before Rewind for ${name}`, () =>
      Effect.gen(function* () {
        const s = yield* setup();
        yield* s.type('mine');
        setMessage(s.registry, { images });
        const error = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
        assert.instanceOf(error, ImageAttachmentRejected);
        assert.deepStrictEqual(s.calls, []);
        assert.deepStrictEqual(s.events, []);
        assert.strictEqual(s.draft(), 'mine');
        assert.lengthOf(s.attachments(), 0);
        assert.lengthOf(s.snapshot().sessions.s1.transcript.items, 2);
        assert.isUndefined(s.snapshot().sessions.s1.pendingClientRequest);
      }).pipe(Effect.scoped),
    );
  }

  it.effect('gates Send, editing and a duplicate while pending, and updates only the original Session', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { ...current.sessions, s2: initialSessionSnapshot('s2', 'active') },
      }));
      const first = yield* Effect.forkChild(editFromHere(s.registry, edit('two')).pipe(Effect.provide(mockHostLayer)));
      yield* gate.started;
      yield* s.type('typed');
      const pending = s.registry.get(composerAtom);
      assert.isFalse(pending.canEdit);
      assert.deepStrictEqual(pending.action, { _tag: 'Unavailable', reason: 'PendingClientRequest' });
      yield* runAtomFn(s.registry, s.composer.submitComposerAtomFn, undefined);
      const duplicate = yield* Effect.flip(editFromHere(s.registry, edit('two')).pipe(Effect.provide(mockHostLayer)));
      assert.instanceOf(duplicate, SessionRewindRunningTurn);
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 's2' });
      assert.isTrue(s.registry.get(composerAtom).canEdit);
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(first));
      assert.strictEqual(s.draft(), '');
      assert.isUndefined(s.registry.get(composerFocusEndAtom));
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
      assert.strictEqual(s.draft(), 'typed\n\ntwo');
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
    }).pipe(Effect.scoped),
  );
  it.effect('returns a Queued message to the draft instead of sending it', () =>
    Effect.gen(function* () {
      const s = yield* setup({}, { running: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, steeringSupported: true },
      }));
      yield* s.type('queued');
      const queued = yield* Effect.forkChild(runAtomFn(s.registry, s.composer.submitComposerAtomFn, 'queue'), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      assert.strictEqual(s.registry.get(composerAtom).queued?.draft, 'queued');
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: undefined } },
      }));
      yield* editFromHere(s.registry, edit('two')).pipe(Effect.provide(mockHostLayer));
      yield* Fiber.join(queued);
      assert.strictEqual(s.draft(), 'queued\n\ntwo');
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
    }).pipe(Effect.scoped),
  );

  it.effect('dispatches nothing when the message changes while an image is read', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup();
      setMessage(s.registry, { images: [{ mimeType: 'image/png', uri: 'file:///proj/disk.png' }] });
      const slowDisk = layerNoop({ readFile: () => Effect.as(gate.during, new Uint8Array([1])) });
      const running = yield* Effect.forkChild(
        editFromHere(s.registry, edit('two')).pipe(Effect.provide(Layer.merge(mockHostLayer, slowDisk)), Effect.flip),
      );
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, transcript: initialSessionSnapshot('s1', 'active').transcript } },
      }));
      yield* gate.release;
      assert.instanceOf(yield* Fiber.join(running), SessionRewindCursorUnavailable);
      assert.deepStrictEqual(s.calls, []);
      assert.strictEqual(s.draft(), '');
    }).pipe(Effect.scoped),
  );
});
