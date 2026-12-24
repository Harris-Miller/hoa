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
import type { SessionTarget } from '../host/projectSessions.ts';
import { editFromHere } from './editFromHere.ts';
import type { EditFromHereArg } from './editFromHere.ts';
import {
  activateSession,
  archiveSession,
  archiveSessions,
  deactivateSession,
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

export const createSessionLifecycleAtoms = (runtime: HostRuntimeBag) => {
  const { atomRuntime } = runtime;

  const clearSelectedAtomFn = atomRuntime
    .fn((_arg: undefined, get: Atom.FnContext) => select(get.registry, undefined))
    .pipe(Atom.keepAlive);

  const activateSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget & { readonly keepSelection?: true }, get: Atom.FnContext) =>
      activateSession(get.registry, arg).pipe(rootSpan('activateSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  /** Follow a Handoff lineage link: select the other session (activation unarchives it), then count the click. */
  const openHandoffLineageLinkAtomFn = atomRuntime
    .fn(
      (
        arg: SessionTarget & { readonly direction: HandoffLinkDirection; readonly surface: HandoffLinkSurface },
        get: Atom.FnContext,
      ) =>
        activateSession(get.registry, { launchTarget: arg.launchTarget, sessionId: arg.sessionId }).pipe(
          trackEvent(handoffLineageLinkOpened(arg.direction, arg.surface)),
          rootSpan('openHandoffLineageLinkAtomFn', arg),
        ),
    )
    .pipe(Atom.keepAlive);

  const forkSessionAtomFn = atomRuntime
    .fn(
      (arg: SessionTarget & { readonly cwd: string; readonly directories?: readonly string[] }, get: Atom.FnContext) =>
        forkSession(get.registry, arg).pipe(
          trackEvent(sessionForked(arg.launchTarget), Boolean),
          rootSpan('forkSessionAtomFn', arg),
        ),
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
        forkSession(get.registry, arg).pipe(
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
      deactivateSession(get.registry, arg).pipe(rootSpan('deactivateSessionAtomFn', arg)),
    )
    .pipe(Atom.keepAlive);

  const archiveProjectAtomFn = atomRuntime
    .fn((projectId: string, get: Atom.FnContext) =>
      archiveProject(get.registry, projectId).pipe(trackEvent(projectArchived()), rootSpan('archiveProjectAtomFn')),
    )
    .pipe(Atom.keepAlive);

  const archiveSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget, get: Atom.FnContext) =>
      archiveSession(get.registry, arg).pipe(
        trackEvent(sessionArchived(arg.launchTarget)),
        rootSpan('archiveSessionAtomFn', arg),
      ),
    )
    .pipe(Atom.keepAlive);

  const unarchiveSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget, get: Atom.FnContext) =>
      unarchiveSession(get.registry, arg).pipe(
        trackEvent(sessionUnarchived(arg.launchTarget)),
        rootSpan('unarchiveSessionAtomFn', arg),
      ),
    )
    .pipe(Atom.keepAlive);

  const archiveSessionsAtomFn = atomRuntime
    .fn((targets: readonly SessionTarget[], get: Atom.FnContext) =>
      archiveSessions(get.registry, targets).pipe(
        // One event per Session, same as the single action, so bulk and single counts agree.
        Effect.tap(() =>
          Effect.forEach(targets, target => captureEvent(sessionArchived(target.launchTarget)), { discard: true }),
        ),
        rootSpan('archiveSessionsAtomFn'),
      ),
    )
    .pipe(Atom.keepAlive);

  const unarchiveSessionsAtomFn = atomRuntime
    .fn((targets: readonly SessionTarget[], get: Atom.FnContext) =>
      unarchiveSessions(get.registry, targets).pipe(
        Effect.tap(() =>
          Effect.forEach(targets, target => captureEvent(sessionUnarchived(target.launchTarget)), { discard: true }),
        ),
        rootSpan('unarchiveSessionsAtomFn'),
      ),
    )
    .pipe(Atom.keepAlive);

  const renameSessionAtomFn = atomRuntime
    .fn((arg: SessionTarget & { readonly title: string }, get: Atom.FnContext) =>
      renameSession(get.registry, arg).pipe(
        trackEvent(sessionRenamed(arg.launchTarget), Boolean),
        rootSpan('renameSessionAtomFn', arg),
      ),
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
