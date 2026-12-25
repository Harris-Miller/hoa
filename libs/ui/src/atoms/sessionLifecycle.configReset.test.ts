/** Activation keeps a loaded Session's Config (the agent's load response wins); only an Unavailable model is reset (ADR-0016). */
import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { ConfigOptionIndex, ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { configValue } from '@lib/orchestration/harness/sessionConfiguration';
import { appendUserChatMessage } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Effect } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom, configOptionIndexAtom } from './backendState.atoms.ts';
import type { FakeAgentOpts } from './fakeAgent.testing.ts';
import { advertise, CODEX, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';

/** An index that does not know `gpt` (the fake `session/load` reports `gpt`); its default model is `o1`. */
const indexWithoutGpt: ConfigOptionIndex = {
  byModel: {
    o1: [{ choices: [{ id: 'o1', name: 'o1' }], currentValue: 'o1', id: 'model', name: 'Model', type: 'select' }],
  },
  defaultModelId: 'o1',
  unavailableModelIds: [],
};

/** An inactive Session `s1` in `/proj` (no transcript, so activation loads it), Bootstrap `ready`. */
const activate = Effect.fnUntraced(function* (
  fake: FakeAgentOpts = {},
  index: ConfigOptionIndex = indexWithoutGpt,
  configValues?: ConfigOptionValues,
  resume?: boolean,
) {
  const calls: string[] = [];
  const registry = yield* freshRegistry;
  yield* installFakeAgent(calls, fake);
  const runtime = createHostRuntime(mockHostLayer);
  const atoms = createSessionLifecycleAtoms(runtime);
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [{ cwd: '/proj', sessionId: 's1', ...(configValues === undefined ? {} : { configValues }) }],
    sessions: {
      s1: {
        ...initialSessionSnapshot('s1', 'inactive'),
        cwd: '/proj',
        ...(resume === true
          ? { transcript: appendUserChatMessage(initialSessionSnapshot('s1', 'inactive').transcript, 'hello') }
          : {}),
      },
    },
  }));
  advertise(
    registry,
    CODEX,
    resume === true
      ? { agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } } }
      : { agentCapabilities: { loadSession: true } },
  );
  registry.set(configOptionIndexAtom(CODEX), index);

  yield* runAtomFn(registry, atoms.activateSessionAtomFn, { launchTarget: CODEX, sessionId: 's1' });

  return {
    calls,
    history: registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory,
    s1: registry.get(backendHarnessSnapshotAtom(CODEX)).sessions.s1,
  };
});

/** `gpt` is Unavailable; the default row is on `o1` while the provider recommends `o3`. */
const indexWithUnavailableGpt: ConfigOptionIndex = {
  byModel: {
    o1: [
      {
        choices: ['o1', 'o3', 'gpt'].map(id => ({ id, name: id })),
        currentValue: 'o1',
        id: 'model',
        name: 'Model',
        recommendedValue: 'o3',
        type: 'select',
      },
    ],
  },
  defaultModelId: 'o1',
  unavailableModelIds: ['gpt'],
};

