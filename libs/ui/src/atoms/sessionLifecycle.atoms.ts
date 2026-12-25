import type { ForkPoint } from '@lib/orchestration/harness/forkPoint';
import { sessionAttributes } from '@lib/orchestration/telemetryKeys';
/**
 * Session lifecycle AtomFns: the React edge over the verbs in `sessionLifecycle.ts`, `sessionTeardown.ts` and `sessionReactivation.ts`. Each runs one verb under the
 * action's root span; the verbs log their own failures. Non-React callers use the verbs directly, never these AtomFns (a non-concurrent AtomFn
 * interrupts its previous run when set again).
 */
import { Effect } from 'effect';
import { Atom } from 'effect/reactivity';

import {
  handoffLineageLinkOpened,
  projectArchived,
  sessionArchived,
  sessionDeleted,
  sessionForked,
  sessionForkedAtMessage,
  sessionRenamed,
  sessionRewoundForEdit,
  sessionUnarchived,
} from '../analytics/catalog.ts';
import { captureEvent, trackEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import type { HandoffLinkDirection, HandoffLinkSurface } from '../host/handoffLineage.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { editFromHere } from './editFromHere.ts';
import type { EditFromHereArg } from './editFromHere.ts';
import {
  activateSession,
  archiveSession,
  archiveSessions,
  deactivateSession,
  forEachTargetContinuing,
  forkSession,
  renameSession,
  unarchiveSession,
  unarchiveSessions,
} from './sessionLifecycle.ts';
import { archiveProject, deleteSession } from './sessionTeardown.ts';
import { select } from './virtualSession.atoms.ts';

/** The action's root span (desktop ADR 0008), carrying the Session it acts on. */
const rootSpan = (name: string, target?: SessionTarget) =>
  Effect.withSpan(name, {
    attributes: target === undefined ? {} : sessionAttributes(target.launchTarget, target.sessionId),
    root: true,
  });

const activate = Effect.fnUntraced(function* (
  get: Atom.FnContext,
  arg: SessionTarget & { readonly keepSelection?: true },
) {
  if (get(hubSessionModeAtom)) {
    yield* runHubAction(get.registry, { op: 'activate', input: arg });
  } else {
    yield* activateSession(get.registry, arg);
  }
});

const fork = Effect.fnUntraced(function* (
  get: Atom.FnContext,
  arg: SessionTarget & {
    readonly cwd: string;
    readonly directories?: readonly string[];
    readonly atMessage?: ForkPoint;
  },
) {
  if (!get(hubSessionModeAtom)) return yield* forkSession(get.registry, arg);
  const { launchTarget, sessionId, cwd, directories, atMessage } = arg;
  const transcript = get(backendHarnessSnapshotAtom(launchTarget)).sessions[sessionId]?.transcript;
  const index = atMessage === undefined ? undefined : transcript?.messageIndices.get(atMessage.messageId);
  const itemId = index === undefined ? undefined : transcript?.items[index]?.id;
  if (atMessage !== undefined && itemId === undefined) return false;
  yield* runHubAction(get.registry, {
    op: 'forkSession',
    input: {
      launchTarget,
      sessionId,
      cwd,
      ...(directories === undefined ? {} : { additionalDirectories: directories }),
      ...(itemId === undefined ? {} : { itemId }),
    },
  });
  return true;
});

export const createSessionLifecycleAtoms = (runtime: HostRuntimeBag) => {
  const { atomRuntime } = runtime;

  const clearSelectedAtomFn = atomRuntime
    .fn((_arg: undefined, get: Atom.FnContext) => select(get.registry, undefined))
    .pipe(Atom.keepAlive);

  const activateSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget & { readonly keepSelection?: true }, get: Atom.FnContext) =>
      activate(get, arg).pipe(rootSpan('activateSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  /** Follow a Handoff lineage link: select the other session (activation unarchives it), then count the click. */
  const openHandoffLineageLinkAtomFn = atomRuntime
    .fn(
      (
        arg: SessionTarget & { readonly direction: HandoffLinkDirection; readonly surface: HandoffLinkSurface },
        get: Atom.FnContext,
      ) =>
        activate(get, { launchTarget: arg.launchTarget, sessionId: arg.sessionId }).pipe(
          trackEvent(handoffLineageLinkOpened(arg.direction, arg.surface)),
          rootSpan('openHandoffLineageLinkAtomFn', arg),
        ),
    )
    .pipe(Atom.keepAlive);

  const forkSessionAtomFn = atomRuntime
    .fn(
      (arg: SessionTarget & { readonly cwd: string; readonly directories?: readonly string[] }, get: Atom.FnContext) =>
        fork(get, arg).pipe(trackEvent(sessionForked(arg.launchTarget), Boolean), rootSpan('forkSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const forkSessionAtMessageAtomFn = atomRuntime
    .fn(
      (
        arg: SessionTarget & {
          readonly cwd: string;
          readonly directories?: readonly string[];
          readonly atMessage: ForkPoint;
        },
        get: Atom.FnContext,
      ) =>
        fork(get, arg).pipe(
          trackEvent(sessionForkedAtMessage(arg.launchTarget), Boolean),
          rootSpan('forkSessionAtMessageAtomFn', arg),
        ),
    )
    .pipe(Atom.keepAlive);

  const editFromHereAtomFn = atomRuntime
    .fn(
      (arg: EditFromHereArg, get: Atom.FnContext) =>
        editFromHere(get.registry, arg).pipe(
          trackEvent(sessionRewoundForEdit(arg.launchTarget), Boolean),
          rootSpan('editFromHereAtomFn', arg),
        ),
      // Each Session gates itself; editing in one must not interrupt an edit still running in another.
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  const deactivateSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget, get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? runHubAction(get.registry, { op: 'snooze', input: arg }).pipe(Effect.asVoid)
        : deactivateSession(get.registry, arg)
      ).pipe(rootSpan('deactivateSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const archiveProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      archiveProject(get.registry, projectId).pipe(trackEvent(projectArchived()), rootSpan('archiveProjectAtomFn')),
    )
    .pipe(Atom.keepAlive);

  const archiveSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget, get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? runHubAction(get.registry, { op: 'archiveSession', input: arg }).pipe(Effect.asVoid)
        : archiveSession(get.registry, arg)
      ).pipe(trackEvent(sessionArchived(arg.launchTarget)), rootSpan('archiveSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const unarchiveSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget, get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? runHubAction(get.registry, { op: 'unarchiveSession', input: arg }).pipe(Effect.asVoid)
        : unarchiveSession(get.registry, arg)
      ).pipe(trackEvent(sessionUnarchived(arg.launchTarget)), rootSpan('unarchiveSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const archiveSessionsAtomFn = atomRuntime
    .fn((targets: readonly SessionTarget[], get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? forEachTargetContinuing(targets, input =>
            runHubAction(get.registry, { op: 'archiveSession', input }).pipe(
              Effect.andThen(captureEvent(sessionArchived(input.launchTarget))),
            ),
          )
        : archiveSessions(get.registry, targets).pipe(
            Effect.tap(() =>
              Effect.forEach(targets, target => captureEvent(sessionArchived(target.launchTarget)), { discard: true }),
            ),
          )
      ).pipe(rootSpan('archiveSessionsAtomFn')),
    )
    .pipe(Atom.keepAlive);

  const unarchiveSessionsAtomFn = atomRuntime
    .fn((targets: readonly SessionTarget[], get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? forEachTargetContinuing(targets, input =>
            runHubAction(get.registry, { op: 'unarchiveSession', input }).pipe(
              Effect.andThen(captureEvent(sessionUnarchived(input.launchTarget))),
            ),
          )
        : unarchiveSessions(get.registry, targets).pipe(
            Effect.tap(() =>
              Effect.forEach(targets, target => captureEvent(sessionUnarchived(target.launchTarget)), {
                discard: true,
              }),
            ),
          )
      ).pipe(rootSpan('unarchiveSessionsAtomFn')),
    )
    .pipe(Atom.keepAlive);

  const renameSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget & { readonly title: string }, get: Atom.FnContext) =>
      (get(hubSessionModeAtom)
        ? runHubAction(get.registry, { op: 'renameSession', input: arg }).pipe(Effect.as(true))
        : renameSession(get.registry, arg)
      ).pipe(trackEvent(sessionRenamed(arg.launchTarget), Boolean), rootSpan('renameSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const deleteSessionAtomFn = atomRuntime
    .fn(
      (arg: SessionTarget, get: Atom.FnContext) =>
        deleteSession(get.registry, arg).pipe(
          trackEvent(sessionDeleted(arg.launchTarget)),
          rootSpan('deleteSessionAtomFn', arg),
        ),
      // Callers do not await the RPC, so a later Delete must not interrupt an earlier one still in flight.
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  return {
    activateSessionAtomFn,
    archiveSessionAtomFn,
    archiveSessionsAtomFn,
    clearSelectedAtomFn,
    deactivateSessionAtomFn,
    deleteSessionAtomFn,
    forkSessionAtomFn,
    forkSessionAtMessageAtomFn,
    editFromHereAtomFn,
    openHandoffLineageLinkAtomFn,
    renameSessionAtomFn,
    archiveProjectAtomFn,
    unarchiveSessionAtomFn,
    unarchiveSessionsAtomFn,
  };
};
