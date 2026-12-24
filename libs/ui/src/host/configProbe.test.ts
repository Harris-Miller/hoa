import { join, sep } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import type {
  NormalizedBooleanConfigOption,
  NormalizedSelectConfigOption,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import {
  configOptionIndexIsNonempty,
  ConfigProbeError,
  configValuesFromOptions,
  preserveConfigValuesOnModelChange,
  runAuthProbe,
  runConfigProbe,
  runFullConfigProbe,
} from '@lib/orchestration/harness/configProbe';
import { Effect, Exit } from 'effect';
import { layerNoop } from 'effect/FileSystem';

import { effortOption, modelSelectOption, rowIds } from './configOptionIndexFixtures.ts';

const selectOption = (id: string, currentValue: string, choices: readonly string[]): NormalizedSelectConfigOption => ({
  choices: choices.map(choice => ({ id: choice, name: choice })),
  currentValue,
  id,
  name: id,
  type: 'select',
});

const booleanOption = (id: string, currentValue: boolean): NormalizedBooleanConfigOption => ({
  currentValue,
  id,
  name: id,
  type: 'boolean',
});

const probeServices = layerNoop({
  makeTempDirectory: () => Effect.succeed('/tmp/hoa-config-probe-test'),
  remove: () => Effect.void,
});

const LEAK_DIR = join(sep, 'tmp', 'leak-check');

describe('preserveConfigValuesOnModelChange', () => {
  it('keeps valid picks, resets missing/invalid to currentValue, drops absent ids', () => {
    const next = preserveConfigValuesOnModelChange({ effort: 'stale', gone: 'x', mode: 'plan', model: 'opus' }, [
      selectOption('model', 'opus', ['sonnet', 'opus']),
      selectOption('mode', 'default', ['default', 'plan']),
      selectOption('effort', 'low', ['low', 'high']),
    ]);
    assert.deepStrictEqual(next, { effort: 'low', mode: 'plan', model: 'opus' });
  });

  it('falls back to the recommended value (else current) for an invalid prior select value', () => {
    const effort = { ...selectOption('effort', 'low', ['low', 'high']), recommendedValue: 'high' };
    assert.deepStrictEqual(
      preserveConfigValuesOnModelChange({ effort: 'stale', model: 'opus' }, [
        selectOption('model', 'opus', ['sonnet', 'opus']),
        effort,
      ]),
      { effort: 'high', model: 'opus' },
    );
    const badRecommendation = { ...effort, recommendedValue: 'nope' };
    assert.deepStrictEqual(preserveConfigValuesOnModelChange({ model: 'opus' }, [badRecommendation]), {
      effort: 'low',
    });
  });

  it('preserves boolean picks across model change when option remains', () => {
    const next = preserveConfigValuesOnModelChange({ 'fast-mode': true, model: 'opus' }, [
      selectOption('model', 'opus', ['sonnet', 'opus']),
      booleanOption('fast-mode', false),
    ]);
    assert.deepStrictEqual(next, { 'fast-mode': true, model: 'opus' });
  });
});

describe('configValuesFromOptions / nonempty', () => {
  it('maps currentValues and reports nonempty index', () => {
    const options = [selectOption('model', 'sonnet', ['sonnet']), booleanOption('fast-mode', false)];
    assert.deepStrictEqual(configValuesFromOptions(options), { 'fast-mode': false, model: 'sonnet' });
    assert.isTrue(
      configOptionIndexIsNonempty({
        byModel: { sonnet: options },
        defaultModelId: 'sonnet',
        unavailableModelIds: [],
      }),
    );
    assert.isFalse(configOptionIndexIsNonempty(undefined));
    assert.isFalse(configOptionIndexIsNonempty({ byModel: {}, defaultModelId: 'x', unavailableModelIds: [] }));
  });
});

describe('runConfigProbe', () => {
  const makeAgent = (calls: string[], response: unknown, closeFails = false) => ({
    'session/close': () => {
      calls.push('close');
      return closeFails ? Effect.fail('close-failed') : Effect.void;
    },
    'session/delete': () => {
      calls.push('delete');
      return closeFails ? Effect.fail('delete-failed') : Effect.void;
    },
    'session/new': () => {
      calls.push('new');
      return Effect.succeed({ sessionId: 'probe-1', ...(response as object) });
    },
  });

  it.effect('seeds model list and default row from one session/new; close/delete failure still returns index', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const agent = makeAgent(
        calls,
        { configOptions: [modelSelectOption('sonnet', ['sonnet', 'opus']), effortOption('high')] },
        true,
      );

      const index = yield* runConfigProbe(agent);
      assert.strictEqual(index.defaultModelId, 'sonnet');
      assert.deepStrictEqual(Object.keys(index.byModel), ['sonnet']);
      assert.deepStrictEqual(rowIds(index, 'sonnet'), ['model', 'effort']);
      assert.deepStrictEqual(index.unavailableModelIds, []);
      assert.deepStrictEqual(calls, ['new', 'close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('the auth-only probe succeeds on a session/new with no model row and cleans up', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      yield* runAuthProbe(makeAgent(calls, {}));
      assert.deepStrictEqual(calls, ['new', 'close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('sends no Additional directories on its session/new', () =>
    Effect.gen(function* () {
      const params: unknown[] = [];
      const agent = {
        ...makeAgent([], { configOptions: [modelSelectOption('sonnet', ['sonnet']), effortOption('high')] }),
        'session/new': (request: unknown) => {
          params.push(request);
          return Effect.succeed({
            configOptions: [modelSelectOption('sonnet', ['sonnet']), effortOption('high')],
            sessionId: 'probe-1',
          });
        },
      };

      yield* runConfigProbe(agent);

      assert.strictEqual(params.length, 1);
      assert.isFalse('additionalDirectories' in (params[0] as object));
      assert.isFalse('systemPrompt' in (params[0] as object));
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('fails when session/new reports only a mode option (no models); still cleans up', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const agent = makeAgent(calls, { configOptions: [{ id: 'mode', name: 'Mode', type: 'select' }] });
      const error = yield* Effect.flip(runConfigProbe(agent));
      assert.instanceOf(error, ConfigProbeError);
      assert.strictEqual(error.message, 'The agent reported no models');
      assert.deepStrictEqual(calls, ['new', 'close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );
});

describe('runFullConfigProbe', () => {
  const rowFor = (modelId: string, effort: string, models: readonly string[]) => ({
    configOptions: [modelSelectOption(modelId, models), effortOption(effort)],
  });
  const MODELS = ['a', 'b', 'c'];
  const makeFullAgent = (
    calls: string[],
    setConfig: (modelId: string) => Effect.Effect<unknown, unknown>,
    newFails = false,
  ) => ({
    'session/close': () => Effect.sync(() => calls.push('close')),
    'session/delete': () => Effect.sync(() => calls.push('delete')),
    'session/new': () =>
      newFails
        ? Effect.fail(new Error('new-failed'))
        : Effect.succeed({ sessionId: 'probe-1', ...rowFor('a', 'low', MODELS) }),
    'session/set_config_option': ({ value }: { value: string }) => {
      calls.push(`pick:${value}`);
      return setConfig(value);
    },
  });

  it.effect('indexes every advertised model row; a refused pick is Unavailable', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const agent = makeFullAgent(calls, modelId =>
        modelId === 'c' ? Effect.fail({ _tag: 'AcpError' }) : Effect.succeed(rowFor(modelId, 'high', MODELS)),
      );

      const index = yield* runFullConfigProbe(agent);
      assert.deepStrictEqual(Object.keys(index.byModel).sort(), ['a', 'b']);
      assert.strictEqual(index.defaultModelId, 'a');
      assert.deepStrictEqual(index.unavailableModelIds, ['c']);
      assert.deepStrictEqual(calls, ['pick:b', 'pick:c', 'close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('fails without picking when session/new names no current model', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const { currentValue: _omitted, ...model } = modelSelectOption('', MODELS);
      const agent = {
        ...makeFullAgent(calls, () => Effect.void),
        'session/new': () => Effect.succeed({ configOptions: [model], sessionId: 'probe-1' }),
      };
      const error = yield* Effect.flip(runFullConfigProbe(agent));
      assert.instanceOf(error, ConfigProbeError);
      assert.deepStrictEqual(calls, ['close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('a transport failure fails the whole probe and still cleans up', () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const agent = makeFullAgent(calls, () => Effect.fail({ _tag: 'TransportError' }));
      assert.isTrue(Exit.isFailure(yield* Effect.exit(runFullConfigProbe(agent))));
      assert.deepStrictEqual(calls, ['pick:b', 'close', 'delete']);
    }).pipe(Effect.provide(probeServices)),
  );

  it.effect('removes the temp cwd when session/new fails', () =>
    Effect.gen(function* () {
      const removed: string[] = [];
      const layer = layerNoop({
        makeTempDirectory: () => Effect.succeed(LEAK_DIR),
        remove: path => Effect.sync(() => removed.push(path)),
      });
      const agent = makeFullAgent([], () => Effect.void, true);
      assert.isTrue(Exit.isFailure(yield* Effect.exit(runFullConfigProbe(agent).pipe(Effect.provide(layer)))));
      assert.deepStrictEqual(removed, [LEAK_DIR]);
      const cold = yield* Effect.exit(runConfigProbe(agent).pipe(Effect.provide(layer)));
      assert.isTrue(Exit.isFailure(cold));
      assert.deepStrictEqual(removed, [LEAK_DIR, LEAK_DIR]);
    }),
  );
});
