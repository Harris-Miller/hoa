import type { ConfigOptionIndexDocument } from '@lib/hoa-home';
/** Config probe: disposable-cwd session → Config option index (per-model config options). */
import { CONFIG_PROBE_STEP } from '@lib/hub/telemetryKeys';
import { Cause, Effect, Exit, Option, Predicate, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';

import type { NormalizedConfigOption } from './acpSessionBootstrap.ts';
import { CONFIG_PROBE_CWD_PREFIX, normalizeConfigOptions } from './acpSessionBootstrap.ts';
import { mergeConfigOptionIndex } from './configOptionIndexHydrate.ts';
import { isModelOption } from './configOptionIndexUi.ts';

/** Shape is owned by the on-disk cache document; `unavailableModelIds` = advertised on session/new but refused when picked. */
export type ConfigOptionIndex = ConfigOptionIndexDocument;

export type ConfigOptionValues = Readonly<Record<string, boolean | string>>;

/** `session/new` listed no models, or (Full probe only) named no current one. */
export class ConfigProbeError extends Schema.TaggedError<ConfigProbeError>()('ConfigProbeError', {
  message: Schema.String,
}) {}

/** CurrentValues map from a model row (probe `currentValue`s). */
export const configValuesFromOptions = (options: readonly NormalizedConfigOption[]): ConfigOptionValues => {
  const values: Record<string, boolean | string> = {};
  for (const option of options) {
    if (option.currentValue !== undefined) {
      values[option.id] = option.currentValue;
    }
  }
  return values;
};

/** A select option's `recommendedValue` when it is one of its choices. */
export const validRecommendedValue = (option: NormalizedConfigOption): string | undefined =>
  option.type === 'select' &&
  option.recommendedValue !== undefined &&
  option.choices.some(choice => choice.id === option.recommendedValue)
    ? option.recommendedValue
    : undefined;

/** Values for a model row seeded from each option's Recommended value (else its `currentValue`). */
export const recommendedConfigValues = (options: readonly NormalizedConfigOption[]): ConfigOptionValues => {
  const values: Record<string, boolean | string> = { ...configValuesFromOptions(options) };
  for (const option of options) {
    const recommended = validRecommendedValue(option);
    if (recommended !== undefined) {
      values[option.id] = recommended;
    }
  }
  return values;
};

/**
 * Model change: keep local pick when still valid; else the Recommended value, else probe `currentValue`.
 * Drop keys absent from the new row.
 */
export const preserveConfigValuesOnModelChange = (
  previous: ConfigOptionValues,
  nextOptions: readonly NormalizedConfigOption[],
): ConfigOptionValues => {
  const next: Record<string, boolean | string> = {};
  for (const option of nextOptions) {
    const prior = Object.hasOwn(previous, option.id) ? previous[option.id] : undefined;
    if (option.type === 'select') {
      const stillValid = typeof prior === 'string' && option.choices.some(choice => choice.id === prior);
      if (stillValid) {
        next[option.id] = prior;
      } else {
        const fallback = validRecommendedValue(option) ?? option.currentValue;
        if (fallback !== undefined) {
          next[option.id] = fallback;
        }
      }
    } else if (typeof prior === 'boolean') {
      next[option.id] = prior;
    } else if (option.currentValue !== undefined) {
      next[option.id] = option.currentValue;
    }
  }
  return next;
};

export const configOptionIndexIsNonempty = (index: ConfigOptionIndex | undefined): boolean =>
  index !== undefined && Object.keys(index.byModel).length > 0;

type ProbeAgent<E = never> = {
  readonly 'session/close': (params: { sessionId: string }) => Effect.Effect<unknown, E>;
  readonly 'session/delete': (params: { sessionId: string }) => Effect.Effect<unknown, E>;
  readonly 'session/new': (params: {
    cwd: string;
    mcpServers: readonly [];
  }) => Effect.Effect<{ readonly sessionId: string }, E>;
};

/** A probe agent that can also pick a model on its probe session (Full probe). */
type FullProbeAgent<E = never> = ProbeAgent<E> & {
  readonly 'session/set_config_option': (params: {
    configId: string;
    sessionId: string;
    value: string;
  }) => Effect.Effect<unknown, E>;
};

/** Transport-level failures say nothing about a model, so they never mark it unavailable. */
export const isTransportFailure = (error: unknown): boolean =>
  Predicate.isTagged(error, 'RpcClientError') ||
  Predicate.isTagged(error, 'TransportError') ||
  Predicate.isTagged(error, 'BackendNotConnected');

const bestEffort = Effect.fn('configProbeBestEffort')(function* <E>(label: string, effect: Effect.Effect<unknown, E>) {
  const exit = yield* Effect.exit(effect);
  if (Exit.isFailure(exit)) {
    yield* Effect.logWarning('Config probe step failed', exit.cause).pipe(
      Effect.annotateLogs({ [CONFIG_PROBE_STEP]: label }),
    );
  }
});

/**
 * One disposable-cwd `session/new`, handed to `use`. The temp cwd is removed even when `session/new` fails; the probe
 * session is closed then deleted (so adapters that keep closed rows, antigravity-acp, drop it from history) only once it
 * exists. Cleanup failures warn but never fail the probe.
 */
const withProbeSession = Effect.fnUntraced(function* <A, E, E2, R>(
  agent: ProbeAgent<E>,
  use: (sessionNew: { readonly sessionId: string }) => Effect.Effect<A, E2, R>,
) {
  const fs = yield* FileSystem;
  const probeCwd = yield* fs.makeTempDirectory({ prefix: CONFIG_PROBE_CWD_PREFIX });
  return yield* Effect.gen(function* () {
    const sessionNew = yield* agent['session/new']({ cwd: probeCwd, mcpServers: [] });
    return yield* use(sessionNew).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          yield* bestEffort('session/close', agent['session/close']({ sessionId: sessionNew.sessionId }));
          yield* bestEffort('session/delete', agent['session/delete']({ sessionId: sessionNew.sessionId }));
        }),
      ),
    );
  }).pipe(Effect.ensuring(bestEffort('temp cwd remove', fs.remove(probeCwd, { force: true, recursive: true }))));
});

