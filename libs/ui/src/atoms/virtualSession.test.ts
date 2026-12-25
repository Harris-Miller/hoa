import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { defaultSettings } from '@lib/hoa-home';
import { normalizeConfigOptions } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { ImageAttachmentRejected } from '@lib/orchestration/harness/composerImageAttachment';
import type { ConfigOptionIndex } from '@lib/orchestration/harness/configProbe';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { configValue } from '@lib/orchestration/harness/sessionConfiguration';
import { Deferred, Effect, Exit, Fiber, Layer, Stream } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';

import { makeRecordingAnalytics } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import type { HubControl } from '../host/hubControl.ts';
import { backendHarnessSnapshotAtom, configOptionIndexAtom, selectedAtom } from './backendState.atoms.ts';
import { composerAtom, createComposerAtoms } from './composer.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import {
  CLAUDE,
  CODEX,
  enableProviders,
  freshRegistry,
  gated,
  installFakeAgent,
  onlyFirst,
  REJECTION,
  selectableConfig,
  setPhase,
} from './fakeAgent.testing.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { selectedActiveSessionAtom } from './selectedActiveSession.atoms.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import type { MaterializedVirtual } from './virtualSession.atoms.ts';
import {
  bindVirtualOnUsable,
  createVirtualSessionAtoms,
  discardVirtual,
  editVirtual,
  ensureVirtual,
  lastCreateDefaultsAtom,
  rebindVirtual,
  resetVirtualOnProviderStopped,
  resetVirtualUnsupportedConfig,
  restoreUnknownFirstSend,
  select,
  sendVirtual as sendVirtualWith,
  setVirtualConfigOption,
  setVirtualLaunchTarget,
  unknownFirstSendAtom,
  updateVirtualDraft,
  virtualMaterializingAtom,
  virtualSendPendingAtom,
  virtualSessionAtom,
} from './virtualSession.atoms.ts';

type Registry = AtomRegistry.AtomRegistry;

const blob = (registry: Registry) => registry.get(virtualSessionAtom);
const sessionsOf = (registry: Registry, launchTarget: AgentLaunchTarget = CODEX) =>
  registry.get(backendHarnessSnapshotAtom(launchTarget)).sessions;

type SeedOpts = {
  readonly cwd?: string;
  readonly draft?: string;
  readonly launchTarget?: AgentLaunchTarget;
  readonly model?: string;
};

/** Selected Virtual on `cwd` + `launchTarget` (+ `model`, `draft`), unbound with no Bind in flight, provider `ready`. */
const seedUnbound = Effect.fnUntraced(function* (
  registry: Registry,
  { cwd = '/proj', draft, launchTarget = CODEX, model }: SeedOpts = {},
) {
  // Not usable yet, so none of the seeding verbs Binds; flipping the phase directly (no fold) triggers nothing.
  setPhase(registry, launchTarget, 'connecting');
  yield* ensureVirtual(registry, { cwd });
  yield* setVirtualLaunchTarget(registry, launchTarget);
  if (model !== undefined) {
    yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget, type: 'select', value: model });
  }
  if (draft !== undefined) {
    yield* editVirtual(registry, { draft });
  }
  setPhase(registry, launchTarget, 'ready');
});

/** {@link seedUnbound}, then a real Bind against the fake agent (Codex: `bound-1`); `calls` is reset afterwards. */
const seedBound = Effect.fnUntraced(function* (registry: Registry, calls: string[], opts: SeedOpts = {}) {
  yield* seedUnbound(registry, opts);
  yield* bindVirtualOnUsable(registry, opts.launchTarget ?? CODEX);
  calls.length = 0;
});

const sendVirtual = <E, R>(
  registry: AtomRegistry.AtomRegistry,
  prompt: (materialized: MaterializedVirtual) => Effect.Effect<unknown, E, R>,
) => sendVirtualWith(registry, prompt).pipe(Effect.provide(mockHostLayer));

/** A `prompt` for {@link sendVirtual} that records `prompt:<id>` into `calls` and keeps what it was handed. */
const recordingPrompt = (calls: string[]) => {
  const prompted: MaterializedVirtual[] = [];
  return {
    prompt: (materialized: MaterializedVirtual) =>
      Effect.sync(() => {
        calls.push(`prompt:${materialized.sessionId}`);
        prompted.push(materialized);
      }),
    prompted,
  };
};

const firstSendImage = {
  byteLength: 1,
  id: 'image',
  mimeType: 'image/png',
  name: 'image.png',
  previewDataUrl: 'data:image/png;base64,YQ==',
};

const firstSendHub = (command: HubControl['command'], instance = Symbol('Hub')): HubControl => ({
  command,
  instance,
  patchSettings: () => Effect.succeed(undefined),
  select: () => Effect.void,
  subscribe: () => Effect.void,
  unsubscribe: () => Effect.void,
});

const seedHubDraft = Effect.fnUntraced(function* (registry: Registry, draft: string) {
  registry.set(hubSessionModeAtom, true);
  yield* seedUnbound(registry, { cwd: resolve('project'), draft });
  updateVirtualDraft(registry, blob(registry)?.id, () => ({ attachments: [firstSendImage] }));
  yield* editVirtual(registry, { projectId: 'project' });
});

const awaitUnknownFirstSend = (registry: Registry) =>
  AtomRegistry.toStream(registry, unknownFirstSendAtom).pipe(
    Stream.filter(attempt => attempt !== undefined),
    Stream.runHead,
  );

