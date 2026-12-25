/**
 * Session configuration changes: every `session/set_config_option` the Harness sends (glossary: Session configuration,
 * Config change, Lazy hydrate; desktop ADR-0007, ADR-0016).
 *
 * Interface:
 * - {@link setSessionConfigOption}: the user's Config change on an active Session (gated, optimistic).
 * - {@link applySessionConfigValue}: one Harness-driven set (the Virtual Lazy hydrate pick).
 * - {@link applySessionConfigValues}: Config diffs for Materialize, Handoff and the activation reset.
 * - {@link applyRecommendedValues}: follow-up onto the Session's own Recommended values.
 * - {@link configureNewSession}: the Materialize / Handoff entry point: values, then Recommended values.
 *
 * Invariants:
 * 1. One Session configuration. A Session's selected model and mode are its `model` / `mode` options; no other field
 *    holds them.
 * 2. Latest-snapshot folds. Every agent response is folded into the Session configuration of the latest snapshot. No
 *    write here uses a snapshot value read before an RPC wait, except the single `previous` option value of rule 4.
 * 3. Atomic begin (Config change). In one snapshot write: if the option already has the value, nothing happens and no
 *    RPC is sent; if the Composer action rule (Bootstrap usable, Session active, no Pending client request or Pending
 *    interaction) does not decide Send, it fails with {@link SessionConfigUnavailable} and the snapshot is unchanged;
 *    otherwise the Pending client request `config` and the optimistic value are set together.
 * 4. Own-write rollback (Config change). A failed set (typed error or defect) reverts that one option to its previous
 *    value only if it still holds the value the change wrote. An interrupted set reverts nothing. The Pending client
 *    request is always cleared, including on interrupt.
 * 5. No resurrection. A fold or end for a Session no longer in the map leaves it absent.
 * 6. Config diffs ({@link applySessionConfigValues}): recomputed from the latest Session after each set; each option is
 *    attempted at most once; the first failure stops the loop (`stoppedEarly: true`), and so does a missing Session;
 *    nothing is gated or optimistic, and it never fails.
 * 7. Lazy hydrate is unchanged. Every set goes through `sessionRpc.setConfigOption`, which reports `ModelPicked` /
 *    `ModelPickFailed` to the Harness event fold.
 *
 * Error modes: {@link SessionConfigUnavailable} (a refused Config change); `BackendNotConnected` and RPC errors from
 * `setConfigOption` ({@link setSessionConfigOption}, {@link applySessionConfigValue}). {@link applySessionConfigValues}
 * and {@link configureNewSession} never fail.
 */
import { Cause, Effect, Exit, Schema } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { sessionAttributes } from '../telemetryKeys.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { ConfigOptionValues } from './configProbe.ts';
import { backendHarnessSnapshotAtom, modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { applyConfigResult, beginConfigChange, endConfigChange } from './harnessStateTransitions.ts';
import { configValueDiffs, recommendedValueDiffs } from './sessionConfiguration.ts';
import type { ConfigValueDiff } from './sessionConfiguration.ts';
import { setConfigOption } from './sessionRpc.ts';
import { annotateSessionLogs } from './sessionTelemetry.ts';

type Registry = AtomRegistry.AtomRegistry;

export type SessionConfigTarget = {
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
};

/** A Config change was refused because the Composer action rule does not decide Send for the Session right now. */
export class SessionConfigUnavailable extends Schema.TaggedError<SessionConfigUnavailable>()(
  'SessionConfigUnavailable',
  { message: Schema.String },
) {}

type SetConfigOptionError = Effect.Error<ReturnType<typeof setConfigOption>>;

/** One Harness-driven set; the response is folded into the latest snapshot. */
export const applySessionConfigValue = Effect.fnUntraced(function* (
  registry: Registry,
  { launchTarget, sessionId }: SessionConfigTarget,
  change: ConfigValueDiff,
  stillCurrent?: () => boolean,
): Effect.fn.Return<void, SetConfigOptionError> {
  const response = yield* setConfigOption(
    launchTarget,
    sessionId,
    change.configId,
    change.type === 'boolean' ? { type: 'boolean', value: change.value } : { type: 'select', value: change.value },
  );
  if (stillCurrent?.() !== false) {
    updateHarnessSnapshot(registry, launchTarget, current => applyConfigResult(current, sessionId, change, response));
  }
});

/** The user's Config change on an active Session. */
export const setSessionConfigOption = Effect.fn('setSessionConfigOption')(function* (
  registry: Registry,
  target: SessionConfigTarget,
  change: ConfigValueDiff,
): Effect.fn.Return<void, SessionConfigUnavailable | SetConfigOptionError> {
  const { launchTarget, sessionId } = target;
  yield* Effect.annotateCurrentSpan(sessionAttributes(launchTarget, sessionId));
  // Begin and installing the end run uninterruptibly: no interrupt can land between them (invariant 4).
  return yield* Effect.uninterruptibleMask(restore =>
    Effect.gen(function* () {
      const begun = modifyHarnessSnapshot(registry, launchTarget, current => {
        const result = beginConfigChange(current, sessionId, change);
        return [result, result._tag === 'Begun' ? result.snapshot : current];
      });
      if (begun._tag === 'Unchanged') {
        return;
      }
      if (begun._tag === 'Refused') {
        const reason = begun.action._tag === 'Unavailable' ? begun.action.reason : begun.action._tag;
        return yield* new SessionConfigUnavailable({
          message: `Config changes are not available for this session right now (${reason})`,
        });
      }
      return yield* restore(applySessionConfigValue(registry, target, change)).pipe(
        Effect.onExit(exit =>
          Effect.sync(() => {
            const failed = Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause);
            updateHarnessSnapshot(registry, launchTarget, current =>
              endConfigChange(current, sessionId, failed ? { change, previous: begun.previous } : undefined),
            );
          }),
        ),
        Effect.tapCause(cause =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logError('Config change failed; reverting', cause).pipe(
                annotateSessionLogs(launchTarget, sessionId),
              ),
        ),
      );
    }),
  );
});