const defaultRow = Effect.fnUntraced(function* (sessionNew: unknown) {
  const index = mergeConfigOptionIndex(undefined, { _tag: 'SessionNew', response: sessionNew });
  if (index === undefined) {
    return yield* new ConfigProbeError({ message: 'The agent reported no models' });
  }
  return index;
});

/**
 * Cold-cache Config probe: one disposable-cwd `session/new` seeds the model list and default row; other rows
 * arrive by Lazy hydrate. Publishes nothing itself.
 */
export const runConfigProbe = Effect.fn('runConfigProbe')(function* <E>(agent: ProbeAgent<E>) {
  return yield* withProbeSession(agent, sessionNew => defaultRow(sessionNew));
});

/**
 * Auth-only probe: the same disposable `session/new` as the Config probe, discarded unread. It fails with the agent's
 * own error (for example `auth_required`) when sign-in is missing, without needing a model row in the response.
 */
export const runAuthProbe = Effect.fn('runAuthProbe')(function* <E>(agent: ProbeAgent<E>) {
  yield* withProbeSession(agent, () => Effect.void);
});

/**
 * Full probe (Rescan models): the cold probe, then every other advertised model is picked in turn on the same probe
 * session so its row (and effort levels) is indexed too. An agent-refused pick marks the model Unavailable (as Lazy
 * hydrate does); a transport failure fails the whole probe so the caller keeps its previous index.
 */
export const runFullConfigProbe = Effect.fn('runFullConfigProbe')(function* <E>(agent: FullProbeAgent<E>) {
  return yield* withProbeSession(agent, sessionNew =>
    Effect.gen(function* () {
      let index: ConfigOptionIndex = yield* defaultRow(sessionNew);
      // The default row is read without a pick, so only a model the agent reports as selected may own it.
      if (normalizeConfigOptions(sessionNew).find(isModelOption)?.currentValue === undefined) {
        return yield* new ConfigProbeError({ message: 'The agent reported no current model' });
      }
      const advertised = (index.byModel[index.defaultModelId] ?? []).find(isModelOption);
      const modelIds = advertised?.type === 'select' ? advertised.choices.map(choice => choice.id) : [];
      for (const modelId of modelIds.filter(id => id !== index.defaultModelId)) {
        const exit = yield* Effect.exit(
          agent['session/set_config_option']({ configId: 'model', sessionId: sessionNew.sessionId, value: modelId }),
        );
        if (Exit.isSuccess(exit)) {
          index = mergeConfigOptionIndex(index, { _tag: 'ModelPicked', modelId, response: exit.value }) ?? index;
        } else {
          const failure = Cause.findErrorOption(exit.cause);
          if (Option.isNone(failure) || isTransportFailure(failure.value)) {
            return yield* Effect.failCause(exit.cause);
          }
          yield* Effect.logWarning('Config probe model pick refused', exit.cause).pipe(
            Effect.annotateLogs({ [CONFIG_PROBE_STEP]: 'model pick' }),
          );
          index = mergeConfigOptionIndex(index, { _tag: 'ModelPickFailed', modelId }) ?? index;
        }
      }
      return index;
    }),
  );
});