describe('Hub First Send recovery', () => {
  it.effect('restores the attempted text and image only after confirming the current draft', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHubDraft(registry, 'Attempted text');
      const original = firstSendHub(command => {
        assert.strictEqual(command.op, 'firstSend');
        return Effect.succeed(undefined);
      });
      registry.set(hubControlAtom, original);
      const send = yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* awaitUnknownFirstSend(registry);

      const editedImage = { ...firstSendImage, id: 'edited-image' };
      updateVirtualDraft(registry, blob(registry)?.id, () => ({ attachments: [editedImage], draft: 'Edited text' }));
      registry.set(
        hubControlAtom,
        firstSendHub(() => Effect.die('Receipt lookup on a new Hub')),
      );
      yield* Fiber.join(send);
      const attempt = registry.get(unknownFirstSendAtom);
      const displayed = blob(registry);
      if (attempt === undefined || displayed === null) return yield* Effect.die('Expected First Send recovery');
      assert.isUndefined(restoreUnknownFirstSend(registry, attempt));
      assert.strictEqual(blob(registry)?.draft, 'Edited text');
      assert.deepStrictEqual(blob(registry)?.attachments, [editedImage]);
      updateVirtualDraft(registry, displayed.id, () => ({ draft: 'Edited during confirmation' }));
      assert.isUndefined(restoreUnknownFirstSend(registry, attempt, displayed));
      const latest = blob(registry);
      if (latest === null) return yield* Effect.die('Expected latest draft');
      assert.strictEqual(restoreUnknownFirstSend(registry, attempt, latest), CODEX);
      assert.strictEqual(blob(registry)?.draft, 'Attempted text');
      assert.deepStrictEqual(blob(registry)?.attachments, [firstSendImage]);
      assert.isUndefined(registry.get(unknownFirstSendAtom));
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );

  it.effect('rechecks the original receipt after a second socket drops and records acceptance once', () => {
    const analytics = makeRecordingAnalytics();
    return Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHubDraft(registry, 'First prompt');
      let commandId: string | undefined;
      const accepted = { launchTarget: CODEX, sessionId: 'accepted' } as const;
      const original = firstSendHub((command, id) => {
        if (command.op === 'bindSession') {
          return Effect.succeed({ commandId: 'bind', session: accepted, status: 'ok', type: 'commandResult' });
        }
        assert.strictEqual(command.op, 'firstSend');
        if (command.op === 'firstSend') assert.strictEqual(command.input.boundSessionId, accepted.sessionId);
        commandId = id;
        return Effect.succeed(undefined);
      });
      registry.set(hubControlAtom, original);
      yield* bindVirtualOnUsable(registry, CODEX);
      const send = yield* sendVirtualWith(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* awaitUnknownFirstSend(registry);
      const lookupStarted = Deferred.makeUnsafe<undefined>();
      const check = (command: Parameters<HubControl['command']>[0]) => {
        assert.strictEqual(command.op, 'getFirstSendReceipt');
        if (command.op === 'getFirstSendReceipt') assert.strictEqual(command.input.attemptedCommandId, commandId);
      };
      registry.set(
        hubControlAtom,
        firstSendHub(command => {
          check(command);
          return Deferred.succeed(lookupStarted, undefined).pipe(Effect.andThen(Effect.never));
        }, original.instance),
      );
      yield* Deferred.await(lookupStarted);
      registry.set(hubControlAtom, undefined);
      assert.isEmpty(analytics.events);
      const editedImage = { ...firstSendImage, id: 'new-image' };
      updateVirtualDraft(registry, blob(registry)?.id, () => ({ attachments: [editedImage], draft: 'New text' }));
      let nextSent = false;
      const replacement = firstSendHub(command => {
        if (command.op === 'firstSend') {
          assert.strictEqual(command.input.text, 'New text');
          assert.strictEqual(command.input.attachments?.[0]?.id, editedImage.id);
          assert.isUndefined(command.input.boundSessionId);
          nextSent = true;
          return Effect.succeed({
            commandId: 'next',
            session: { launchTarget: CODEX, sessionId: 'next-session' },
            status: 'accepted',
            type: 'commandResult',
          });
        }
        check(command);
        return Effect.succeed({
          commandId: 'lookup',
          session: accepted,
          status: 'accepted',
          type: 'commandResult',
        });
      }, original.instance);
      registry.set(hubControlAtom, {
        ...replacement,
        select: () => Effect.die('Receipt must leave Selection to the Hub'),
      });
      yield* Fiber.join(send);
      assert.strictEqual(blob(registry)?.draft, 'New text');
      assert.deepStrictEqual(blob(registry)?.attachments, [editedImage]);
      assert.isUndefined(blob(registry)?.sessionId);
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.isUndefined(registry.get(unknownFirstSendAtom));
      assert.deepStrictEqual(
        analytics.events.map(event => event.name),
        ['session_created', 'prompt_sent'],
      );
      yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt'));
      assert.isTrue(nextSent);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(mockHostLayer, analytics.layer)));
  });

  it.effect('discards an unavailable First Send receipt and sends the edited text and image', () => {
    const analytics = makeRecordingAnalytics();
    const hostLayer = Layer.merge(mockHostLayer, analytics.layer);
    return Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const { discardUnknownFirstSendAtomFn } = createVirtualSessionAtoms(createHostRuntime(hostLayer));
      yield* seedHubDraft(registry, 'Attempted text');
      const original = firstSendHub(() => Effect.succeed(undefined));
      registry.set(hubControlAtom, original);
      const send = yield* sendVirtualWith(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* awaitUnknownFirstSend(registry);
      const attempt = registry.get(unknownFirstSendAtom);
      if (attempt === undefined) return yield* Effect.die('Expected unconfirmed First Send');
      const editedImage = { ...firstSendImage, id: 'edited-image' };
      updateVirtualDraft(registry, blob(registry)?.id, () => ({ attachments: [editedImage], draft: 'Edited text' }));
      registry.set(
        hubControlAtom,
        firstSendHub((command, commandId) => {
          if (command.op === 'getFirstSendReceipt') {
            return Effect.succeed({ type: 'commandResult', commandId: 'lookup', status: 'unavailable' });
          }
          assert.strictEqual(command.op, 'firstSend');
          if (command.op !== 'firstSend' || commandId === undefined) return Effect.die('Expected First Send');
          assert.strictEqual(command.input.text, 'Edited text');
          assert.strictEqual(command.input.attachments?.[0]?.id, editedImage.id);
          return Effect.succeed({
            type: 'commandResult',
            commandId,
            status: 'accepted',
            session: { launchTarget: CODEX, sessionId: 'new-session' },
          });
        }, original.instance),
      );
      yield* Fiber.join(send);
      assert.isTrue(yield* runAtomFn(registry, discardUnknownFirstSendAtomFn, attempt));
      assert.isFalse(yield* runAtomFn(registry, discardUnknownFirstSendAtomFn, attempt));
      assert.strictEqual(blob(registry)?.draft, 'Edited text');
      assert.deepStrictEqual(blob(registry)?.attachments, [editedImage]);
      yield* sendVirtualWith(registry, () => Effect.die('Unexpected local prompt'));
      assert.deepStrictEqual(
        analytics.events.map(event => event.name),
        ['prompt_recovery_discarded', 'session_created', 'prompt_sent'],
      );
    }).pipe(Effect.scoped, Effect.provide(hostLayer));
  });

  for (const failure of ['Bound', 'materialized', 'receipt']) {
    it.effect(`surfaces image preflight failure from a ${failure} First Send and keeps its draft`, () =>
      Effect.gen(function* () {
        const registry = yield* freshRegistry;
        yield* seedHubDraft(registry, 'Prompt with an image');
        const bound = { launchTarget: CODEX, sessionId: 'retry-bound' } as const;
        const rejected = {
          commandId: 'image-rejected',
          session: bound,
          ...(failure === 'Bound' ? {} : { draftVersion: 1 }),
          status: 'image-failed',
          type: 'commandResult',
        } as const;
        const original = firstSendHub(() =>
          Effect.sync(() => {
            if (failure === 'materialized') registry.set(selectedAtom, { ...bound, _tag: 'Session' });
            return failure === 'receipt' ? undefined : rejected;
          }),
        );
        registry.set(hubControlAtom, original);
        const send = yield* Effect.flip(sendVirtual(registry, () => Effect.die('Unexpected local prompt'))).pipe(
          Effect.forkChild,
        );
        if (failure === 'receipt') {
          yield* awaitUnknownFirstSend(registry);
          registry.set(
            hubControlAtom,
            firstSendHub(() => Effect.succeed(rejected), original.instance),
          );
        }
        assert.instanceOf(yield* Fiber.join(send), ImageAttachmentRejected);
        if (failure === 'materialized') {
          assert.isNull(blob(registry));
          assert.deepStrictEqual(registry.get(selectedAtom), { ...bound, _tag: 'Session' });
        } else {
          assert.strictEqual(blob(registry)?.draft, 'Prompt with an image');
          assert.deepStrictEqual(blob(registry)?.attachments, [firstSendImage]);
          assert.strictEqual(blob(registry)?.sessionId, failure === 'Bound' ? bound.sessionId : undefined);
        }
      }).pipe(Effect.scoped),
    );
  }

  it.effect('uses the latest launch target, cwd and Bound ID when the picker changes during Bind', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHubDraft(registry, 'Send on the new target');
      setPhase(registry, CLAUDE, 'ready');
      const oldBind = yield* gated;
      const latestBind = yield* gated;
      const cwd = resolve('replacement');
      const commands: Parameters<HubControl['command']>[0][] = [];
      registry.set(
        hubControlAtom,
        firstSendHub(command => {
          commands.push(command);
          if (command.op === 'bindSession') {
            const { launchTarget } = command.input;
            const original = launchTarget === CODEX;
            return (original ? oldBind.during : latestBind.during).pipe(
              Effect.as({
                commandId: 'bind',
                session: { launchTarget, sessionId: original ? 'original' : 'replacement' },
                status: 'ok',
                type: 'commandResult',
              } as const),
            );
          }
          return Effect.succeed({ commandId: 'response', status: 'refused', type: 'commandResult' });
        }),
      );
      const binding = yield* bindVirtualOnUsable(registry, CODEX).pipe(Effect.forkChild);
      yield* oldBind.started;
      const send = yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt')).pipe(
        Effect.forkChild({ startImmediately: true }),
      );
      assert.isTrue(registry.get(virtualSendPendingAtom));
      setPhase(registry, CODEX, 'connecting');
      yield* editVirtual(registry, { cwd, projectId: 'project' });
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* latestBind.started;
      yield* latestBind.release;
      yield* Fiber.join(send);
      yield* oldBind.release;
      yield* Fiber.join(binding);
      const sends = commands.filter(command => command.op === 'firstSend');
      assert.lengthOf(sends, 1);
      assert.include(sends[0]?.input, { boundSessionId: 'replacement', cwd, launchTarget: CLAUDE });
      assert.strictEqual(blob(registry)?.draft, 'Send on the new target');
    }).pipe(Effect.scoped),
  );

  it.effect('retires a discarded attempt while a new First Send is pending', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedHubDraft(registry, 'Discarded prompt');
      const original = firstSendHub(() => Effect.succeed(undefined));
      registry.set(hubControlAtom, original);
      const previous = yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* awaitUnknownFirstSend(registry);
      const lookupStarted = Deferred.makeUnsafe<undefined>();
      const nextSendStarted = Deferred.makeUnsafe<undefined>();
      const selected = { _tag: 'Session', launchTarget: CODEX, sessionId: 'other' } as const;
      registry.set(
        hubControlAtom,
        firstSendHub(command => {
          if (command.op === 'getFirstSendReceipt') {
            return Deferred.succeed(lookupStarted, undefined).pipe(Effect.andThen(Effect.never));
          }
          assert.strictEqual(command.op, 'firstSend');
          if (command.op === 'firstSend') assert.strictEqual(command.input.text, 'New prompt');
          return Deferred.succeed(nextSendStarted, undefined).pipe(Effect.andThen(Effect.never));
        }, original.instance),
      );
      yield* Deferred.await(lookupStarted);
      updateVirtualDraft(registry, blob(registry)?.id, () => ({ attachments: [], draft: '' }));
      yield* select(registry, selected).pipe(Effect.provide(mockHostLayer));
      assert.isUndefined(registry.get(unknownFirstSendAtom));
      assert.isNull(blob(registry));
      // Seed the successor while disconnected, then let it send on the latest socket.
      const replacement = registry.get(hubControlAtom);
      registry.set(hubControlAtom, undefined);
      yield* seedHubDraft(registry, 'New prompt');
      registry.set(hubControlAtom, replacement);
      yield* sendVirtual(registry, () => Effect.die('Unexpected local prompt')).pipe(Effect.forkChild);
      yield* Deferred.await(nextSendStarted);
      yield* Fiber.join(previous);
      assert.strictEqual(blob(registry)?.draft, 'New prompt');
      assert.isTrue(registry.get(virtualSendPendingAtom));
    }).pipe(Effect.scoped, Effect.provide(mockHostLayer)),
  );
});

