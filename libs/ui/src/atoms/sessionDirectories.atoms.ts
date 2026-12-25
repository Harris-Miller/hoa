/** Editing a session's Additional directories (desktop ADRs 0024, 0027): the record changes; an open idle session reloads with it. */
import { PathState } from '@lib/context-services';
import { normalizeProjectDirectories } from '@lib/hoa-home';
import { closeOnAgent } from '@lib/orchestration/harness/closeOnAgent';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { markSessionInactive, replaceSessionHistory } from '@lib/orchestration/harness/harnessStateTransitions';
import { resolveSessionDirectories, sameDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { Effect } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';
import { Atom } from 'effect/reactivity';

import { sessionDirectoriesChanged } from '../analytics/catalog.ts';
import { captureEvent } from '../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../createHostRuntime.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { needsReopen } from '../host/reopenCwd.ts';
import { canApplySessionDirectoriesLive, sessionDirectoriesBusyReason } from '../host/sessionDirectoriesLive.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { reopenSession } from './sessionLifecycle.ts';

/** What an edit did: whether the list changed, and how many directories the session has now. */
export type SessionDirectoriesEdit = { readonly changed: boolean; readonly count: number };

/**
 * Sets a Tracked session's Additional directories (absolute, deduped, never its own cwd). Only the History row changes: it is
 * marked edited, so the next activation sends this list (it wins over the Agent-side snapshot and over the Workspace file),
 * and the persister writes the record. A live session is never touched or torn down: ACP takes directories only on
 * `session/new`, `load`, `resume` and `fork`. Nothing happens for an untracked session or an unchanged list.
 */
export const setSessionDirectories = (
  registry: AtomRegistry.AtomRegistry,
  target: SessionTarget,
  directories: readonly string[],
): SessionDirectoriesEdit => {
  const snapshot = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === target.sessionId);
  if (entry === undefined) return { changed: false, count: 0 };
  const session = target.sessionId in snapshot.sessions ? snapshot.sessions[target.sessionId] : undefined;
  const wanted = normalizeProjectDirectories(entry.cwd, directories);
  const current = resolveSessionDirectories(session, entry).additionalDirectories;
  if (sameDirectories(wanted, current)) return { changed: false, count: wanted.length };
  updateHarnessSnapshot(registry, target.launchTarget, state =>
    replaceSessionHistory(
      state,
      state.sessionHistory.map(row => {
        if (row.sessionId !== target.sessionId) return row;
        const { additionalDirectories: _previous, ...rest } = row;
        return { ...rest, ...(wanted.length === 0 ? {} : { additionalDirectories: wanted }), directoriesEdited: true };
      }),
    ),
  );
  return { changed: true, count: wanted.length };
};

/**
 * Saves a directory edit (ADR 0027). An open, idle session whose Agent takes directories on resume/load reloads in place:
 * `session/close` first (a failure changes nothing and is raised), then the record edit, then `session/resume` (or `load`)
 * with the new list; Selection stays. If that reopen fails the old record is restored and reopened, and the failure is raised. A busy open session is refused. Any other session gets the record-only edit and picks it up on its next activation.
 */
export const applySessionDirectories = Effect.fn('applySessionDirectories')(function* (
  registry: AtomRegistry.AtomRegistry,
  target: SessionTarget,
  directories: readonly string[],
) {
  const snapshot = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
  const entry = snapshot.sessionHistory.find(row => row.sessionId === target.sessionId);
  const session = target.sessionId in snapshot.sessions ? snapshot.sessions[target.sessionId] : undefined;
  if (entry === undefined) return { changed: false, count: 0 };
  const wanted = normalizeProjectDirectories(entry.cwd, directories);
  const unchanged = sameDirectories(wanted, resolveSessionDirectories(session, entry).additionalDirectories);
  // The session may have become busy while the dialog was open: refuse rather than leave the live session out of sync.
  const busy = session === undefined ? undefined : sessionDirectoriesBusyReason(snapshot, session);
  if (!unchanged && busy !== undefined) return yield* Effect.fail(new Error(busy));
  if (unchanged || session === undefined || !canApplySessionDirectoriesLive(snapshot, session)) {
    return setSessionDirectories(registry, target, directories);
  }
  // A session moved while open reloads where it runs: the edit must not depend on the saved destination.
  const inPlace = needsReopen(session, entry) && session.cwd !== undefined ? { liveCwd: session.cwd } : {};
  if (inPlace.liveCwd !== undefined) {
    const pathState = yield* PathState;
    if ((yield* pathState.stateOf(inPlace.liveCwd)) === 'absent') {
      return yield* Effect.fail(
        new Error('The current session folder is missing. Reopen the session before editing its directories.'),
      );
    }
    const latest = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
    const latestSession = latest.sessions[target.sessionId];
    if (latestSession?.status !== 'active' || latestSession.cwd !== inPlace.liveCwd) {
      return yield* Effect.fail(new Error('The session changed while checking its folder. Try saving again.'));
    }
    const reason = sessionDirectoriesBusyReason(latest, latestSession);
    if (reason !== undefined) return yield* Effect.fail(new Error(reason));
  }
  yield* closeOnAgent(snapshot.agentCapabilities, target.launchTarget, target.sessionId);
  updateHarnessSnapshot(registry, target.launchTarget, current => markSessionInactive(current, target.sessionId));
  const edit = setSessionDirectories(registry, target, directories);
  const reopened = yield* reopenSession(registry, { ...target, keepSelection: true }, inPlace);
  if (reopened._tag === 'Activated') return edit;
  // The new list did not open: put the old record back and reopen with it, so the conversation is not left closed.
  const previous = resolveSessionDirectories(session, entry).additionalDirectories;
  updateHarnessSnapshot(registry, target.launchTarget, current => {
    const restored = replaceSessionHistory(
      current,
      current.sessionHistory.map(row => (row.sessionId === target.sessionId ? entry : row)),
    );
    // The failed activation left the new list on the Session snapshot, which would win over the restored row.
    const failed = restored.sessions[target.sessionId];
    if (failed === undefined) return restored;
    const { additionalDirectories: _failed, ...rest } = failed;
    return {
      ...restored,
      sessions: {
        ...restored.sessions,
        [target.sessionId]: previous === undefined ? rest : { ...rest, additionalDirectories: previous },
      },
    };
  });
  yield* reopenSession(registry, { ...target, keepSelection: true }, inPlace);
  return yield* Effect.fail(
    new Error('Could not reopen the session with the new directories; the previous ones were restored.'),
  );
});

export const createSessionDirectoriesAtoms = ({ atomRuntime }: Pick<HostRuntimeBag, 'atomRuntime'>) => {
  const applySessionDirectoriesAtomFn = atomRuntime
    .fn((arg: SessionTarget & { readonly directories: readonly string[] }, get: Atom.FnContext) =>
      Effect.gen(function* () {
        if (get(hubSessionModeAtom)) {
          const result = yield* runHubAction(get.registry, { op: 'applyDirectories', input: arg });
          if (result.directoryCount !== undefined) {
            yield* captureEvent(sessionDirectoriesChanged(result.directoryCount));
          }
          return;
        }
        const { changed, count } = yield* applySessionDirectories(get.registry, arg, arg.directories);
        if (changed) yield* captureEvent(sessionDirectoriesChanged(count));
      }).pipe(Effect.withSpan('applySessionDirectoriesAtomFn', { root: true })),
    )
    .pipe(Atom.keepAlive);
  return { applySessionDirectoriesAtomFn };
};