/** Bring a Session's configuration to `values`, one set at a time (Config diffs). Never fails. */
export const applySessionConfigValues = Effect.fn('applySessionConfigValues')(function* (
  registry: Registry,
  target: SessionConfigTarget,
  values: ConfigOptionValues,
  stillCurrent?: () => boolean,
): Effect.fn.Return<{ readonly stoppedEarly: boolean; readonly failedConfigId?: string }> {
  const attempted = new Set<string>();
  for (;;) {
    const { sessions } = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
    if (stillCurrent?.() === false || !(target.sessionId in sessions)) {
      return { stoppedEarly: true };
    }
    const diff = configValueDiffs(sessions[target.sessionId].configuration ?? [], values).find(
      candidate => !attempted.has(candidate.configId),
    );
    if (diff === undefined) {
      return { stoppedEarly: false };
    }
    attempted.add(diff.configId);
    const exit = yield* Effect.exit(applySessionConfigValue(registry, target, diff, stillCurrent));
    if (Exit.isFailure(exit)) {
      yield* Effect.logWarning('Config diff failed; stopping').pipe(
        annotateSessionLogs(target.launchTarget, target.sessionId),
      );
      return { stoppedEarly: true, failedConfigId: diff.configId };
    }
  }
});

/**
 * Follow-up to {@link applySessionConfigValues} for a new Session: move every select option the user did not set
 * (`userKeys`) onto its Recommended value, read from the Session's own configuration after the earlier sets were
 * folded (a model change reveals that model's options). Same loop rules as Config diffs. Never for a loaded or
 * resumed Session.
 */
export const applyRecommendedValues = Effect.fn('applyRecommendedValues')(function* (
  registry: Registry,
  target: SessionConfigTarget,
  userKeys: ReadonlySet<string>,
  stillCurrent?: () => boolean,
): Effect.fn.Return<{ readonly stoppedEarly: boolean }> {
  const attempted = new Set<string>();
  for (;;) {
    const { sessions } = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
    if (stillCurrent?.() === false || !(target.sessionId in sessions)) {
      return { stoppedEarly: true };
    }
    const diff = recommendedValueDiffs(sessions[target.sessionId].configuration ?? [], userKeys).find(
      candidate => !attempted.has(candidate.configId),
    );
    if (diff === undefined) {
      return { stoppedEarly: false };
    }
    attempted.add(diff.configId);
    const exit = yield* Effect.exit(applySessionConfigValue(registry, target, diff, stillCurrent));
    if (Exit.isFailure(exit)) {
      yield* Effect.logWarning('Recommended value diff failed; stopping').pipe(
        annotateSessionLogs(target.launchTarget, target.sessionId),
      );
      return { stoppedEarly: true };
    }
  }
});

/**
 * The configuration steps of every new Session (Materialize, Handoff): apply `values`, then, unless that stopped early,
 * move every select option not in `explicitKeys` onto its Recommended value. `values` may carry more than the user picked
 * (Materialize fills in Recommended ones), so `explicitKeys` is separate; it defaults to the keys of `values`. Returns whether
 * either step stopped early.
 */
export const configureNewSession = Effect.fn('configureNewSession')(function* (
  registry: Registry,
  target: SessionConfigTarget,
  values: ConfigOptionValues,
  explicitKeys: ReadonlySet<string> = new Set(Object.keys(values)),
  stillCurrent?: () => boolean,
): Effect.fn.Return<NewSessionConfigResult> {
  const applied = yield* applySessionConfigValues(registry, target, values, stillCurrent);
  if (applied.stoppedEarly) {
    return { stoppedEarly: true, stage: 'explicit' };
  }
  const recommended = yield* applyRecommendedValues(registry, target, explicitKeys, stillCurrent);
  return recommended.stoppedEarly ? { stoppedEarly: true, stage: 'recommended' } : { stoppedEarly: false };
});

export type NewSessionConfigResult =
  | { readonly stoppedEarly: false }
  | { readonly stoppedEarly: true; readonly stage: 'explicit' | 'recommended' };