describe('ensure / edits', () => {
  it.effect('seeds a boot fallback without reporting a new Hub Selection', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(hubSessionModeAtom, true);
      registry.set(hubControlAtom, {
        ...firstSendHub(() => Effect.die('Unexpected boot command')),
        select: () => Effect.die('Boot must leave Selection to the Hub'),
      });
      yield* ensureVirtual(registry, { cwd: resolve('project'), fallback: true });
      assert.strictEqual(blob(registry)?.cwd, resolve('project'));
      const restored = { _tag: 'Session', launchTarget: CODEX, sessionId: 'restored' } as const;
      registry.set(selectedAtom, restored);
      yield* ensureVirtual(registry, { fallback: true });
      assert.strictEqual(registry.get(selectedAtom), restored);
    }).pipe(Effect.scoped),
  );

  it.effect('ensure creates an empty blob and Selects Virtual', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;

      yield* ensureVirtual(registry);

      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.deepStrictEqual(blob(registry), {
        attachments: [],
        configValues: {},
        cwd: undefined,
        draft: '',
        id: blob(registry)?.id ?? '',
        launchTarget: undefined,
      });
      assert.isString(blob(registry)?.id);
    }).pipe(Effect.scoped),
  );

  it.effect('Create while Selected Virtual is a no-op; cwd-group (+) patches the cwd', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* ensureVirtual(registry, { cwd: '/a' });
      yield* editVirtual(registry, { draft: 'hello' });

      yield* ensureVirtual(registry, { cwd: '/b' });
      assert.strictEqual(blob(registry)?.cwd, '/a');
      assert.strictEqual(blob(registry)?.draft, 'hello');

      yield* ensureVirtual(registry, { cwd: '/b', patchCwdIfSelectedVirtual: true });
      assert.strictEqual(blob(registry)?.cwd, '/b');
    }).pipe(Effect.scoped),
  );

  it.effect('re-Selecting keeps the existing blob; a new folder re-points it (folder churn)', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* ensureVirtual(registry, { cwd: '/proj' });
      yield* editVirtual(registry, { draft: 'd' });
      yield* select(registry, { _tag: 'Session', sessionId: 's1' });

      yield* ensureVirtual(registry);
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.strictEqual(blob(registry)?.cwd, '/proj');

      yield* select(registry, { _tag: 'Session', sessionId: 's1' });
      yield* ensureVirtual(registry, { cwd: '/new', patchCwdIfSelectedVirtual: true });
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.strictEqual(blob(registry)?.cwd, '/new');
      assert.strictEqual(blob(registry)?.draft, 'd');
    }).pipe(Effect.scoped),
  );

  it.effect('a new blob seeds from last-create defaults', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(lastCreateDefaultsAtom, {
        configValues: { mode: 'default', model: 'sonnet' },
        launchTarget: CLAUDE,
      });

      yield* ensureVirtual(registry);

      assert.strictEqual(blob(registry)?.launchTarget, CLAUDE);
      assert.strictEqual(blob(registry)?.configValues.model, 'sonnet');
    }).pipe(Effect.scoped),
  );

  it.effect('a launch target change keeps draft + cwd and prefers last-create defaults for that target', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(configOptionIndexAtom(CODEX), {
        byModel: {
          gpt: [
            { choices: [{ id: 'gpt', name: 'gpt' }], currentValue: 'gpt', id: 'model', name: 'Model', type: 'select' },
          ],
        },
        defaultModelId: 'gpt',
        unavailableModelIds: [],
      });
      registry.set(lastCreateDefaultsAtom, { configValues: { effort: 'high', model: 'gpt' }, launchTarget: CODEX });
      yield* ensureVirtual(registry, { cwd: '/proj' });
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget: CLAUDE, type: 'select', value: 'x' });
      yield* editVirtual(registry, { draft: 'keep me' });

      yield* setVirtualLaunchTarget(registry, CODEX);

      const virtual = blob(registry);
      assert.strictEqual(virtual?.draft, 'keep me');
      assert.strictEqual(virtual?.cwd, '/proj');
      assert.strictEqual(virtual?.launchTarget, CODEX);
      assert.strictEqual(virtual?.configValues.model, 'gpt');
    }).pipe(Effect.scoped),
  );

  const twoModels = (): ConfigOptionIndex => {
    const row = (current: string) => [
      {
        choices: [
          { id: 'sonnet', name: 'sonnet' },
          { id: 'opus', name: 'opus' },
        ],
        currentValue: current,
        id: 'model',
        name: 'Model',
        type: 'select' as const,
      },
    ];
    return { byModel: { opus: row('opus'), sonnet: row('sonnet') }, defaultModelId: 'sonnet', unavailableModelIds: [] };
  };
  const hideSonnet = (registry: Registry, launchTarget: AgentLaunchTarget) => {
    registry.set(
      userSettingsDocumentAtom,
      AsyncResult.success({
        ...defaultSettings,
        hiddenModels: { [launchTarget]: ['sonnet'] },
        providerEnabled: { [CLAUDE]: true, [CODEX]: true },
      }),
    );
  };

  it.effect('a new Virtual on another provider starts on a shown model when the default is Hidden', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(configOptionIndexAtom(CODEX), twoModels());
      hideSonnet(registry, CODEX);
      yield* ensureVirtual(registry, { cwd: '/proj' });

      yield* setVirtualLaunchTarget(registry, CODEX);

      assert.strictEqual(blob(registry)?.configValues.model, 'opus');
    }).pipe(Effect.scoped),
  );

  it.effect('a last-create default naming a Hidden model is not reused', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      registry.set(configOptionIndexAtom(CODEX), twoModels());
      registry.set(lastCreateDefaultsAtom, { configValues: { model: 'sonnet' }, launchTarget: CODEX });
      hideSonnet(registry, CODEX);

      yield* ensureVirtual(registry);

      assert.strictEqual(blob(registry)?.configValues.model, 'opus');
    }).pipe(Effect.scoped),
  );

  it.effect('a launch target change to a disabled provider fails with ProviderUnavailable and changes nothing', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      enableProviders(registry, [CODEX]);
      yield* ensureVirtual(registry, { cwd: '/proj' });

      const exit = yield* Effect.exit(setVirtualLaunchTarget(registry, CLAUDE));

      assert.isTrue(Exit.isFailure(exit));
      assert.isUndefined(blob(registry)?.launchTarget);
    }).pipe(Effect.scoped),
  );
});

