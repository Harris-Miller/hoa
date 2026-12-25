import { assert, it } from '@effect/vitest';
import { sessionKey } from '@lib/orchestration/protocol';
import type { SessionFeedState } from '@lib/orchestration/protocol';
import { Deferred, Effect, Fiber, Layer, Stream } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { AtomRegistry } from 'effect/reactivity';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { hubControlAtom, hubFeedsAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';
import { selectedAtom } from './backendState.atoms.ts';
import { composerAtom } from './composer.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import {
  discardUnknownSend,
  failedDraftEditAtom,
  loadSharedPreview,
  readSharedDraft,
  replaceSharedDraft,
  restoreUnknownSend,
  sendAttemptAtom,
  submitSharedDraft,
  toAttachmentReference,
} from './sharedComposer.ts';

const ref = { launchTarget: 'mock-acp', sessionId: 'shared' } as const;
const image = {
  byteLength: 1,
  id: 'image',
  mimeType: 'image/png',
  name: 'image.png',
  previewDataUrl: 'data:image/png;base64,YQ==',
};

const fakeHub = (command: HubControl['command']): HubControl => ({
  command,
  instance: Symbol('test Hub'),
  select: () => Effect.void,
  subscribe: () => Effect.void,
  unsubscribe: () => Effect.void,
  patchSettings: () => Effect.succeed(undefined),
});

it.effect('uses native paths for image references and file URLs for hydrated images', () =>
  Effect.gen(function* () {
    const path = yield* Path;
    const file = path.resolve('images', 'with space #.png');
    const url = yield* path.toFileUrl(file);
    const attachment = yield* toAttachmentReference({ ...image, uri: url.href });
    assert.strictEqual(attachment.uri, file);
    const preview = yield* loadSharedPreview(
      fakeHub(() => Effect.die('Unexpected command')),
      ref,
      attachment,
    );
    assert.strictEqual(preview?.uri, url.href);
    assert.strictEqual(preview?.id, image.id);
    assert.strictEqual(preview?.previewDataUrl, image.previewDataUrl);
  }).pipe(Effect.provide(Layer.merge(mockHostLayer, layerNoop({ readFile: () => Effect.succeed(Uint8Array.of(97)) })))),
);

it.effect('retains a draft when Send awaits an interrupted upload and restores only the displayed revision', () =>
  Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    const started = yield* Deferred.make<undefined>();
    const interrupt = yield* Deferred.make<undefined>();
    const key = sessionKey(ref);
    const publish = (version: number, text: string) => {
      registry.set(
        hubFeedsAtom,
        new Map([
          [
            key,
            {
              recovering: false,
              ref: { ...ref, kind: 'session' },
              state: { draft: { attachments: [], editFloor: version, text, version }, session: null, subagents: {} },
            },
          ],
        ]),
      );
    };
    publish(1, 'Old peer draft');
    registry.set(
      hubControlAtom,
      fakeHub(command => {
        assert.strictEqual(command.op, 'uploadImage');
        return Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(interrupt)),
          Effect.as(undefined),
        );
      }),
    );
    const content = { attachments: [image], draft: 'Keep my changes' };
    const edit = yield* replaceSharedDraft(registry, ref, content).pipe(Effect.forkChild);
    yield* Deferred.await(started);
    const send = yield* submitSharedDraft(registry, ref, 'send').pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    publish(2, 'New peer draft');
    yield* Deferred.succeed(interrupt, undefined);
    yield* Fiber.join(edit);
    yield* Fiber.join(send);
    assert.deepStrictEqual(registry.get(failedDraftEditAtom(key))?.content, content);

    const replacement = fakeHub(command => {
      if (command.op === 'uploadImage') {
        return Effect.succeed({ type: 'commandResult', status: 'ok', commandId: 'upload' });
      }
      assert.strictEqual(command.op, 'replaceDraft');
      if (command.op !== 'replaceDraft') return Effect.die('Unexpected command');
      assert.isTrue(command.input.requireExactVersion);
      return Effect.succeed(
        command.input.version === 2
          ? { type: 'commandResult', status: 'ok', commandId: 'restore', draftVersion: 3 }
          : { type: 'commandResult', status: 'refused', commandId: 'restore' },
      );
    });
    const recovery = registry.get(failedDraftEditAtom(key));
    if (recovery?.instance === undefined) return yield* Effect.die('Expected recovery with Hub');
    registry.set(hubControlAtom, replacement);
    assert.isFalse(yield* restoreUnknownSend(registry, ref, { instance: recovery.instance, version: 2 }, recovery));
    assert.isFalse(yield* restoreUnknownSend(registry, ref, { instance: replacement.instance, version: 1 }, recovery));
    assert.deepStrictEqual(registry.get(failedDraftEditAtom(key))?.content, content);
    assert.isTrue(yield* restoreUnknownSend(registry, ref, { instance: replacement.instance, version: 2 }, recovery));
    assert.isUndefined(registry.get(failedDraftEditAtom(key)));
  }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
);

