import { MOUNTED_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
/** The AtomFns of `sessionMoves.ts`: each under its root span, with its success-only Analytics event. */
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import { projectRelocated, sessionsMoved } from '../analytics/catalog.ts';
import { trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hubFeedsAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { sessionDirectoriesBusyReason } from '../host/sessionDirectoriesLive.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import {
  canReopenElsewhere,
  needsRelocationReopen,
  previewMove,
  previewRelocation,
  saveMove,
  saveRelocation,
} from './sessionMoves.ts';
import type { MoveDestination, MovePreview, RelocationPreview } from './sessionMoves.ts';

/** Whether saving `preview` would close a busy session: one `saveRelocation` reopens. */
export const projectRelocationInterruptsWorkAtom = Atom.family((preview: RelocationPreview | undefined) =>
  Atom.make(get => {
    if (preview === undefined) return false;
    const hubMode = get(hubSessionModeAtom);
    const summary = hubMode ? get(hubFeedsAtom).get('summary')?.state : undefined;
    return preview.sessions.some(target => {
      const { destinationUsable, launchTarget, sessionId } = target;
      if (!destinationUsable || !MOUNTED_AGENT_LAUNCH_TARGETS.includes(launchTarget)) return false;
      const snapshot = get(backendHarnessSnapshotAtom(launchTarget));
      const session = snapshot.sessions[sessionId];
      const row =
        summary !== undefined && 'providers' in summary
          ? summary.providers[launchTarget].sessions[sessionId]
          : undefined;
      return (
        session?.status === 'active' &&
        canReopenElsewhere(snapshot, launchTarget) &&
        needsRelocationReopen(session, target, hubMode) &&
        (row?.relocationBusy === true ||
          row?.needsInput === true ||
          sessionDirectoriesBusyReason(snapshot, session) !== undefined)
      );
    });
  }),
);

export const createSessionMoveAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  const previewRelocationAtomFn = atomRuntime
    .fn((arg: { readonly destination: string; readonly projectId: string }, get: Atom.FnContext) =>
      previewRelocation(get.registry, arg.projectId, arg.destination).pipe(
        Effect.withSpan('previewRelocationAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const relocateProjectAtomFn = atomRuntime
    .fn((arg: { readonly preview: RelocationPreview; readonly allowInterruptions: boolean }, get: Atom.FnContext) =>
      saveRelocation(get.registry, arg.preview, arg.allowInterruptions).pipe(
        trackEvent(projectRelocated(arg.preview.sessions.length)),
        Effect.withSpan('relocateProjectAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const previewMoveAtomFn = atomRuntime
    .fn((arg: { readonly destination: string; readonly targets: readonly SessionTarget[] }, get: Atom.FnContext) =>
      previewMove(get.registry, arg.targets, arg.destination).pipe(
        Effect.withSpan('previewMoveAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const moveSessionsAtomFn = atomRuntime
    .fn((arg: { readonly destination: MoveDestination; readonly preview: MovePreview }, get: Atom.FnContext) =>
      saveMove(get.registry, arg.preview, arg.destination).pipe(
        trackEvent(sessionsMoved(arg.preview.sessions.length, arg.destination._tag)),
        Effect.withSpan('moveSessionsAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  return {
    moveSessionsAtomFn,
    previewMoveAtomFn,
    previewRelocationAtomFn,
    relocateProjectAtomFn,
  };
};