describe('Bind', () => {
  it.effect(
    'cwd + launch target + usable Binds once: Bound id on the blob, sessions map row, no History, active for `@`',
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedUnbound(registry);

        yield* bindVirtualOnUsable(registry, CODEX);

        assert.deepStrictEqual(calls, ['new']);
        assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
        assert.strictEqual(sessionsOf(registry)['bound-1'].status, 'active');
        assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.length, 0);
        // The `@` FS listing keys off the active session (Bound Virtual), not the Session-arm Selected.
        assert.deepStrictEqual(registry.get(selectedActiveSessionAtom), {
          cwd: '/proj',
          launchTarget: CODEX,
          sessionId: 'bound-1',
        });

        yield* bindVirtualOnUsable(registry, CODEX);
        assert.deepStrictEqual(calls, ['new']);
      }).pipe(Effect.scoped),
  );

  it.effect('usable (probe not done) still Binds without adding a History row', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);
      updateHarnessSnapshot(registry, CODEX, current => ({ ...current, phase: 'usable' }));

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(calls, ['new']);
      assert.deepStrictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory, []);
    }).pipe(Effect.scoped),
  );

  it.effect('a failed Bind leaves the blob unbound', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { failNew: true });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(calls, ['new']);
      assert.isUndefined(blob(registry)?.sessionId);
      assert.deepStrictEqual(sessionsOf(registry), {});
    }).pipe(Effect.scoped),
  );

  it.effect('shows a session/new rejection and keeps the draft for retry', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { rejectNew: true });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      yield* bindVirtualOnUsable(registry, CODEX);
      const error = blob(registry)?.requestError;
      assert.deepStrictEqual(error && { ...error, id: undefined }, {
        code: REJECTION.code,
        details: REJECTION.data.details,
        id: undefined,
        kind: 'request_error',
        message: REJECTION.message,
        method: 'session/new',
      });
      yield* sendVirtual(registry, recordingPrompt(calls).prompt);
      assert.strictEqual(blob(registry)?.draft, 'hello');
      assert.strictEqual(blob(registry)?.requestError?.message, REJECTION.message);
    }).pipe(Effect.scoped),
  );

  it.effect('ignores a superseded Bind rejection', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, {
        rejectNew: true,
        duringNew: Effect.orDie(setVirtualLaunchTarget(registry, CLAUDE)),
      });
      yield* installFakeAgent(calls, {}, CLAUDE);
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry);
      yield* bindVirtualOnUsable(registry, CODEX);
      assert.strictEqual(blob(registry)?.launchTarget, CLAUDE);
      assert.isUndefined(blob(registry)?.requestError);
    }).pipe(Effect.scoped),
  );

  it.effect('Bind does not apply the Virtual Config', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { model: 'o1' });

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(calls, ['new']);
      assert.strictEqual(blob(registry)?.configValues.model, 'o1');
      assert.strictEqual(configValue(sessionsOf(registry)['bound-1'].configuration, 'model'), 'gpt');
    }).pipe(Effect.scoped),
  );

  it.effect('draft, attachment and Config edits never Bind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      // Unbound and ready with no Bind in flight: any Bind request here would reach `session/new`.
      yield* seedUnbound(registry);

      yield* editVirtual(registry, { draft: 'hello' });
      yield* editVirtual(registry, { attachments: [] });
      yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' });
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, []);
      assert.isUndefined(blob(registry)?.sessionId);
      assert.deepStrictEqual(sessionsOf(registry), {});
    }).pipe(Effect.scoped),
  );

  it.effect('a cwd change tears down the Bound session and rebinds in the new cwd', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);

      yield* editVirtual(registry, { cwd: '/other' });
      yield* bindVirtualOnUsable(registry, CODEX);
      yield* Effect.yieldNow;

      assert.sameMembers(calls, ['close:bound-1', 'delete:bound-1', 'new']);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
      assert.deepStrictEqual(Object.keys(sessionsOf(registry)), ['bound-2']);
      assert.strictEqual(sessionsOf(registry)['bound-2'].cwd, '/other');
    }).pipe(Effect.scoped),
  );

  it.effect('a changed Additional directories set tears down the Bound session and rebinds with the new list', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const requests: SessionRequest[] = [];
      yield* installFakeAgent(calls, { additionalDirectories: true, requests });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);
      yield* editVirtual(registry, { additionalDirectories: ['/lib/a'] });
      yield* bindVirtualOnUsable(registry, CODEX);
      assert.deepStrictEqual(sessionsOf(registry)['bound-1'].additionalDirectories, ['/lib/a']);
      calls.length = 0;

      yield* editVirtual(registry, { additionalDirectories: ['/lib/a', '/lib/b'] });
      yield* bindVirtualOnUsable(registry, CODEX);
      yield* Effect.yieldNow;

      assert.sameMembers(calls, ['close:bound-1', 'delete:bound-1', 'new']);
      assert.deepStrictEqual(
        requests.map(request => request.params.additionalDirectories),
        [['/lib/a'], ['/lib/a', '/lib/b']],
      );
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
      assert.deepStrictEqual(sessionsOf(registry)['bound-2'].additionalDirectories, ['/lib/a', '/lib/b']);
    }).pipe(Effect.scoped),
  );

  it.effect('Materialize tracks the Session with its Additional directories', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { additionalDirectories: true });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      yield* editVirtual(registry, { additionalDirectories: ['/lib/a'] });
      yield* bindVirtualOnUsable(registry, CODEX);

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      const [entry] = registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
      assert.deepStrictEqual(entry.additionalDirectories, ['/lib/a']);
    }).pipe(Effect.scoped),
  );

  it.effect('the same Additional directories in another order, or an emptied list on none, does not rebind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { additionalDirectories: true });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);
      yield* editVirtual(registry, { additionalDirectories: ['/lib/a', '/lib/b'] });
      yield* bindVirtualOnUsable(registry, CODEX);
      calls.length = 0;

      yield* editVirtual(registry, { additionalDirectories: ['/lib/b', '/lib/a'] });
      yield* bindVirtualOnUsable(registry, CODEX);
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, []);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('an Agent that is not capable is Bound without the list, which the Session still carries', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { requests });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);
      yield* editVirtual(registry, { additionalDirectories: ['/lib/a'] });
      yield* bindVirtualOnUsable(registry, CODEX);

      assert.isFalse('additionalDirectories' in requests[0].params);
      assert.deepStrictEqual(sessionsOf(registry)['bound-1'].additionalDirectories, ['/lib/a']);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'a launch target change tears down the old session and Binds the new provider; draft kept, Config reset',
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        yield* installFakeAgent(calls, {}, CLAUDE);
        const registry = yield* freshRegistry;
        setPhase(registry, CLAUDE, 'ready');
        yield* seedBound(registry, calls, { draft: 'keep me', model: 'o1' });
        const id = blob(registry)?.id ?? '';

        yield* setVirtualLaunchTarget(registry, CLAUDE);
        yield* bindVirtualOnUsable(registry, CLAUDE);
        yield* Effect.yieldNow;

        assert.sameMembers(calls, ['close:bound-1', 'delete:bound-1', 'new:claude']);
        assert.deepStrictEqual(blob(registry), {
          attachments: [],
          configValues: {},
          cwd: '/proj',
          draft: 'keep me',
          id,
          launchTarget: CLAUDE,
          sessionId: 'claude-1',
        });
      }).pipe(Effect.scoped),
  );

  it.effect('a failed delete of the old session does not block the replacement Bind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { failDelete: true });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);

      yield* editVirtual(registry, { cwd: '/other' });
      yield* bindVirtualOnUsable(registry, CODEX);
      yield* Effect.yieldNow;

      assert.include(calls, 'delete:bound-1');
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
    }).pipe(Effect.scoped),
  );
});

describe('latest-wins Bind', () => {
  it.effect('a provider switch mid-Bind is accepted without the Lifecycle lock; the stale session is torn down', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      let lockDuringBind: boolean | undefined;
      yield* installFakeAgent(calls, {
        duringNew: onlyFirst(
          Effect.gen(function* () {
            lockDuringBind = registry.get(virtualMaterializingAtom);
            yield* Effect.orDie(setVirtualLaunchTarget(registry, CLAUDE));
          }),
        ),
      });
      yield* installFakeAgent(calls, {}, CLAUDE);
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.isFalse(lockDuringBind);
      assert.strictEqual(blob(registry)?.launchTarget, CLAUDE);
      assert.strictEqual(blob(registry)?.sessionId, 'claude-1');
      assert.include(calls, 'delete:bound-1');
      assert.notProperty(sessionsOf(registry), 'bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('a rapid A-B-A switch leaves one live Bound session for A; the others are torn down', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, {
        duringNew: onlyFirst(
          Effect.orDie(
            Effect.gen(function* () {
              yield* Effect.orDie(setVirtualLaunchTarget(registry, CLAUDE));
              yield* setVirtualLaunchTarget(registry, CODEX);
            }),
          ),
        ),
      });
      yield* installFakeAgent(calls, {}, CLAUDE);
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.strictEqual(blob(registry)?.launchTarget, CODEX);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
      assert.deepStrictEqual(Object.keys(sessionsOf(registry)), ['bound-2']);
      assert.deepStrictEqual(Object.keys(sessionsOf(registry, CLAUDE)), []);
      assert.include(calls, 'delete:bound-1');
      assert.include(calls, 'delete:claude-1');
    }).pipe(Effect.scoped),
  );

  it.effect('a teardown failure of the superseded session does not block the replacement Bind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, {
        duringNew: onlyFirst(editVirtual(registry, { cwd: '/other' })),
        failDelete: true,
      });
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.include(calls, 'delete:bound-1');
      assert.strictEqual(blob(registry)?.cwd, '/other');
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
    }).pipe(Effect.scoped),
  );

  it.effect('a same-key request while a Bind is in flight joins it (one session/new)', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, { duringNew: onlyFirst(Effect.orDie(ensureVirtual(registry))) });
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(calls, ['new']);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
    }).pipe(Effect.scoped),
  );
});

