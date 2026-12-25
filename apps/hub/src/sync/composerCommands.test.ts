import { join, resolve } from 'node:path';

import { assert, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { releaseSession } from '@lib/orchestration/harness/harnessStateTransitions';
import { SteeringRejected } from '@lib/orchestration/harness/promptTurn';
import type { CommandResult, SessionKey } from '@lib/orchestration/protocol';
import { Clock, Deferred, Effect, Fiber } from 'effect';
import * as FileSystem from 'effect/FileSystem';
import { AtomRegistry } from 'effect/reactivity';
import { TestClock } from 'effect/testing';

import { makeComposerCommands } from './composerCommands.ts';

const setup = (verbs: Partial<Pick<Parameters<typeof makeComposerCommands>[0], 'rewind' | 'steerDraft'>>) =>
  Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    const clock = yield* Clock.Clock;
    const commands = makeComposerCommands(
      {
        registry,
        cancel: () => Effect.succeed(false),
        sendDraft: () => Effect.die('Unexpected Send'),
        rewind: () => Effect.die('Unexpected Rewind'),
        steerDraft: () => Effect.die('Unexpected Steer'),
        ...verbs,
      },
      () => undefined,
      () => Effect.succeed(false),
      clock,
      FileSystem.makeNoop({}),
    );
    const run = (command: Parameters<typeof commands.run>[0]) =>
      Effect.suspend(() => {
        let result: CommandResult['status'] | undefined;
        return commands
          .run(
            command,
            status => {
              result = status;
            },
            {
              accept: () => undefined,
              canDispatch: () => false,
              canDispatchQueued: () => false,
            },
          )
          .pipe(Effect.map(() => result));
      });
    const image = (id: string) => ({ id, data: 'YQ==', mimeType: 'image/png', name: `${id}.png` });
    const envelope = { commandId: 'command', type: 'command' } as const;
    const upload = (session: SessionKey, id: string) =>
      run({ ...envelope, op: 'uploadImage', input: { ...session, image: image(id) } });
    const get = (session: SessionKey, id: string) => run({ ...envelope, op: 'getImage', input: { ...session, id } });
    return { registry, commands, run, image, envelope, upload, get };
  });

it.effect('keeps the draft and its images when Steer is refused after attachment expiry', () =>
  Effect.gen(function* () {
    const steering = yield* Deferred.make<undefined>();
    const reject = yield* Deferred.make<undefined>();
    let fallbackAllowed: boolean | undefined;
    const { registry, commands, run, image, envelope, upload, get } = yield* setup({
      steerDraft: input =>
        Effect.gen(function* () {
          yield* input.beforeSteer ?? Effect.void;
          fallbackAllowed = input.canBegin?.();
          yield* Deferred.succeed(steering, undefined);
          yield* Deferred.await(reject);
          return yield* new SteeringRejected({ message: 'The Agent rejected the Steering message' });
        }),
    });
    const ref = { launchTarget: 'mock-acp', sessionId: 'steering' } as const;
    const other = { ...ref, sessionId: 'other' };
    updateHarnessSnapshot(registry, ref.launchTarget, snapshot => ({
      ...snapshot,
      phase: 'ready',
      agentCapabilities: { ...snapshot.agentCapabilities, steeringSupported: true },
      sessions: {
        [ref.sessionId]: { ...initialSessionSnapshot(ref.sessionId, 'active'), pendingClientRequest: 'prompt' },
        [other.sessionId]: initialSessionSnapshot(other.sessionId, 'active'),
      },
    }));

    assert.strictEqual(yield* upload(ref, 'old'), 'ok');
    assert.strictEqual(yield* upload(other, 'abandoned'), 'ok');
    const { id, mimeType, name } = image('old');
    assert.strictEqual(
      yield* run({
        ...envelope,
        op: 'replaceDraft',
        input: { ...ref, version: 0, text: 'Follow-up', attachments: [{ id, mimeType, name }] },
      }),
      'ok',
    );
    yield* TestClock.adjust('61 seconds');
    const steer = yield* run({ ...envelope, op: 'steer', input: { ...ref, version: 1 } }).pipe(Effect.forkChild);
    yield* Deferred.await(steering);
    assert.strictEqual(fallbackAllowed, false);
    assert.strictEqual(yield* upload(ref, 'new'), 'ok');
    updateHarnessSnapshot(registry, ref.launchTarget, snapshot => releaseSession(snapshot, ref.sessionId));
    commands.pruneImages();
    assert.strictEqual(yield* get(other, 'abandoned'), 'refused');
    assert.strictEqual(yield* Deferred.succeed(reject, undefined), true);
    assert.strictEqual(yield* Fiber.join(steer), 'refused');
    assert.strictEqual(yield* get(ref, 'old'), 'ok');
    const snapshot = registry.get(backendHarnessSnapshotAtom(ref.launchTarget));
    assert.isUndefined(snapshot.sessions[ref.sessionId]);
    const draft = snapshot.drafts?.[ref.sessionId];
    assert.strictEqual(draft?.text, 'Follow-up');
    assert.deepStrictEqual(draft?.attachments, [{ id, mimeType, name }]);
  }).pipe(Effect.scoped),
);

