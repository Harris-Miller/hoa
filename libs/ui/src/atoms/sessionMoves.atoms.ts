/** The AtomFns of `sessionMoves.ts`: each under its root span, with its success-only Analytics event. */
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import { projectRelocated, sessionCwdRestored, sessionsMoved } from '../analytics/catalog.ts';
import { captureEvent, trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { MOUNTED_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { sessionDirectoriesBusyReason } from '../host/sessionDirectoriesLive.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { previewMove, previewRelocation, restoreSessionCwd, saveMove, saveRelocation } from './sessionMoves.ts';
import type { MoveDestination, MovePreview, RelocationPreview } from './sessionMoves.ts';

export const projectRelocationInterruptsWorkAtom = Atom.family((projectId: string) =>
  Atom.make(get =>
    MOUNTED_AGENT_LAUNCH_TARGETS.some(launchTarget => {
      const snapshot = get(backendHarnessSnapshotAtom(launchTarget));
      return snapshot.sessionHistory.some(row => {
        const session = snapshot.sessions[row.sessionId];
        return (
          row.projectId === projectId &&
          session !== undefined &&
          sessionDirectoriesBusyReason(snapshot, session) !== undefined
        );
      });
    }),
  ),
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
    .fn((arg: { readonly preview: RelocationPreview }, get: Atom.FnContext) =>
      saveRelocation(get.registry, arg.preview).pipe(
        Effect.tap(({ count }) => captureEvent(projectRelocated(count))),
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
        Effect.tap(count => captureEvent(sessionsMoved(count, arg.destination._tag))),
        Effect.withSpan('moveSessionsAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  const restoreSessionCwdAtomFn = atomRuntime
    .fn((target: SessionTarget) =>
      restoreSessionCwd(target).pipe(
        trackEvent(sessionCwdRestored(), restored => restored),
        Effect.asVoid,
        Effect.withSpan('restoreSessionCwdAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  return {
    moveSessionsAtomFn,
    previewMoveAtomFn,
    previewRelocationAtomFn,
    relocateProjectAtomFn,
    restoreSessionCwdAtomFn,
  };
};