describe('Leaving Virtual', () => {
  it.effect('with an empty Composer, Selecting a Session discards the blob and tears down its Bound session', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);

      yield* select(registry, { _tag: 'Session', sessionId: 'real-1' });
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, ['close:bound-1', 'delete:bound-1']);
      assert.isNull(blob(registry));
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'real-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('with an empty Composer, clearing Selected discards the blob without a History row', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);

      yield* select(registry, undefined);
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, ['close:bound-1', 'delete:bound-1']);
      assert.isNull(blob(registry));
      assert.isUndefined(registry.get(selectedAtom));
      assert.strictEqual(registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.length, 0);
    }).pipe(Effect.scoped),
  );

  it.effect('with Composer content the blob and its Bound session are kept', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'half-typed' });

      yield* select(registry, { _tag: 'Session', sessionId: 'real-1' });
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'real-1' });
      yield* ensureVirtual(registry);
      yield* select(registry, undefined);
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, []);
      assert.strictEqual(blob(registry)?.draft, 'half-typed');
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
      assert.isUndefined(registry.get(selectedAtom));
    }).pipe(Effect.scoped),
  );

  it.effect('mid-Bind with an empty Composer: Selected flips and the orphan is torn down when session/new lands', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, { duringNew: select(registry, { _tag: 'Session', sessionId: 'real-1' }) });
      yield* seedUnbound(registry);

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'real-1' });
      assert.isNull(blob(registry));
      assert.include(calls, 'delete:bound-1');
      assert.notProperty(sessionsOf(registry), 'bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('mid-Bind with Composer content: Selected flips and the Bind finishes onto the kept blob', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, { duringNew: select(registry, { _tag: 'Session', sessionId: 'real-1' }) });
      yield* seedUnbound(registry, { draft: 'half-typed' });

      yield* bindVirtualOnUsable(registry, CODEX);

      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'real-1' });
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
      assert.strictEqual(blob(registry)?.draft, 'half-typed');
      assert.isFalse(calls.some(call => call.startsWith('delete:')));
    }).pipe(Effect.scoped),
  );

  it.effect('discarding (Workspace folder gone) drops a blob with content and tears down its Bound session', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'half-typed' });

      yield* discardVirtual(registry);
      yield* Effect.yieldNow;

      assert.deepStrictEqual(calls, ['close:bound-1', 'delete:bound-1']);
      assert.isNull(blob(registry));
      assert.isUndefined(registry.get(selectedAtom));
    }).pipe(Effect.scoped),
  );
});

describe('Send', () => {
  it.effect(
    'Bound: Materializes without a second session/new, adds the History row, Selects the Session, prompts',
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello world' });
        const recorder = recordingPrompt(calls);

        yield* sendVirtual(registry, recorder.prompt);

        assert.deepStrictEqual(calls, ['prompt:bound-1']);
        assert.deepStrictEqual(recorder.prompted, [
          { attachments: [], draft: 'hello world', launchTarget: CODEX, sessionId: 'bound-1' },
        ]);
        assert.isNull(blob(registry));
        assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
        assert.deepStrictEqual(
          registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(entry => entry.sessionId),
          ['bound-1'],
        );
        assert.deepStrictEqual(registry.get(lastCreateDefaultsAtom), { configValues: {}, launchTarget: CODEX });
        assert.isFalse(registry.get(virtualSendPendingAtom));
        assert.isFalse(registry.get(virtualMaterializingAtom));

        // The Lifecycle lock is released: the next Create works.
        yield* ensureVirtual(registry, { cwd: '/proj' });
        assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
        assert.strictEqual(blob(registry)?.cwd, '/proj');
        // Let the detached bind finish before the fake agent is unregistered.
        yield* bindVirtualOnUsable(registry, CODEX);
      }).pipe(Effect.scoped),
  );

  it.effect('Config diffs are applied to the Bound session before the prompt', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      assert.deepStrictEqual(calls, ['set:model:o1', 'prompt:bound-1']);
    }).pipe(Effect.scoped),
  );

  describe('Recommended value', () => {
    const recommending = (recommended: string): ConfigOptionIndex => ({
      byModel: {
        gpt: [
          {
            choices: ['gpt', 'o1'].map(id => ({ id, name: id })),
            currentValue: 'gpt',
            id: 'model',
            name: 'Model',
            recommendedValue: recommended,
            type: 'select',
          },
        ],
      },
      defaultModelId: 'gpt',
      unavailableModelIds: [],
    });

    it.effect('a fresh blob (no picks) sends the recommended model when it differs from the live one', () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello' });
        registry.set(configOptionIndexAtom(CODEX), recommending('o1'));

        yield* sendVirtual(registry, recordingPrompt(calls).prompt);

        assert.deepStrictEqual(calls, ['set:model:o1', 'prompt:bound-1']);
        assert.deepStrictEqual(registry.get(lastCreateDefaultsAtom), {
          configValues: { model: 'o1' },
          launchTarget: CODEX,
        });
      }).pipe(Effect.scoped),
    );

    it.effect('a recommended option revealed by the model set (effort) is applied in a follow-up pass', () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls, {
          setConfig: (configId, value) =>
            Effect.succeed({
              configOptions: [
                {
                  ...selectableConfig.configOptions[0],
                  currentValue: configId === 'model' ? value : 'gpt',
                  id: 'model',
                },
                {
                  _meta: { jetbrains: { air: { recommendedValue: 'high', version: 1 } } },
                  currentValue: configId === 'effort' ? value : 'low',
                  id: 'effort',
                  name: 'Effort',
                  options: ['low', 'high'].map(id => ({ name: id, value: id })),
                  type: 'select',
                },
              ],
            }),
        });
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello' });
        registry.set(configOptionIndexAtom(CODEX), recommending('o1'));

        yield* sendVirtual(registry, recordingPrompt(calls).prompt);

        assert.deepStrictEqual(calls, ['set:model:o1', 'set:effort:high', 'prompt:bound-1']);
      }).pipe(Effect.scoped),
    );

    it.effect('sends nothing when the recommended model is already the live one', () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello' });
        registry.set(configOptionIndexAtom(CODEX), recommending('gpt'));

        yield* sendVirtual(registry, recordingPrompt(calls).prompt);

        assert.deepStrictEqual(calls, ['prompt:bound-1']);
      }).pipe(Effect.scoped),
    );

    it.effect('an explicit blob pick (last-create default) outranks the recommendation', () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello', model: 'gpt' });
        registry.set(configOptionIndexAtom(CODEX), recommending('o1'));

        yield* sendVirtual(registry, recordingPrompt(calls).prompt);

        assert.deepStrictEqual(calls, ['prompt:bound-1']);
      }).pipe(Effect.scoped),
    );
  });

  it.effect('a session/update landing during the Config diffs survives Materialize', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      const fold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry,
        runFork: () => undefined,
      });
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.sync(() => {
          fold.onSessionUpdate('bound-1', {
            availableCommands: [{ description: 'Review the diff', isSkill: false, name: 'review' }],
            sessionUpdate: 'available_commands_update',
          });
        }),
      });
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      assert.deepStrictEqual(calls, ['set:model:o1', 'prompt:bound-1']);
      assert.deepStrictEqual(sessionsOf(registry)['bound-1'].availableCommands, [
        { description: 'Review the diff', isSkill: false, name: 'review' },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('Send pending covers Materialize, and edits are inert while the Lifecycle lock is held', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      const during: { draft?: string; locked?: boolean; pending?: boolean } = {};
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.gen(function* () {
          yield* editVirtual(registry, { draft: 'changed' });
          during.draft = blob(registry)?.draft;
          during.locked = registry.get(virtualMaterializingAtom);
          during.pending = registry.get(virtualSendPendingAtom);
        }),
      });
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });
      const recorder = recordingPrompt(calls);

      yield* sendVirtual(registry, recorder.prompt);

      assert.deepStrictEqual(during, { draft: 'hello', locked: true, pending: true });
      assert.strictEqual(recorder.prompted[0]?.draft, 'hello');
    }).pipe(Effect.scoped),
  );

  it.effect('a draft update from the latest blob is inert while the Lifecycle lock is held, and with no blob', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      const during: { draft?: string; locked?: boolean } = {};
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.sync(() => {
          updateVirtualDraft(registry, blob(registry)?.id, () => ({ draft: 'changed' }));
          during.draft = blob(registry)?.draft;
          during.locked = registry.get(virtualMaterializingAtom);
        }),
      });
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });
      const recorder = recordingPrompt(calls);

      yield* sendVirtual(registry, recorder.prompt);

      assert.deepStrictEqual(during, { draft: 'hello', locked: true });
      assert.strictEqual(recorder.prompted[0]?.draft, 'hello');
      assert.isNull(blob(registry));
      updateVirtualDraft(registry, blob(registry)?.id, () => ({ draft: 'changed' }));
      assert.isNull(blob(registry));
    }).pipe(Effect.scoped),
  );

  it.effect('ensure, launch target change and discard are inert while the Lifecycle lock is held', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      const during: { blob?: ReturnType<typeof blob>; selected?: unknown } = {};
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.gen(function* () {
          yield* Effect.orDie(ensureVirtual(registry, { cwd: '/other', patchCwdIfSelectedVirtual: true }));
          yield* Effect.orDie(setVirtualLaunchTarget(registry, CLAUDE));
          yield* discardVirtual(registry);
          during.blob = blob(registry);
          during.selected = registry.get(selectedAtom);
        }),
      });
      setPhase(registry, CLAUDE, 'ready');
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      assert.strictEqual(during.blob?.cwd, '/proj');
      assert.strictEqual(during.blob?.launchTarget, CODEX);
      assert.strictEqual(during.blob?.sessionId, 'bound-1');
      assert.deepStrictEqual(during.selected, { _tag: 'Virtual' });
      assert.deepStrictEqual(calls, ['set:model:o1', 'prompt:bound-1']);
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('navigating away mid-Materialize keeps Selected; the prompt still goes to the promoted Session', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, { duringSetConfig: select(registry, { _tag: 'Session', sessionId: 'real-1' }) });
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'real-1' });
      assert.isNull(blob(registry));
      assert.include(calls, 'prompt:bound-1');
      assert.isFalse(calls.some(call => call.startsWith('delete:')));
      assert.deepStrictEqual(
        registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.map(entry => entry.sessionId),
        ['bound-1'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('unbound with no Bind in flight: requests a Bind itself, then sends', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });

      yield* sendVirtual(registry, recordingPrompt(calls).prompt);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('mid-Bind: Send pending with the draft kept until the Bind lands, then Materializes and prompts it', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      const binding = yield* Effect.forkChild(bindVirtualOnUsable(registry, CODEX));
      yield* gate.started;

      const send = yield* Effect.forkChild(sendVirtual(registry, recordingPrompt(calls).prompt));
      yield* Effect.yieldNow;
      assert.deepStrictEqual(calls, ['new']);
      assert.isTrue(registry.get(virtualSendPendingAtom));
      assert.strictEqual(blob(registry)?.draft, 'hello');

      yield* gate.release;
      yield* Fiber.join(send);
      yield* Fiber.join(binding);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
      assert.isFalse(registry.get(virtualSendPendingAtom));
      assert.isNull(blob(registry));
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('waits for the provider to become usable', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      setPhase(registry, CODEX, 'connecting');

      const send = yield* Effect.forkChild(sendVirtual(registry, recordingPrompt(calls).prompt));
      yield* Effect.yieldNow;
      assert.deepStrictEqual(calls, []);
      assert.isTrue(registry.get(virtualSendPendingAtom));

      setPhase(registry, CODEX, 'usable');
      yield* Fiber.join(send);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
    }).pipe(Effect.scoped),
  );

  it.effect('a provider ending in error fails with ProviderUnavailable; draft kept, still Virtual, not pending', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      setPhase(registry, CODEX, 'connecting');

      const send = yield* Effect.forkChild(Effect.exit(sendVirtual(registry, recordingPrompt(calls).prompt)));
      yield* Effect.yieldNow;
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        failure: { _tag: 'Failed', message: 'boom' },
        phase: 'error',
      }));
      const exit = yield* Fiber.join(send);

      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(calls, []);
      assert.strictEqual(blob(registry)?.draft, 'hello');
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
      assert.isFalse(registry.get(virtualSendPendingAtom));
    }).pipe(Effect.scoped),
  );

  it.effect('a failed Bind fails with ProviderUnavailable; draft kept, no prompt, not pending', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { failNew: true });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });

      const exit = yield* Effect.exit(sendVirtual(registry, recordingPrompt(calls).prompt));

      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(calls, ['new']);
      assert.strictEqual(blob(registry)?.draft, 'hello');
      assert.isFalse(registry.get(virtualSendPendingAtom));
    }).pipe(Effect.scoped),
  );

  it.effect('a draft cleared while awaiting the Bind sends nothing', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      yield* editVirtual(registry, { draft: '' });
      yield* gate.release;
      yield* Fiber.join(send);

      assert.deepStrictEqual(recorder.prompted, []);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
    }).pipe(Effect.scoped),
  );

  it.effect('a cwd change while awaiting follows the newest Bind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });

      const send = yield* Effect.forkChild(sendVirtual(registry, recordingPrompt(calls).prompt));
      yield* gate.started;
      yield* editVirtual(registry, { cwd: '/other' });
      yield* gate.release;
      yield* Fiber.join(send);

      assert.include(calls, 'prompt:bound-2');
      assert.include(calls, 'delete:bound-1');
      assert.strictEqual(sessionsOf(registry)['bound-2'].cwd, '/other');
    }).pipe(Effect.scoped),
  );

  it.effect('a provider switch while awaiting follows the latest Bind and prompts the new provider', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      yield* installFakeAgent(calls, {}, CLAUDE);
      const registry = yield* freshRegistry;
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry, { draft: 'hello' });

      const send = yield* Effect.forkChild(sendVirtual(registry, recordingPrompt(calls).prompt));
      yield* gate.started;
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* gate.release;
      yield* Fiber.join(send);

      assert.include(calls, 'prompt:claude-1');
      assert.notInclude(calls, 'prompt:bound-1');
      assert.include(calls, 'delete:bound-1');
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'claude-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('a second Send while one is pending is ignored (one prompt)', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const first = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      yield* sendVirtual(registry, recorder.prompt);
      yield* gate.release;
      yield* Fiber.join(first);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
    }).pipe(Effect.scoped),
  );
});

