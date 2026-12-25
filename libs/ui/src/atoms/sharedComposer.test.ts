import { assert, it } from '@effect/vitest';
import { sessionKey } from '@lib/orchestration/protocol';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { AtomRegistry } from 'effect/reactivity';

import { hubControlAtom, hubFeedsAtom } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import {
  failedDraftEditAtom,
  loadSharedPreview,
  replaceSharedDraft,
  restoreUnknownSend,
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

    registry.set(
      hubControlAtom,
      fakeHub(command => {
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
      }),
    );
    assert.isFalse(yield* restoreUnknownSend(registry, ref, 1));
    assert.deepStrictEqual(registry.get(failedDraftEditAtom(key))?.content, content);
    assert.isTrue(yield* restoreUnknownSend(registry, ref, 2));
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