it.effect('keeps inline preview replies serial when the first reader is interrupted', () =>
  Effect.gen(function* () {
    const firstRequested = yield* Deferred.make<undefined>();
    const firstReply = yield* Deferred.make<undefined>();
    const secondRequested = yield* Deferred.make<undefined>();
    const hub = fakeHub(command =>
      Effect.gen(function* () {
        if (command.op !== 'getImage') return yield* Effect.die('Unexpected command');
        const { id } = command.input;
        if (id === 'first') {
          yield* Deferred.succeed(firstRequested, undefined);
          yield* Deferred.await(firstReply);
        } else {
          yield* Deferred.succeed(secondRequested, undefined);
        }
        return { commandId: id, status: 'ok', type: 'commandResult', image: { ...image, id, data: 'YQ==' } } as const;
      }),
    );
    const first = yield* loadSharedPreview(hub, ref, { ...image, id: 'first' }).pipe(Effect.forkChild);
    yield* Deferred.await(firstRequested);
    yield* Fiber.interrupt(first).pipe(Effect.forkChild);
    const second = yield* loadSharedPreview(hub, ref, { ...image, id: 'second' }).pipe(Effect.forkChild);
    yield* Effect.yieldNow;
    const overlapping = yield* Deferred.isDone(secondRequested);
    yield* Deferred.succeed(firstReply, undefined);
    assert.isFalse(overlapping);
    assert.strictEqual((yield* Fiber.join(second))?.id, 'second');
  }).pipe(Effect.provide(mockHostLayer)),
);

const activeFeed = (registry: AtomRegistry.AtomRegistry, state: SessionFeedState) => {
  registry.set(
    hubFeedsAtom,
    new Map([[sessionKey(ref), { recovering: false, ref: { ...ref, kind: 'session' }, state }]]),
  );
};

it.effect('shows a restored Queue error only for the selected shared draft until the Hub clears it', () =>
  Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    registry.set(hubSessionModeAtom, true);
    registry.set(selectedAtom, { ...ref, _tag: 'Session' });
    const draft = { attachments: [], text: 'Restored message', version: 3 };
    const state = { draft, session: null, subagents: {} };
    activeFeed(registry, { ...state, draft: { ...draft, error: 'image-failed' } });
    assert.strictEqual(registry.get(composerAtom).draft, draft.text);
    assert.include(registry.get(composerAtom).draftError, 'Could not prepare an image');
    registry.set(selectedAtom, { ...ref, _tag: 'Session', sessionId: 'other' });
    assert.isUndefined(registry.get(composerAtom).draftError);
    registry.set(selectedAtom, { ...ref, _tag: 'Session' });
    assert.include(registry.get(composerAtom).draftError, 'Could not prepare an image');
    activeFeed(registry, { ...state, draft: { ...draft, error: 'dispatch-failed' } });
    assert.include(registry.get(composerAtom).draftError, 'Could not send the queued message');
    activeFeed(registry, { ...state, draft: { ...draft, version: 4 } });
    assert.isUndefined(registry.get(composerAtom).draftError);
  }).pipe(Effect.scoped),
);

it.effect('offers the attempted content when a peer edits before Send reaches the Hub', () =>
  Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    const draft = { attachments: [], text: 'My attempt', version: 4 };
    activeFeed(registry, { draft, session: null, subagents: {} });
    const peerDraft = { ...draft, text: 'Peer draft', version: 5 };
    registry.set(
      hubControlAtom,
      fakeHub(command =>
        Effect.sync(() => {
          assert.strictEqual(command.op, 'send');
          if (command.op !== 'send') throw new Error('Expected Send');
          assert.strictEqual(command.input.version, 4);
          activeFeed(registry, { draft: peerDraft, session: null, subagents: {} });
          return { type: 'commandResult', commandId: 'send', status: 'refused' };
        }),
      ),
    );
    yield* submitSharedDraft(registry, ref, 'send');
    assert.deepInclude(registry.get(failedDraftEditAtom(sessionKey(ref))), {
      content: { attachments: [], draft: 'My attempt' },
      reason: 'send-refused',
    });
  }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
);