/** Bound Virtual on a live session whose `model` reports `liveModel` (or unbound), then select `o1`. */
const selectO1OnVirtual = (liveModel: string | undefined) =>
  Effect.gen(function* () {
    const calls: string[] = [];
    yield* installFakeAgent(calls);
    const registry = yield* freshRegistry;
    if (liveModel === undefined) {
      yield* seedUnbound(registry, { model: 'gpt' });
    } else {
      yield* seedBound(registry, calls, { model: 'gpt' });
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          ...current.sessions,
          'bound-1': {
            ...current.sessions['bound-1'],
            configuration: normalizeConfigOptions({
              configOptions: [{ ...selectableConfig.configOptions[0], currentValue: liveModel }],
            }),
          },
        },
      }));
    }
    const liveBefore = sessionsOf(registry)['bound-1'];

    yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' });

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(blob(registry)?.configValues.model, 'o1');
    assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Virtual' });
    assert.strictEqual(sessionsOf(registry)['bound-1'], liveBefore);
  }).pipe(Effect.scoped);

/** Index whose default row advertises `gpt` and `o1`; only `gpt` is hydrated. */
const advertisedO1Index: ConfigOptionIndex = {
  byModel: {
    gpt: [
      {
        choices: [
          { id: 'gpt', name: 'gpt' },
          { id: 'o1', name: 'o1' },
        ],
        currentValue: 'gpt',
        id: 'model',
        name: 'Model',
        type: 'select',
      },
    ],
  },
  defaultModelId: 'gpt',
  unavailableModelIds: [],
};

describe('Config (blob only while Virtual)', () => {
  it.effect('matching the live Bound session: blob updated, no set_config_option, live unchanged (#217)', () =>
    selectO1OnVirtual('o1'),
  );

  it.effect('differing from the live Bound session: blob updated, no set_config_option', () =>
    selectO1OnVirtual('gpt'),
  );

  it.effect('unbound: blob updated, no RPC', () => selectO1OnVirtual(undefined));

  it.effect('Lazy hydrate: an advertised model with no row is picked on the Bound session, then written', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);

      yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' });

      assert.deepStrictEqual(calls, ['set:model:o1']);
      assert.strictEqual(blob(registry)?.configValues.model, 'o1');
    }).pipe(Effect.scoped),
  );

  it.effect(
    'Lazy hydrate: the pick is recorded on the Bound session, so Materialize sets a later blob-only pick back',
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        yield* installFakeAgent(calls);
        const registry = yield* freshRegistry;
        yield* seedBound(registry, calls, { draft: 'hello' });
        registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);

        yield* setVirtualConfigOption(registry, {
          configId: 'model',
          launchTarget: CODEX,
          type: 'select',
          value: 'o1',
        });
        assert.deepStrictEqual(calls, ['set:model:o1']);
        assert.strictEqual(configValue(sessionsOf(registry)['bound-1'].configuration, 'model'), 'o1');

        // `gpt` has a row: blob only.
        yield* setVirtualConfigOption(registry, {
          configId: 'model',
          launchTarget: CODEX,
          type: 'select',
          value: 'gpt',
        });
        yield* sendVirtual(registry, recordingPrompt(calls).prompt);

        assert.deepStrictEqual(calls, ['set:model:o1', 'set:model:gpt', 'prompt:bound-1']);
      }).pipe(Effect.scoped),
  );

  it.effect('Lazy hydrate: a failed pick writes nothing', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { failSetConfig: true });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { model: 'gpt' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);

      yield* setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' });

      assert.deepStrictEqual(calls, ['set:model:o1']);
      assert.strictEqual(blob(registry)?.configValues.model, 'gpt');
    }).pipe(Effect.scoped),
  );
});

describe('Provider hooks', () => {
  it.effect('a stopped provider unbinds the blob and drops its launch target and Config; the draft stays', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'keep', model: 'o1' });

      resetVirtualOnProviderStopped(registry, CLAUDE);
      assert.strictEqual(blob(registry)?.sessionId, 'bound-1');

      const id = blob(registry)?.id ?? '';
      resetVirtualOnProviderStopped(registry, CODEX);
      assert.deepStrictEqual(blob(registry), {
        attachments: [],
        configValues: {},
        cwd: '/proj',
        draft: 'keep',
        id,
        launchTarget: undefined,
        sessionId: undefined,
      });
    }).pipe(Effect.scoped),
  );

  it.effect('an index publish resets Virtual Config values the index no longer offers', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { model: 'retired' });

      resetVirtualUnsupportedConfig(registry, CODEX, advertisedO1Index);

      assert.deepStrictEqual(blob(registry)?.configValues, { model: 'gpt' });
    }).pipe(Effect.scoped),
  );
});

