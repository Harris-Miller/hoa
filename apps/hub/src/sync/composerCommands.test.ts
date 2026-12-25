import { assert, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { backendHarnessSnapshotAtom, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { SteeringRejected } from '@lib/orchestration/harness/promptTurn';
import type { CommandResult } from '@lib/orchestration/protocol';
import { Clock, Deferred, Effect, Fiber } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { TestClock } from 'effect/testing';

import { makeComposerCommands } from './composerCommands.ts';

it.effect('sweeps abandoned uploads across Sessions while keeping images needed to restore a refused Steer', () =>
  Effect.gen(function* () {
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      value =>
        Effect.sync(() => {
          value.dispose();
        }),
    );
    const clock = yield* Clock.Clock;
    const steering = yield* Deferred.make<undefined>();
    const reject = yield* Deferred.make<undefined>();
    let fallbackAllowed: boolean | undefined;
    const commands = makeComposerCommands(
      {
        registry,
        cancel: () => Effect.succeed(false),
        sendDraft: () => Effect.die('Unexpected Send'),
        steerDraft: input =>
          Effect.gen(function* () {
            yield* input.beforeSteer ?? Effect.void;
            fallbackAllowed = input.canBegin?.();
            yield* Deferred.succeed(steering, undefined);
            yield* Deferred.await(reject);
            return yield* new SteeringRejected({ message: 'The Agent rejected the Steering message' });
          }),
      },
      () => undefined,
      () => Effect.succeed(false),
      clock,
    );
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
    const upload = (session: typeof other, id: string) =>
      run({ ...envelope, op: 'uploadImage', input: { ...session, image: image(id) } });
    const get = (session: typeof other, id: string) => run({ ...envelope, op: 'getImage', input: { ...session, id } });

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
    commands.pruneImages();
    assert.strictEqual(yield* get(other, 'abandoned'), 'refused');
    assert.strictEqual(yield* Deferred.succeed(reject, undefined), true);
    assert.strictEqual(yield* Fiber.join(steer), 'refused');
    assert.strictEqual(yield* get(ref, 'old'), 'ok');
    const draft = registry.get(backendHarnessSnapshotAtom(ref.launchTarget)).drafts?.[ref.sessionId];
    assert.deepStrictEqual(draft?.attachments, [{ id, mimeType, name }]);
  }).pipe(Effect.scoped),
);
