import { posix } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { makeAcpError } from '@lib/effect-acp';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { AgentCapabilityMissing } from '@lib/orchestration/harness/agentCapabilities';
import { ImageAttachmentRejected } from '@lib/orchestration/harness/composerImageAttachment';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { markSessionInactive } from '@lib/orchestration/harness/harnessStateTransitions';
import { reduceSessionUpdate, rewindCursorForItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { UserMessageImageRef } from '@lib/orchestration/harness/sessionUpdateReducer';
import { initialSubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { Effect, Fiber, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { systemError } from 'effect/PlatformError';
import type { AtomRegistry } from 'effect/reactivity';
import { TestClock } from 'effect/testing';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import type { CommandInput } from '../host/hubControl.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { cancelPrompt } from './chat.atoms.ts';
import { composerAtom, composerFocusEndAtom, createComposerAtoms } from './composer.atoms.ts';
import { editFromHere } from './editFromHere.ts';
import type { EditFromHereArg } from './editFromHere.ts';
import { advertise, CODEX, freshRegistry, gated, installFakeAgent } from './fakeAgent.testing.ts';
import type { FakeAgentOpts } from './fakeAgent.testing.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { rewindCursorForItemAtom } from './messageActions.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { selectedActiveSessionAtom } from './selectedActiveSession.atoms.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import {
  activateSession,
  deactivateSession,
  SessionCloseBlocked,
  SessionRewindCursorUnavailable,
  SessionRewindRefused,
  SessionRewindRunningTurn,
  SessionRewindUnavailable,
} from './sessionLifecycle.ts';
import { deleteSession } from './sessionTeardown.ts';

const target = { launchTarget: CODEX, sessionId: 's1' } as const;
const edit = (itemId: 'one' | 'two') => ({ ...target, cursorId: `before:${itemId}`, itemId });
const PNG = 'aGVsbG8=';
// The mock Host's Path is POSIX on every platform.
const CWD = posix.resolve('/proj');
const DISK = posix.join(CWD, 'disk.png');
const fileUri = (name: string) => `file://${posix.join(CWD, name)}`;
/** Only `disk.png` is still readable; `a.ts` is a text file and `src` a directory. */
const disk = layerNoop({
  exists: () => Effect.succeed(true),
  stat: path => Effect.succeed({ size: 3n, type: path.endsWith('src') ? 'Directory' : 'File' } as never),
  readFile: path =>
    path === DISK || path === posix.join(CWD, 'a.ts')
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
  const host = Layer.mergeAll(mockHostLayer, disk, recording.layer);
  const runtime = createHostRuntime(host);
  const atoms = createSessionLifecycleAtoms(runtime);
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
    sessionHistory: [{ cwd: CWD, sessionId: 's1', title: 'Old' }],
    sessions: {
      s1: {
        ...initialSessionSnapshot('s1', 'active'),
        cwd: CWD,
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
  const composer = createComposerAtoms(runtime);
  return {
    atoms,
    attachments: () => registry.get(composerAtom).attachments,
    calls,
    composer,
    host,
    run: (arg: EditFromHereArg) => editFromHere(registry, arg).pipe(Effect.provide(host)),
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
        cwd: CWD,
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
      yield* runAtomFn(s.registry, s.atoms.forkSessionAtomFn, { ...target, cwd: CWD });
      assert.includeMembers(s.calls, ['fork:s1', 'load:fork-1']);
      assert.strictEqual(s.snapshot().sessions['fork-1'].status, 'active');
      assert.isUndefined(received[0].meta);
      assert.deepStrictEqual(summarize(s.events), [{ name: 'session_forked', properties: { launch_target: CODEX } }]);
    }).pipe(Effect.scoped),
  );
  it.effect('confirms Rewind against the selected Provider and its current cursor when session IDs collide', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const { registry } = s;
      const other = { launchTarget: 'claude-agent-acp', sessionId: target.sessionId } as const;
      const otherCwd = posix.resolve('/other');
      updateHarnessSnapshot(registry, other.launchTarget, current => ({
        ...current,
        agentCapabilities: s.snapshot().agentCapabilities,
        sessions: { s1: { ...s.snapshot().sessions.s1, cwd: otherCwd } },
      }));
      registry.set(hubSessionModeAtom, true);
      const requests: CommandInput[] = [];
      let failImage = false;
      registry.set(hubControlAtom, {
        instance: Symbol('Hub'),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
        patchSettings: () => Effect.succeed(undefined),
        command: command =>
          Effect.sync(() => {
            requests.push(command);
            return { type: 'commandResult', commandId: 'rewind', status: failImage ? 'image-failed' : 'ok' };
          }),
      });

      registry.set(selectedAtom, { ...other, _tag: 'Session' });
      const active = registry.get(selectedActiveSessionAtom);
      assert.deepStrictEqual(active, { ...other, cwd: otherCwd });
      const cursorId = registry.get(rewindCursorForItemAtom('two'));
      assert.strictEqual(cursorId, 'before:two');
      const confirmed = { ...other, cursorId: cursorId!, itemId: 'two' };
      registry.set(selectedAtom, { ...target, _tag: 'Session' });
      assert.instanceOf(yield* Effect.flip(s.run(confirmed)), SessionRewindCursorUnavailable);

      registry.set(selectedAtom, { ...other, _tag: 'Session' });
      assert.instanceOf(yield* Effect.flip(s.run({ ...confirmed, cursorId: 'stale' })), SessionRewindCursorUnavailable);
      assert.deepStrictEqual(requests, []);
      assert.isTrue(yield* s.run(confirmed));
      assert.deepStrictEqual(requests, [{ op: 'rewind', input: confirmed }]);
      failImage = true;
      assert.instanceOf(yield* Effect.flip(s.run(confirmed)), ImageAttachmentRejected);
    }).pipe(Effect.scoped),
  );
  it.effect('clearing a Session reports the selection change to the Hub', () =>
    Effect.gen(function* () {
      const { registry, atoms } = yield* setup();
      registry.set(hubSessionModeAtom, true);
      const selections: unknown[] = [];
      registry.set(hubControlAtom, {
        instance: Symbol('Hub'),
        select: selection =>
          Effect.sync(() => {
            selections.push(selection);
          }),
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
        patchSettings: () => Effect.succeed(undefined),
        command: () => Effect.succeed(undefined),
      });
      yield* runAtomFn(registry, atoms.clearSelectedAtomFn, undefined);
      assert.isUndefined(registry.get(selectedAtom));
      assert.deepStrictEqual(selections, [null]);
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
  it.effect('invalidates only the exact cursor rejected as absent from current rewind history', () =>
    Effect.gen(function* () {
      const s = yield* setup({
        rewindResponse: makeAcpError(
          -32602,
          'Invalid params: Cursor before:two is not a rewind position of session s1',
          { cursorId: 'before:two' },
        ),
      });
      yield* s.type('keep this draft');
      const beforeItems = s.snapshot().sessions.s1.transcript.items;
      assert.isFalse(yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      assert.deepStrictEqual(s.snapshot().sessions.s1.transcript.items.slice(0, beforeItems.length), beforeItems);
      assert.isFalse(s.snapshot().sessions.s1.transcript.cursors.has('before:two'));
      assert.strictEqual(s.draft(), 'keep this draft');
      assert.deepStrictEqual(s.events, []);
      const retry = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.instanceOf(retry, SessionRewindCursorUnavailable);
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      updateHarnessSnapshot(s.registry, CODEX, current => {
        const session = current.sessions.s1;
        const transcript = reduceSessionUpdate(session.transcript, {
          sessionUpdate: 'cursor_update',
          cursorId: 'fresh:two',
          capabilities: { rewind: {} },
          anchor: { type: 'user_message', messageId: 'two', position: 'before' },
        });
        return { ...current, sessions: { s1: { ...session, transcript } } };
      });
      assert.strictEqual(rewindCursorForItem(s.snapshot().sessions.s1.transcript, 'two')?.cursorId, 'fresh:two');
      const staleConfirmation = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.instanceOf(staleConfirmation, SessionRewindCursorUnavailable);
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
    }).pipe(Effect.scoped),
  );
  it.effect('keeps a cursor that was reannounced while its Rewind was in flight', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({
        duringRewind: gate.during,
        rewindResponse: makeAcpError(
          -32602,
          'Invalid params: Cursor before:two is not a rewind position of session s1',
          { cursorId: 'before:two' },
        ),
      });
      const rewinding = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => {
        const session = current.sessions.s1;
        const transcript = reduceSessionUpdate(session.transcript, {
          sessionUpdate: 'cursor_update',
          cursorId: 'before:two',
          capabilities: { rewind: {} },
          anchor: { type: 'user_message', messageId: 'two', position: 'before' },
        });
        return { ...current, sessions: { s1: { ...session, transcript } } };
      });
      yield* gate.release;
      yield* Fiber.join(rewinding);
      assert.isTrue(s.snapshot().sessions.s1.transcript.cursors.has('before:two'));
    }).pipe(Effect.scoped),
  );
  it.effect('does not invalidate a cursor for an unrelated Invalid params response', () =>
    Effect.gen(function* () {
      const s = yield* setup({ rewindResponse: makeAcpError(-32602, 'Invalid params') });
      assert.isFalse(yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.isTrue(s.snapshot().sessions.s1.transcript.cursors.has('before:two'));
      assert.strictEqual(s.draft(), '');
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
      setMessage(s.registry, { text: `**bold**  two\n    code [@a.ts](${fileUri('a.ts')}) /review` });
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.strictEqual(s.draft(), `my draft\n\n**bold**  two\n    code [@a.ts](${fileUri('a.ts')}) /review`);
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
        uri: fileUri('kept.png'),
      };
      yield* runAtomFn(s.registry, s.composer.editComposerAtomFn, { attachments: [kept] });
      setMessage(s.registry, {
        images: [
          { mimeType: 'image/png', name: 'kept.png', previewDataUrl: kept.previewDataUrl, uri: kept.uri },
          { mimeType: 'image/png', name: 'inline.png', previewDataUrl: kept.previewDataUrl },
          { mimeType: 'image/png', name: 'disk.png', uri: fileUri('disk.png') },
        ],
        text: '',
      });
      yield* runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two'));
      assert.strictEqual(s.draft(), 'keep');
      assert.deepStrictEqual(
        s.attachments().map(a => [a.name, a.byteLength, a.uri]),
        [
          ['kept.png', 5, fileUri('kept.png')],
          ['image-2.png', 5, undefined],
          ['disk.png', 3, fileUri('disk.png')],
        ],
      );
    }).pipe(Effect.scoped),
  );

  for (const [name, images] of [
    ['an unavailable image', [{ mimeType: 'image/png', name: 'gone.png', uri: fileUri('gone.png') }]],
    ['an image with no recoverable source', [{ mimeType: 'image/png', name: 'gone.png' }]],
    ['a malformed file URI', [{ mimeType: 'image/png', name: 'private words', uri: 'file://[' }]],
    [
      'an unsupported inline type',
      [{ mimeType: 'image/png', name: 'private words', previewDataUrl: `data:private/words;base64,${PNG}` }],
    ],
    [
      'an oversized labelled image',
      [
        {
          mimeType: 'image/png',
          name: 'private words',
          previewDataUrl: `data:image/png;base64,${'AAAA'.repeat(1_800_000)}`,
        },
      ],
    ],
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
        assert.notInclude(error.message, 'private');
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
      const first = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      yield* s.type('typed');
      const pending = s.registry.get(composerAtom);
      assert.isFalse(pending.canEdit);
      assert.deepStrictEqual(pending.action, { _tag: 'Unavailable', reason: 'PendingClientRequest' });
      yield* runAtomFn(s.registry, s.composer.submitComposerAtomFn, undefined);
      const duplicate = yield* Effect.flip(s.run(edit('two')));
      assert.instanceOf(duplicate, SessionRewindUnavailable);
      assert.strictEqual(duplicate.reason, 'rewind');
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 's2' });
      assert.isTrue(s.registry.get(composerAtom).canEdit);
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(first));
      assert.strictEqual(s.draft(), '');
      assert.isUndefined(s.registry.get(composerFocusEndAtom));
      s.registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });
      // The mid-Rewind write was dropped.
      assert.strictEqual(s.draft(), 'two');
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
      yield* s.run(edit('two'));
      yield* Fiber.join(queued);
      assert.strictEqual(s.draft(), 'queued\n\ntwo');
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
    }).pipe(Effect.scoped),
  );

  it.effect('dispatches nothing when the message changes while an image is read', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup();
      setMessage(s.registry, { images: [{ mimeType: 'image/png', uri: fileUri('disk.png') }] });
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

  it.effect('dispatches nothing when a chunk extends the message while an image is read', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup();
      setMessage(s.registry, { images: [{ mimeType: 'image/png', uri: fileUri('disk.png') }] });
      const slowDisk = layerNoop({ readFile: () => Effect.as(gate.during, new Uint8Array([1])) });
      const running = yield* Effect.forkChild(
        editFromHere(s.registry, edit('two')).pipe(Effect.provide(Layer.merge(mockHostLayer, slowDisk)), Effect.flip),
      );
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: {
          s1: {
            ...current.sessions.s1,
            transcript: reduceSessionUpdate(current.sessions.s1.transcript, {
              sessionUpdate: 'user_message_chunk',
              messageId: 'two',
              content: { type: 'text', text: ' more' },
            }),
          },
        },
      }));
      yield* gate.release;
      assert.instanceOf(yield* Fiber.join(running), SessionRewindCursorUnavailable);
      assert.deepStrictEqual(s.calls, []);
      assert.strictEqual(s.draft(), '');
    }).pipe(Effect.scoped),
  );

  it.effect('does not attach image links from generated context', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const link = `[shot](${fileUri('missing.png')})`;
      for (const text of [`\n<context ref="file:///a"> ${link} </context>\n<context>`, link, '</context>']) {
        updateHarnessSnapshot(s.registry, CODEX, current => ({
          ...current,
          sessions: {
            s1: {
              ...current.sessions.s1,
              transcript: reduceSessionUpdate(current.sessions.s1.transcript, {
                sessionUpdate: 'user_message_chunk',
                messageId: 'two',
                content: { type: 'text', text },
              }),
            },
          },
        }));
      }
      assert.isTrue(yield* s.run(edit('two')));
      assert.strictEqual(s.draft(), 'two');
      assert.deepStrictEqual(s.attachments(), []);
    }).pipe(Effect.scoped),
  );

  it.effect('trims even when the Agent retracts the cursor before answering', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      const running = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: {
          s1: {
            ...current.sessions.s1,
            transcript: reduceSessionUpdate(current.sessions.s1.transcript, {
              sessionUpdate: 'cursor_update',
              cursorId: 'before:two',
              capabilities: null,
              anchor: { type: 'user_message', messageId: 'two', position: 'before' },
            }),
          },
        },
      }));
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(running));
      assert.lengthOf(s.snapshot().sessions.s1.transcript.items, 1);
      assert.strictEqual(s.draft(), 'two');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses while a subagent works in the background', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        subagents: { c1: { ...initialSubagentSnapshot('c1', 's1'), state: { state: 'running' } } },
      }));
      assert.instanceOf(yield* Effect.flip(s.run(edit('two'))), SessionRewindRunningTurn);
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('leaves the draft and the Queued message alone when the image preflight fails', () =>
    Effect.gen(function* () {
      const s = yield* setup({}, { running: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, steeringSupported: true },
      }));
      setMessage(s.registry, { images: [{ mimeType: 'image/png' }] });
      yield* s.type('queued');
      yield* Effect.forkChild(runAtomFn(s.registry, s.composer.submitComposerAtomFn, 'queue'), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: undefined } },
      }));
      assert.instanceOf(yield* Effect.flip(s.run(edit('two'))), ImageAttachmentRejected);
      assert.strictEqual(s.draft(), '');
      assert.notInclude(s.calls, 'rewind:s1:before:two');
    }).pipe(Effect.scoped),
  );

  it.effect('holds an image attached during the edit until it ends, then applies the cap', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      setMessage(s.registry, {
        images: Array.from({ length: 10 }, () => ({
          mimeType: 'image/png',
          previewDataUrl: `data:image/png;base64,${PNG}`,
        })),
      });
      const running = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      const attach = yield* Effect.forkChild(
        Effect.flip(
          runAtomFn(s.registry, s.composer.attachComposerImagesAtomFn, { _tag: 'Paths' as const, paths: [DISK] }),
        ),
        { startImmediately: true },
      );
      yield* Effect.yieldNow;
      assert.lengthOf(s.attachments(), 0);
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(running));
      assert.instanceOf(yield* Fiber.join(attach), ImageAttachmentRejected);
      assert.lengthOf(s.attachments(), 10);
    }).pipe(Effect.scoped),
  );

  it.effect('recalls a prompt sent from this webview exactly as typed', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const text = '    indented <context>mine</context>\n';
      updateHarnessSnapshot(s.registry, CODEX, current => {
        const session = current.sessions.s1;
        const items = session.transcript.items.map(item =>
          item.id === 'two' ? { ...item, startedAt: 1, text } : item,
        );
        return { ...current, sessions: { s1: { ...session, transcript: { ...session.transcript, items } } } };
      });
      yield* s.run(edit('two'));
      assert.strictEqual(s.draft(), text);
    }).pipe(Effect.scoped),
  );

  it.effect('recalls Filesystem Mentions replayed as the structured blocks that were sent', () =>
    Effect.gen(function* () {
      const promptBlocks: NonNullable<FakeAgentOpts['promptBlocks']> = [];
      let replay = Effect.void;
      const s = yield* setup({ duringLoad: Effect.suspend(() => replay), promptBlocks });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, promptEmbeddedContext: true },
      }));
      const sent = `see [@a.ts](${fileUri('a.ts')}) and [@src](${fileUri('src')})`;
      yield* s.type(sent);
      yield* runAtomFn(s.registry, s.composer.submitComposerAtomFn, undefined);
      assert.deepStrictEqual(
        promptBlocks[0].map(block => block.type),
        ['text', 'resource', 'text', 'resource_link'],
      );
      const fold = makeHarnessEventFold({
        launchTarget: CODEX,
        registry: s.registry,
        runFork: () => undefined,
        setModelPickerPrefs: () => undefined,
      });
      replay = Effect.sync(() => {
        for (const content of promptBlocks[0]) {
          fold.onSessionUpdate('s1', { sessionUpdate: 'user_message_chunk', messageId: 'two', content });
        }
        fold.onSessionUpdate('s1', {
          sessionUpdate: 'cursor_update',
          cursorId: 'before:two',
          capabilities: { rewind: {} },
          anchor: { type: 'user_message', messageId: 'two', position: 'before' },
        });
      });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: CWD } },
      }));
      yield* activateSession(s.registry, target).pipe(Effect.provide(s.host));
      yield* s.run(edit('two'));
      assert.strictEqual(s.draft(), sent);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses while a permission is pending', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingPermission: {} as never } },
      }));
      const error = yield* Effect.flip(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      assert.instanceOf(error, SessionRewindUnavailable);
      assert.strictEqual(error.reason, 'interaction');
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses before dispatch when a permission arrives while an image is read', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup();
      setMessage(s.registry, { images: [{ mimeType: 'image/png', uri: fileUri('disk.png') }] });
      const slowDisk = layerNoop({ readFile: () => Effect.as(gate.during, new Uint8Array([1])) });
      const running = yield* Effect.forkChild(
        editFromHere(s.registry, edit('two')).pipe(Effect.provide(Layer.merge(mockHostLayer, slowDisk)), Effect.flip),
      );
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingPermission: {} as never } },
      }));
      yield* gate.release;
      assert.instanceOf(yield* Fiber.join(running), SessionRewindUnavailable);
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('checks the merged caps for a text-only recall', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const attachments = Array.from({ length: 11 }, (_, i) => ({
        byteLength: 5,
        id: String(i),
        mimeType: 'image/png',
        name: 'a.png',
        previewDataUrl: `data:image/png;base64,${PNG}`,
      }));
      yield* runAtomFn(s.registry, s.composer.editComposerAtomFn, { attachments });
      assert.instanceOf(yield* Effect.flip(s.run(edit('two'))), ImageAttachmentRejected);
      assert.deepStrictEqual(s.calls, []);
    }).pipe(Effect.scoped),
  );

  it.effect('closes only after a pending Rewind ends, and starts no new one meanwhile', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      const rewinding = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      const closing = yield* Effect.forkChild(deactivateSession(s.registry, target).pipe(Effect.provide(s.host)), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      assert.strictEqual(s.snapshot().sessions.s1.status, 'active');
      assert.strictEqual(s.snapshot().sessions.s1.pendingClientRequest, 'rewind');
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(rewinding));
      yield* Fiber.join(closing);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
      assert.isUndefined(s.snapshot().sessions.s1.pendingCloses);
      assert.strictEqual(s.draft(), '');
    }).pipe(Effect.scoped),
  );

  it.effect('releases only its own request', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      const running = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, rewindOwner: 'newer' } },
      }));
      yield* gate.release;
      yield* Fiber.join(running);
      assert.strictEqual(s.snapshot().sessions.s1.pendingClientRequest, 'rewind');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a replayed prompt whose SVG image cannot be restored', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      updateHarnessSnapshot(s.registry, CODEX, current => {
        const session = current.sessions.s1;
        let { transcript } = initialSessionSnapshot('s1', 'active');
        for (const content of [
          { type: 'text', text: 'look' },
          { type: 'image', mimeType: 'image/svg+xml', data: PNG },
        ]) {
          transcript = reduceSessionUpdate(transcript, {
            sessionUpdate: 'user_message_chunk',
            messageId: 'two',
            content,
          });
        }
        transcript = reduceSessionUpdate(transcript, {
          sessionUpdate: 'cursor_update',
          cursorId: 'before:two',
          capabilities: { rewind: {} },
          anchor: { type: 'user_message', messageId: 'two', position: 'before' },
        });
        return { ...current, sessions: { s1: { ...session, transcript } } };
      });
      assert.instanceOf(yield* Effect.flip(s.run(edit('two'))), ImageAttachmentRejected);
      assert.deepStrictEqual(s.calls, []);
      assert.strictEqual(s.draft(), '');
    }).pipe(Effect.scoped),
  );

  it.effect('fails the close without session/close while the Rewind stays pending', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      const rewinding = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      const closing = yield* Effect.forkChild(
        deactivateSession(s.registry, target).pipe(Effect.provide(s.host), Effect.flip),
        { startImmediately: true },
      );
      yield* TestClock.adjust('30 seconds');
      assert.instanceOf(yield* Fiber.join(closing), SessionCloseBlocked);
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'active');
      assert.strictEqual(s.snapshot().sessions.s1.pendingClientRequest, 'rewind');
      assert.isUndefined(s.snapshot().sessions.s1.pendingCloses);
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(rewinding));
      assert.isUndefined(s.snapshot().sessions.s1.rewindOwner);
    }).pipe(Effect.scoped),
  );

  it.effect('does not trim the Session that replaced the one it was rewinding', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      yield* s.type('keep');
      const running = yield* Effect.forkChild(runAtomFn(s.registry, s.atoms.editFromHereAtomFn, edit('two')));
      yield* gate.started;
      updateHarnessSnapshot(s.registry, CODEX, current => markSessionInactive(current, 's1'));
      assert.isUndefined(s.snapshot().sessions.s1.rewindOwner);
      yield* gate.release;
      assert.isFalse(yield* Fiber.join(running));
      assert.lengthOf(s.snapshot().sessions.s1.transcript.items, 2);
      assert.strictEqual(s.draft(), 'keep');
      assert.isUndefined(s.registry.get(composerFocusEndAtom));
      assert.deepStrictEqual(s.events, []);
    }).pipe(Effect.scoped),
  );

  it.effect('leaves the Queued message in place when the turn is cancelled during a Rewind', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during }, { running: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, steeringSupported: true },
      }));
      yield* s.type('queued');
      const queued = yield* Effect.forkChild(runAtomFn(s.registry, s.composer.submitComposerAtomFn, 'queue'), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: undefined } },
      }));
      const running = yield* Effect.forkChild(s.run(edit('two')), { startImmediately: true });
      yield* gate.started;
      const before = s.registry.get(composerAtom);
      yield* cancelPrompt(s.registry, target).pipe(Effect.provide(s.host));
      assert.strictEqual(s.draft(), before.draft);
      assert.strictEqual(s.registry.get(composerAtom).queued, before.queued);
      yield* gate.release;
      yield* Fiber.join(running);
      yield* Fiber.join(queued);
    }).pipe(Effect.scoped),
  );

  it.effect('lists an image once when the Queued message and the draft both hold it', () =>
    Effect.gen(function* () {
      const s = yield* setup({}, { running: true });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        agentCapabilities: { ...current.agentCapabilities, steeringSupported: true },
      }));
      const shared = {
        byteLength: 5,
        id: 'shared',
        mimeType: 'image/png',
        name: 'shared.png',
        previewDataUrl: `data:image/png;base64,${PNG}`,
        uri: fileUri('shared.png'),
      };
      yield* runAtomFn(s.registry, s.composer.editComposerAtomFn, { attachments: [shared] });
      const queued = yield* Effect.forkChild(runAtomFn(s.registry, s.composer.submitComposerAtomFn, 'queue'), {
        startImmediately: true,
      });
      yield* Effect.yieldNow;
      yield* runAtomFn(s.registry, s.composer.editComposerAtomFn, { attachments: [shared] });
      updateHarnessSnapshot(s.registry, CODEX, current => ({
        ...current,
        sessions: { s1: { ...current.sessions.s1, pendingClientRequest: undefined } },
      }));
      yield* s.run(edit('two'));
      yield* Fiber.join(queued);
      assert.deepStrictEqual(
        s.attachments().map(a => a.id),
        ['shared'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('refuses Delete before any teardown while the Rewind is pending', () =>
    Effect.gen(function* () {
      const gate = yield* gated;
      const s = yield* setup({ duringRewind: gate.during });
      const rewinding = yield* Effect.forkChild(s.run(edit('two')));
      yield* gate.started;
      const error = yield* Effect.flip(deleteSession(s.registry, target).pipe(Effect.provide(s.host)));
      assert.instanceOf(error, SessionCloseBlocked);
      assert.deepStrictEqual(s.calls, ['rewind:s1:before:two']);
      assert.lengthOf(s.snapshot().sessionHistory, 1);
      yield* gate.release;
      assert.isTrue(yield* Fiber.join(rewinding));
      assert.strictEqual(s.draft(), 'two');
    }).pipe(Effect.scoped),
  );
});