/** Registry + real AtomFns (Virtual mutators and the Composer submit) on a mock host. Disposed when the scope closes. */
const atomFnHarness = Effect.gen(function* () {
  const registry = yield* freshRegistry;
  const runtime = createHostRuntime(mockHostLayer);
  const virtual = createVirtualSessionAtoms(runtime);
  const { submitComposerAtomFn } = createComposerAtoms(runtime);
  registry.mount(virtual.ensureVirtualSessionAtomFn);
  registry.mount(virtual.patchVirtualSessionAtomFn);
  registry.mount(virtual.setVirtualLaunchTargetAtomFn);
  registry.mount(submitComposerAtomFn);
  return { ...virtual, registry, submitComposerAtomFn };
});

/** Virtual on `/proj` + Codex, unbound with no Bind in flight, provider `ready` — seeded through the AtomFns. */
const seedUnboundViaAtomFns = Effect.fnUntraced(function* (h: Effect.Success<typeof atomFnHarness>) {
  setPhase(h.registry, CODEX, 'connecting');
  yield* runAtomFn(h.registry, h.ensureVirtualSessionAtomFn, { cwd: '/proj' });
  yield* runAtomFn(h.registry, h.setVirtualLaunchTargetAtomFn, CODEX);
  setPhase(h.registry, CODEX, 'ready');
});

describe('AtomFns', () => {
  it.effect('Send through the Composer submit reaches the agent via the Session-arm send', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls);
      const h = yield* atomFnHarness;
      yield* seedUnboundViaAtomFns(h);
      yield* runAtomFn(h.registry, h.patchVirtualSessionAtomFn, { draft: 'hello' });

      yield* runAtomFn(h.registry, h.submitComposerAtomFn, undefined);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
      assert.isNull(h.registry.get(virtualSessionAtom));
      assert.deepStrictEqual(h.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
      const transcript = sessionsOf(h.registry)['bound-1'].transcript.items;
      assert.deepInclude(transcript[0], { kind: 'user_message', text: 'hello' });
    }).pipe(Effect.scoped),
  );

  it.effect('a draft edit while a cwd Bind is in flight does not drop the Bind (bug A)', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const h = yield* atomFnHarness;
      yield* seedUnboundViaAtomFns(h);

      h.registry.set(h.patchVirtualSessionAtomFn, { cwd: '/other' });
      yield* gate.started;
      // Re-invoking the same AtomFn disposes the context the Bind was started from.
      yield* runAtomFn(h.registry, h.patchVirtualSessionAtomFn, { draft: 'hello' });
      yield* gate.release;
      yield* runAtomFn(h.registry, h.submitComposerAtomFn, undefined);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
      assert.deepStrictEqual(h.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
    }).pipe(Effect.scoped),
  );

  it.effect('a second Send while one is pending leaves one prompt and a finished Materialize (bug B)', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      const prompted = yield* Deferred.make<undefined>();
      yield* installFakeAgent(calls, { duringNew: gate.during, duringPrompt: Deferred.succeed(prompted, undefined) });
      const h = yield* atomFnHarness;
      yield* seedUnboundViaAtomFns(h);
      yield* runAtomFn(h.registry, h.patchVirtualSessionAtomFn, { draft: 'hello' });

      h.registry.set(h.submitComposerAtomFn, undefined);
      yield* gate.started;
      // Enter pressed again before React re-renders the Composer action (not awaited: the concurrent fn stays waiting).
      h.registry.set(h.submitComposerAtomFn, undefined);
      yield* Effect.yieldNow;
      yield* gate.release;
      yield* Deferred.await(prompted);

      assert.deepStrictEqual(calls, ['new', 'prompt:bound-1']);
      assert.isFalse(h.registry.get(virtualSendPendingAtom));
      assert.isNull(h.registry.get(virtualSessionAtom));
      assert.deepStrictEqual(h.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
    }).pipe(Effect.scoped),
  );
});

/** Let every runnable fiber progress (no TestClock timeouts under `it.effect`). */
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true });

