/** The Harness event fold (`@lib/orchestration/harness/harnessEventFold`) with this window's consequences. */
import type { HostServices } from '@lib/context-services';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { makeHarnessEventFold as makePortableEventFold } from '@lib/orchestration/harness/harnessEventFold';
import type { HarnessEventFold } from '@lib/orchestration/harness/harnessEventFold';
import { withNewModelsFirst } from '@lib/orchestration/harness/modelPickerPrefs';
import type { ModelPickerPrefs } from '@lib/orchestration/harness/modelPickerPrefs';
import { annotateLaunchTargetLogs } from '@lib/orchestration/harness/sessionTelemetry';
import { Effect, Redacted } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { hubMcpSessions } from '../host/hubSessions.ts';
import { notifySessionAttention } from '../host/notifyAttention.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { onLaunchTargetConnectionLost, spawnedMirrorOf } from './spawnedSubagent/index.ts';
import { currentUserSettings, modelPickerPrefsOf } from './userSettings/userSettingsDocument.atoms.ts';
import {
  bindVirtualOnUsable,
  resetVirtualUnsupportedConfig,
  unbindVirtualOnConnectionLost,
} from './virtualSession.atoms.ts';

export type { HarnessEventFold };

export const makeHarnessEventFold = ({
  launchTarget,
  registry,
  runFork,
  setModelPickerPrefs,
}: {
  readonly launchTarget: AgentLaunchTarget;
  /** Writes this launch target's Hidden models + Model order (new models go on top, shown). */
  readonly setModelPickerPrefs: (prefs: ModelPickerPrefs) => void;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly runFork: (effect: Effect.Effect<unknown, never, HostServices>) => void;
}): HarnessEventFold =>
  makePortableEventFold({
    launchTarget,
    registry,
    runFork,
    hooks: {
      mcp: hubMcpSessions,
      onConfigOptionIndexPublished: index => {
        resetVirtualUnsupportedConfig(registry, launchTarget, index);
      },
      onConnectionLost: () => {
        runFork(onLaunchTargetConnectionLost(registry, launchTarget));
        unbindVirtualOnConnectionLost(registry, launchTarget);
      },
      onModelsAdded: added => {
        setModelPickerPrefs(withNewModelsFirst(modelPickerPrefsOf(currentUserSettings(registry), launchTarget), added));
      },
      onPending: (snapshot, sessionId, kind) => {
        // A Spawned subagent session is a root here, but the user knows it as a child: name it under its direct parent,
        // read from the snapshot holding its mirror (the Selected session's launch target).
        const mirrorTarget = spawnedMirrorOf(registry, { launchTarget, sessionId });
        return mirrorTarget === undefined
          ? notifySessionAttention(currentUserSettings(registry), snapshot, launchTarget, sessionId, { kind })
          : notifySessionAttention(
              currentUserSettings(registry),
              registry.get(backendHarnessSnapshotAtom(mirrorTarget)),
              mirrorTarget,
              sessionId,
              { kind },
            );
      },
      onUsable: () =>
        bindVirtualOnUsable(registry, launchTarget).pipe(
          Effect.catchCause(cause =>
            Effect.logWarning('bindVirtualOnUsable failed', Redacted.make(cause)).pipe(
              annotateLaunchTargetLogs(launchTarget),
            ),
          ),
        ),
    },
  });