it.effect.each(['previous Hub', 'same Hub without receipt', 'same Hub with receipt'] as const)(
  'recovers after reconnecting to the %s and sends the newer draft',
  scenario => {
    const analytics = makeRecordingAnalytics();
    return Effect.gen(function* () {
      const registry = yield* Effect.acquireRelease(
        Effect.sync(() => AtomRegistry.make()),
        value =>
          Effect.sync(() => {
            value.dispose();
          }),
      );
      const previous = fakeHub(() => Effect.succeed(undefined));
      registry.set(hubControlAtom, previous);
      const draft = { attachments: [], text: 'Unconfirmed prompt', version: 1 };
      const state = { draft, session: null, subagents: {} };
      activeFeed(registry, state);
      const attempt = sendAttemptAtom(sessionKey(ref));
      const first = yield* submitSharedDraft(registry, ref, 'send').pipe(Effect.forkChild);
      yield* AtomRegistry.toStream(registry, attempt).pipe(
        Stream.filter(value => value?.unknown === true),
        Stream.runHead,
      );
      const recovery = registry.get(attempt);
      if (recovery === undefined) return yield* Effect.die('Expected unconfirmed Send recovery');
      assert.isFalse(yield* discardUnknownSend(registry, ref, recovery));

      const sameHub = scenario !== 'previous Hub';
      const accepted = scenario === 'same Hub with receipt';
      const newer = { ...draft, text: 'New draft after reconnect', version: sameHub ? 2 : 1 };
      const replacement = fakeHub((command, commandId) =>
        Effect.sync(() => {
          if (command.op !== 'send' || commandId === undefined) throw new Error('Expected Send');
          assert.strictEqual(command.input.version, newer.version);
          assert.strictEqual(readSharedDraft(registry, ref).draft, newer.text);
          activeFeed(registry, { ...state, draft: { ...newer, text: '', version: newer.version + 1 } });
          return { commandId, type: 'commandResult', status: 'accepted' };
        }),
      );
      registry.set(hubControlAtom, sameHub ? { ...replacement, instance: previous.instance } : replacement);
      if (sameHub) assert.isFalse(yield* discardUnknownSend(registry, ref, recovery));
      activeFeed(registry, {
        ...state,
        draft: newer,
        ...(accepted ? { acceptedSends: [{ commandId: recovery.commandId, draftVersion: draft.version }] } : {}),
      });
      assert.strictEqual(yield* discardUnknownSend(registry, ref, recovery), !accepted);
      yield* Fiber.join(first);
      assert.strictEqual(readSharedDraft(registry, ref).draft, newer.text);
      yield* submitSharedDraft(registry, ref, 'send');
      const sent = { name: 'prompt_sent', properties: { attachment_count: 0, launch_target: ref.launchTarget } };
      assert.deepStrictEqual(summarize(analytics.events), accepted ? [sent, sent] : [sent]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(mockHostLayer, analytics.layer)));
  },
);

it.effect('records successful Steering and records Queue once its originating receipt arrives', () => {
  const analytics = makeRecordingAnalytics();
  return Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    const queued = yield* Deferred.make<string>();
    const draft = { attachments: [], text: 'follow-up', version: 4 };
    const state = { draft, session: null, subagents: {} };
    activeFeed(registry, state);
    registry.set(
      hubControlAtom,
      fakeHub((command, commandId) =>
        Effect.gen(function* () {
          if (command.op === 'queue') {
            if (commandId === undefined) return yield* Effect.die('Expected Queue command ID');
            activeFeed(registry, { ...state, draft: { attachments: [], text: '', version: 5, queued: draft } });
            yield* Deferred.succeed(queued, commandId);
            return undefined;
          }
          return { type: 'commandResult', commandId: commandId ?? 'steer', status: 'ok' } as const;
        }),
      ),
    );
    yield* submitSharedDraft(registry, ref, 'steer');
    const submit = yield* submitSharedDraft(registry, ref, 'queue').pipe(Effect.forkChild);
    const commandId = yield* Deferred.await(queued);
    yield* Effect.yieldNow;
    assert.lengthOf(analytics.events, 1);
    const receipt = { commandId, draftVersion: 6, attachmentCount: 2 };
    activeFeed(registry, {
      ...state,
      draft: { attachments: [], text: '', version: 7 },
      acceptedSends: [receipt],
    });
    yield* Fiber.join(submit);
    yield* Effect.yieldNow;
    assert.deepStrictEqual(summarize(analytics.events), [
      { name: 'prompt_sent', properties: { attachment_count: 0, launch_target: ref.launchTarget } },
      { name: 'prompt_sent', properties: { attachment_count: 2, launch_target: ref.launchTarget } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(mockHostLayer, analytics.layer)));
});