describe('#278 regressions', () => {
  it.effect('F1: Send follows the newer provider Bind while the obsolete Bind is still held', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      yield* installFakeAgent(calls, {}, CLAUDE);
      const registry = yield* freshRegistry;
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* settle;

      // A (Codex) `session/new` is still held: B must already have been prompted exactly once.
      assert.deepStrictEqual(
        calls.filter(call => call.startsWith('prompt:')),
        ['prompt:claude-1'],
      );

      yield* gate.release;
      yield* Fiber.join(send);
      assert.notInclude(calls, 'prompt:bound-1');
      assert.include(calls, 'delete:bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('F2: a delayed lazy model pick does not overwrite the Config of a switched provider', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      yield* installFakeAgent(calls, {}, CLAUDE);
      const registry = yield* freshRegistry;
      setPhase(registry, CLAUDE, 'ready');
      yield* seedBound(registry, calls);
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* bindVirtualOnUsable(registry, CLAUDE);
      const claudeValues = blob(registry)?.configValues;
      assert.deepStrictEqual(claudeValues, {});

      yield* gate.release;
      yield* Fiber.join(pick);

      assert.strictEqual(blob(registry)?.launchTarget, CLAUDE);
      assert.deepStrictEqual(blob(registry)?.configValues, {});
    }).pipe(Effect.scoped),
  );

  it.effect('F2: a delayed lazy model pick does not write into a replacement blob', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls);
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      yield* discardVirtual(registry);
      yield* ensureVirtual(registry, { cwd: '/proj' });
      yield* setVirtualLaunchTarget(registry, CODEX);
      const replacementId = blob(registry)?.id;
      const before = blob(registry)?.configValues;

      yield* gate.release;
      yield* Fiber.join(pick);
      // Let the replacement blob's detached Bind finish so it cannot leak into the next test.
      yield* settle;

      assert.strictEqual(blob(registry)?.id, replacementId);
      assert.deepStrictEqual(blob(registry)?.configValues, before);
    }).pipe(Effect.scoped),
  );

  it.effect('F3: Send waits for a pending lazy model pick before prompting', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);
      const recorder = recordingPrompt(calls);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* settle;

      // The pick's response is still held: no prompt may have reached the agent.
      assert.deepStrictEqual(
        calls.filter(call => call.startsWith('prompt:')),
        [],
      );

      yield* gate.release;
      yield* Fiber.join(pick);
      yield* Fiber.join(send);
      assert.deepStrictEqual(calls, ['set:model:o1', 'prompt:bound-1']);
    }).pipe(Effect.scoped),
  );

  it.effect('F3: a provider switch while parked on a held pick sends on the new provider without releasing it', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      yield* installFakeAgent(calls, {}, CLAUDE);
      const registry = yield* freshRegistry;
      setPhase(registry, CLAUDE, 'ready');
      yield* seedBound(registry, calls, { draft: 'hello' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);
      const recorder = recordingPrompt(calls);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* settle;
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      yield* settle;

      // A's pick is still held: B was prompted anyway.
      assert.deepStrictEqual(
        calls.filter(call => call.startsWith('prompt:')),
        ['prompt:claude-1'],
      );

      yield* gate.release;
      yield* Fiber.join(pick);
      yield* Fiber.join(send);
      assert.notInclude(calls, 'prompt:bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('F3: a failed pick lets Send proceed with the previous selection', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { setConfig: () => Effect.andThen(gate.during, Effect.fail('pick-failed')) });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello', model: 'gpt' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);
      const recorder = recordingPrompt(calls);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* settle;
      assert.deepStrictEqual(recorder.prompted, []);

      yield* gate.release;
      yield* Fiber.join(pick);
      yield* Fiber.join(send);

      assert.strictEqual(recorder.prompted.length, 1);
      assert.strictEqual(registry.get(lastCreateDefaultsAtom)?.configValues.model, 'gpt');
    }).pipe(Effect.scoped),
  );

  it.effect('F3: Send sees the picked model once the pick settles', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);
      const recorder = recordingPrompt(calls);

      const pick = yield* Effect.forkChild(
        setVirtualConfigOption(registry, { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' }),
      );
      yield* gate.started;
      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* settle;
      yield* gate.release;
      yield* Fiber.join(pick);
      yield* Fiber.join(send);

      assert.strictEqual(registry.get(lastCreateDefaultsAtom)?.configValues.model, 'o1');
    }).pipe(Effect.scoped),
  );

  it.effect('F3: Send waits for every overlapping pick', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello' });
      registry.set(configOptionIndexAtom(CODEX), advertisedO1Index);
      const recorder = recordingPrompt(calls);
      const arg = { configId: 'model', launchTarget: CODEX, type: 'select', value: 'o1' } as const;

      // The first pick is held; the second one settles at once and must not hide the first from Send.
      const first = yield* Effect.forkChild(setVirtualConfigOption(registry, arg));
      yield* gate.started;
      const second = yield* Effect.forkChild(setVirtualConfigOption(registry, arg));
      yield* Fiber.join(second);
      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* settle;
      assert.deepStrictEqual(recorder.prompted, []);

      yield* gate.release;
      yield* Fiber.join(first);
      yield* Fiber.join(send);
      assert.strictEqual(recorder.prompted.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('F1: a cwd change while waiting follows the newest Bind and cleans up the orphan', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      yield* editVirtual(registry, { cwd: '/other' });
      yield* settle;

      assert.deepStrictEqual(
        calls.filter(call => call.startsWith('prompt:')),
        ['prompt:bound-2'],
      );

      yield* gate.release;
      yield* Fiber.join(send);
      yield* settle;
      assert.include(calls, 'delete:bound-1');
      assert.notInclude(calls, 'prompt:bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('F1: a failed replacement Bind fails Send with ProviderUnavailable and cleans up the orphan', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      yield* installFakeAgent(calls, { failNew: true }, CLAUDE);
      const registry = yield* freshRegistry;
      setPhase(registry, CLAUDE, 'ready');
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      yield* setVirtualLaunchTarget(registry, CLAUDE);
      const exit = yield* Fiber.await(send);
      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(recorder.prompted, []);
      assert.strictEqual(blob(registry)?.draft, 'hello');

      yield* gate.release;
      yield* settle;
      assert.include(calls, 'delete:bound-1');
    }).pipe(Effect.scoped),
  );

  it.effect('F1: Connection lost while waiting does not prompt, keeps the draft, and cleans up the orphan', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      const registry = yield* freshRegistry;
      const fold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry,
        runFork: () => undefined,
      });
      yield* installFakeAgent(calls, { duringNew: gate.during, reports: fold });
      yield* seedUnbound(registry, { draft: 'hello' });
      const recorder = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, recorder.prompt));
      yield* gate.started;
      fold.onConnectionLost();
      yield* gate.release;
      yield* settle;
      setPhase(registry, CODEX, 'error');
      const exit = yield* Fiber.await(send);

      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(recorder.prompted, []);
      assert.strictEqual(blob(registry)?.draft, 'hello');
      assert.isFalse(registry.get(virtualSendPendingAtom));
    }).pipe(Effect.scoped),
  );

  it.effect('R1: a refused first prompt restores the draft and attachments to the Session', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const h = yield* atomFnHarness;
      yield* installFakeAgent(calls, {
        duringSetConfig: Effect.sync(() => {
          // A turn is somehow in flight on the Session: Send is refused before any user message.
          updateHarnessSnapshot(h.registry, CODEX, current => ({
            ...current,
            sessions: {
              ...current.sessions,
              'bound-1': { ...current.sessions['bound-1'], pendingClientRequest: 'prompt' },
            },
          }));
        }),
      });
      const attachment = {
        byteLength: 1,
        id: 'a1',
        mimeType: 'image/png',
        name: 'a.png',
        previewDataUrl: 'data:image/png;base64,AA==',
        uri: 'file:///a.png',
      };
      yield* seedBound(h.registry, calls, { draft: 'hello', model: 'o1' });
      yield* editVirtual(h.registry, { attachments: [attachment] });

      yield* Effect.exit(runAtomFn(h.registry, h.submitComposerAtomFn, undefined));

      assert.notInclude(calls, 'prompt:bound-1');
      assert.deepStrictEqual(h.registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
      const composer = h.registry.get(composerAtom);
      assert.strictEqual(composer.draft, 'hello');
      assert.deepStrictEqual(composer.attachments, [attachment]);
    }).pipe(Effect.scoped),
  );

  it.effect('R1: a prompt that began is not restored to the Session draft', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { prompt: 'fail' });
      const h = yield* atomFnHarness;
      yield* seedBound(h.registry, calls, { draft: 'hello' });

      yield* Effect.exit(runAtomFn(h.registry, h.submitComposerAtomFn, undefined));

      assert.include(calls, 'prompt:bound-1');
      assert.strictEqual(h.registry.get(composerAtom).draft, '');
    }).pipe(Effect.scoped),
  );

  it.effect('R1: an explicit provider Stop during Materialize keeps the draft; a later Send prompts once', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringSetConfig: gate.during });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });
      const first = recordingPrompt(calls);

      const send = yield* Effect.forkChild(sendVirtual(registry, first.prompt));
      yield* gate.started;
      // Stop: the harness drops the live sessions and resets the Virtual target.
      updateHarnessSnapshot(registry, CODEX, current => ({ ...current, sessions: {} }));
      resetVirtualOnProviderStopped(registry, CODEX);
      setPhase(registry, CODEX, 'connecting');
      yield* gate.release;
      const exit = yield* Fiber.await(send);

      assert.isTrue(Exit.isFailure(exit));
      assert.deepStrictEqual(first.prompted, []);
      assert.strictEqual(blob(registry)?.draft, 'hello');
      assert.isFalse(registry.get(virtualMaterializingAtom));

      setPhase(registry, CODEX, 'ready');
      yield* setVirtualLaunchTarget(registry, CODEX);
      const second = recordingPrompt(calls);
      yield* sendVirtual(registry, second.prompt);
      assert.strictEqual(second.prompted.length, 1);
      assert.strictEqual(first.prompted.length + second.prompted.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('R1: an ordinary Config rejection on a live Session keeps the soft behavior (Send still prompts)', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* installFakeAgent(calls, { rejectSetConfig: true });
      const registry = yield* freshRegistry;
      yield* seedBound(registry, calls, { draft: 'hello', model: 'o1' });
      const recorder = recordingPrompt(calls);

      yield* sendVirtual(registry, recorder.prompt);

      assert.strictEqual(recorder.prompted.length, 1);
      assert.isNull(blob(registry));
    }).pipe(Effect.scoped),
  );

  it.effect('R1: Connection lost during Materialize keeps the draft and attachments, with no prompt', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      const h = yield* atomFnHarness;
      const fold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry: h.registry,
        runFork: () => undefined,
      });
      yield* installFakeAgent(calls, {
        reports: fold,
        setConfig: () => Effect.andThen(gate.during, Effect.fail('connection lost')),
      });
      const attachment = {
        byteLength: 1,
        id: 'a1',
        mimeType: 'image/png',
        name: 'a.png',
        previewDataUrl: 'data:image/png;base64,AA==',
        uri: 'file:///a.png',
      };
      yield* seedBound(h.registry, calls, { draft: 'hello', model: 'o1' });
      yield* editVirtual(h.registry, { attachments: [attachment] });

      h.registry.set(h.submitComposerAtomFn, undefined);
      yield* gate.started;
      fold.onConnectionLost();
      yield* gate.release;
      yield* settle;

      assert.isFalse(h.registry.get(virtualMaterializingAtom));
      assert.notInclude(calls, 'prompt:bound-1');
      assert.strictEqual(blob(h.registry)?.draft, 'hello');
      assert.deepStrictEqual(blob(h.registry)?.attachments, [attachment]);
    }).pipe(Effect.scoped),
  );
});

describe('rebindVirtual', () => {
  it.effect('waits for an in-flight Bind (old mcpServers), then replaces its session with a fresh Bind', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const gate = yield* gated;
      yield* installFakeAgent(calls, { duringNew: gate.during });
      const registry = yield* freshRegistry;
      yield* seedUnbound(registry);
      const binding = yield* Effect.forkChild(bindVirtualOnUsable(registry, CODEX));
      yield* gate.started;

      const rebinding = yield* Effect.forkChild(rebindVirtual(registry));
      yield* Effect.yieldNow;
      assert.isUndefined(blob(registry)?.sessionId);

      yield* gate.release;
      yield* Fiber.join(binding);
      yield* Fiber.join(rebinding);
      yield* Effect.yieldNow;

      assert.include(calls, 'delete:bound-1');
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
    }).pipe(Effect.scoped),
  );
});

describe('Recreated Virtual bind', () => {
  it.effect('a recreated virtual session starts its own bind for the same key', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const registry = yield* freshRegistry;
      yield* installFakeAgent(calls, {
        duringNew: onlyFirst(
          Effect.gen(function* () {
            yield* discardVirtual(registry);
            yield* Effect.orDie(ensureVirtual(registry, { cwd: '/proj' }));
            yield* Effect.orDie(setVirtualLaunchTarget(registry, CODEX));
          }),
        ),
      });
      yield* seedUnbound(registry);
      yield* bindVirtualOnUsable(registry, CODEX);
      yield* Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true });
      assert.strictEqual(blob(registry)?.sessionId, 'bound-2');
      assert.include(calls, 'delete:bound-1');
      assert.deepStrictEqual(Object.keys(sessionsOf(registry)), ['bound-2']);
    }).pipe(Effect.scoped),
  );
});