it.effect('keeps recalled image IDs through Rewind and refreshes the grace period of a repeated upload', () =>
  Effect.gen(function* () {
    const rewinding = yield* Deferred.make<undefined>();
    const finish = yield* Deferred.make<undefined>();
    const { registry, commands, run, envelope, upload, get } = yield* setup({
      rewind: () =>
        Deferred.succeed(rewinding, undefined).pipe(Effect.andThen(Deferred.await(finish)), Effect.as(true)),
    });
    const ref = { launchTarget: 'mock-acp', sessionId: 'rewind' } as const;
    const session = initialSessionSnapshot(ref.sessionId, 'active');
    updateHarnessSnapshot(registry, ref.launchTarget, snapshot => ({
      ...snapshot,
      phase: 'ready',
      agentCapabilities: { ...snapshot.agentCapabilities, sessionRewind: true },
      sessions: {
        [ref.sessionId]: {
          ...session,
          transcript: {
            ...session.transcript,
            items: [
              {
                id: 'original',
                kind: 'user_message',
                text: 'Recall both',
                images: [
                  { mimeType: 'image/png', previewDataUrl: 'data:image/png;base64,YQ==' },
                  { mimeType: 'image/png', previewDataUrl: 'data:image/png;base64,Yg==' },
                ],
              },
            ],
            messageIndices: new Map([['original', 0]]),
            cursors: new Map([
              [
                'cursor',
                { anchor: { type: 'user_message', messageId: 'original', position: 'before' }, rewindable: true },
              ],
            ]),
          },
        },
      },
    }));
    assert.strictEqual(yield* upload(ref, 'original-image'), 'ok');
    assert.strictEqual(yield* upload(ref, 'retry'), 'ok');
    yield* TestClock.adjust('61 seconds');
    assert.strictEqual(yield* upload(ref, 'retry'), 'ok');
    const rewind = yield* run({ ...envelope, op: 'rewind', input: { ...ref, itemId: 'original' } }).pipe(
      Effect.forkChild,
    );
    yield* Deferred.await(rewinding);
    commands.pruneImages();
    assert.strictEqual(yield* get(ref, 'original-image'), 'ok');
    assert.strictEqual(yield* get(ref, 'retry'), 'ok');
    yield* TestClock.adjust('61 seconds');
    commands.pruneImages();
    assert.strictEqual(yield* get(ref, 'retry'), 'refused');
    yield* Deferred.succeed(finish, undefined);
    assert.strictEqual(yield* Fiber.join(rewind), 'ok');
    const draft = registry.get(backendHarnessSnapshotAtom(ref.launchTarget)).drafts?.[ref.sessionId];
    assert.strictEqual(draft?.text, 'Recall both');
    assert.lengthOf(draft!.attachments, 2);
    assert.strictEqual(draft!.attachments[0].id, 'original-image');
    for (const { id } of draft!.attachments) assert.strictEqual(yield* get(ref, id), 'ok');
  }).pipe(Effect.scoped),
);

it.effect('allows an oversized restored draft to be trimmed one image at a time', () =>
  Effect.gen(function* () {
    const { registry, run, envelope } = yield* setup({});
    const ref = { launchTarget: 'mock-acp', sessionId: 'restore' } as const;
    const attachments = Array.from({ length: 13 }, (_, index) => ({
      id: String(index),
      mimeType: 'image/png',
      name: `${index}.png`,
      uri: join(resolve('images'), `${index}.png`),
    }));
    updateHarnessSnapshot(registry, ref.launchTarget, snapshot => ({
      ...snapshot,
      sessions: { [ref.sessionId]: initialSessionSnapshot(ref.sessionId, 'active') },
      drafts: { [ref.sessionId]: { attachments, editFloor: 1, text: 'Restored', version: 1 } },
    }));

    const replace = (version: number, images: typeof attachments) =>
      run({
        ...envelope,
        op: 'replaceDraft',
        input: { ...ref, attachments: images, text: 'Restored', version },
      });
    assert.strictEqual(
      yield* replace(
        1,
        attachments.slice(1).map((image, index) => (index === 0 ? { ...image, id: 'unrelated' } : image)),
      ),
      'refused',
    );
    assert.strictEqual(yield* replace(1, attachments.slice(1)), 'ok');
    assert.strictEqual(yield* replace(2, attachments.slice(2)), 'ok');
    assert.strictEqual(yield* replace(3, attachments.slice(3)), 'ok');
  }).pipe(Effect.scoped),
);

it.effect('restores a queued prompt even when there is no active turn to cancel', () =>
  Effect.gen(function* () {
    const { registry, envelope, run } = yield* setup({});
    const ref = { launchTarget: 'mock-acp', sessionId: 'cancel' } as const;
    const cancel = { ...envelope, op: 'cancel', input: ref } as const;
    updateHarnessSnapshot(registry, ref.launchTarget, snapshot => ({
      ...snapshot,
      drafts: {
        [ref.sessionId]: {
          attachments: [],
          text: 'current',
          version: 2,
          queued: { attachments: [], text: 'queued', version: 1 },
        },
      },
    }));
    assert.strictEqual(yield* run(cancel), 'ok');
    const draft = registry.get(backendHarnessSnapshotAtom(ref.launchTarget)).drafts?.[ref.sessionId];
    assert.strictEqual(draft?.text, 'queued\ncurrent');
    assert.isUndefined(draft?.queued);
  }).pipe(Effect.scoped),
);