describe('activation Config', () => {
  it.effect('sets the model before effort even when effort is reported first', () =>
    Effect.gen(function* () {
      const effort = {
        id: 'reasoning_effort',
        name: 'Effort',
        type: 'select' as const,
        currentValue: 'low',
        options: [
          { name: 'Low', value: 'low' },
          { name: 'High', value: 'high' },
        ],
      };
      const model = {
        id: 'model',
        name: 'Model',
        type: 'select' as const,
        currentValue: 'gpt',
        options: [
          { name: 'gpt', value: 'gpt' },
          { name: 'o1', value: 'o1' },
        ],
      };
      const { calls, s1 } = yield* activate(
        {
          loadConfig: { configOptions: [effort, model] },
          setConfig: (id, value) =>
            Effect.succeed({
              configOptions: [
                { ...effort, currentValue: id === 'reasoning_effort' ? value : 'low' },
                { ...model, currentValue: 'o1' },
              ],
            }),
        },
        indexWithoutGpt,
        { model: 'o1', reasoning_effort: 'high' },
      );
      assert.deepStrictEqual(calls, ['load:s1', 'set:model:o1', 'set:reasoning_effort:high']);
      assert.strictEqual(configValue(s1.configuration, 'reasoning_effort'), 'high');
    }).pipe(Effect.scoped),
  );

  it.effect('restores saved values after resume', () =>
    Effect.gen(function* () {
      const { calls, s1 } = yield* activate({}, indexWithoutGpt, { model: 'o1' }, true);
      assert.deepStrictEqual(calls, ['resume:s1', 'set:model:o1']);
      assert.strictEqual(configValue(s1.configuration, 'model'), 'o1');
    }).pipe(Effect.scoped),
  );

  it.effect('restores the saved model without changing its history record', () =>
    Effect.gen(function* () {
      const { calls, s1, history } = yield* activate({}, indexWithoutGpt, { model: 'o1' });
      assert.deepStrictEqual(calls, ['load:s1', 'set:model:o1']);
      assert.strictEqual(configValue(s1.configuration, 'model'), 'o1');
      assert.deepStrictEqual(history[0].configValues, { model: 'o1' });
    }).pipe(Effect.scoped),
  );

  it.effect('finishes activation when restoring a saved value fails', () =>
    Effect.gen(function* () {
      const { s1, history } = yield* activate({ failSetConfig: true }, indexWithoutGpt, { model: 'o1' });
      assert.strictEqual(s1.status, 'active');
      assert.strictEqual(configValue(s1.configuration, 'model'), 'gpt');
      assert.deepStrictEqual(history[0].configValues, { model: 'o1' });
    }).pipe(Effect.scoped),
  );

  it.effect('reports the actual model when its fallback RPC fails', () =>
    Effect.gen(function* () {
      const { s1 } = yield* activate(
        {
          failSetConfig: true,
          loadConfig: {
            configOptions: [
              {
                id: 'model',
                name: 'Model',
                type: 'select',
                currentValue: 'gpt',
                options: [
                  { name: 'GPT', value: 'gpt' },
                  { name: 'O1', value: 'o1' },
                ],
                _meta: { jetbrains: { air: { recommendedValue: 'o1' } } },
              },
            ],
          },
        },
        indexWithoutGpt,
        { model: 'missing' },
      );
      assert.deepStrictEqual(s1.configRestoreNotices, ['Model is no longer available; using GPT']);
    }).pipe(Effect.scoped),
  );

  it.effect('keeps the loaded configuration when the index does not know its model (no reset)', () =>
    Effect.gen(function* () {
      const { calls, s1 } = yield* activate();

      assert.deepStrictEqual(calls, ['load:s1']);
      assert.strictEqual(s1.status, 'active');
      assert.strictEqual(configValue(s1.configuration, 'model'), 'gpt');
    }).pipe(Effect.scoped),
  );

  it.effect('resets an Unavailable loaded model to the default row current value, never the recommended one', () =>
    Effect.gen(function* () {
      const { calls, s1 } = yield* activate({}, indexWithUnavailableGpt);

      assert.deepStrictEqual(calls, ['load:s1', 'set:model:o1']);
      assert.strictEqual(s1.status, 'active');
      assert.strictEqual(configValue(s1.configuration, 'model'), 'o1');
    }).pipe(Effect.scoped),
  );

  it.effect('a refused reset still activates, on the loaded configuration', () =>
    Effect.gen(function* () {
      const { calls, s1 } = yield* activate({ failSetConfig: true }, indexWithUnavailableGpt);

      assert.deepStrictEqual(calls, ['load:s1', 'set:model:o1']);
      assert.strictEqual(s1.status, 'active');
      assert.strictEqual(configValue(s1.configuration, 'model'), 'gpt');
    }).pipe(Effect.scoped),
  );
});
