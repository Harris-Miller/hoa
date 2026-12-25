import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import { closeOnAgent } from '@lib/orchestration/harness/closeOnAgent';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { dropSession, endSessionClose } from '@lib/orchestration/harness/harnessStateTransitions';
import { beginSessionDelete } from '@lib/orchestration/harness/sessionLifecycle';
import { deleteSession as deleteOnAgent } from '@lib/orchestration/harness/sessionRpc';
import { annotateLaunchTargetLogs, annotateSessionLogs } from '@lib/orchestration/harness/sessionTelemetry';
import { Effect, Exit } from 'effect';

import { HoaStateUnavailable } from '../host/hoaStateUnavailable.ts';
import { hubSessionModeAtom, runHubAction } from '../host/hubControl.ts';
import { hubStore } from '../host/hubStore.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { backendHarnessSnapshotAtom, selectedAtom } from './backendState.atoms.ts';
import { clearHandoffSource, clearHandoffSourcesOfProject } from './handoffState.atoms.ts';
import { removePins } from './pinnedSessions.atoms.ts';
import { dropProjectRows, projectMembershipAtom, refreshProjects } from './projects.atoms.ts';
import { projectsLoadedAtom } from './projectsState.atoms.ts';
import { deactivateSession } from './sessionLifecycle.ts';
import { logSessionFailure, sessionSpan, updateAndClearSelection } from './sessionVerb.ts';
import type { Registry } from './sessionVerb.ts';
import { endSpawnedChildren } from './spawnedSubagent/index.ts';
import { untrackSession } from './trackedSessions/index.ts';
import { clearSelectedIfMissing, discardVirtual, ensureVirtual, virtualSessionAtom } from './virtualSession.atoms.ts';
import { orphanFromWorkstream } from './workstreams.atoms.ts';
/**
 * Session teardown: removes every local trace of a Session (its spawned children, snapshot row, Selected, Tracked record,
 * Handoff source, pin and Workstream membership). A future concept that references a Session adds its removal here.
 */
export const tearDownSessionLocally = Effect.fnUntraced(function* (registry: Registry, arg: SessionTarget) {
  yield* endSpawnedChildren(registry, arg);

  yield* updateAndClearSelection(registry, arg.launchTarget, arg.sessionId, current =>
    dropSession(current, arg.sessionId),
  );
  yield* untrackSession(arg.launchTarget, arg.sessionId);
  // Its saved Handoff retry and archive offer go with it.
  clearHandoffSource(registry, arg.launchTarget, arg.sessionId);
  yield* removePins(registry, arg.launchTarget, [arg.sessionId]);
  yield* orphanFromWorkstream(registry, arg).pipe(
    Effect.catchCause(cause => Effect.logWarning('orphan deleted session failed', cause)),
  );
});

/**
 * Delete: always untracks (the row, its Tracked session record and its pin go whatever the agent-side calls do), ends
 * its Spawned subagent children, closes an open Session on the agent best-effort, then `session/delete` where
 * advertised (its failure is raised after the untrack). Without a usable backend it only untracks. Refused with
 * `SessionCloseBlocked`, before any of that, while a Rewind is pending.
 */
export const deleteSession = Effect.fn('deleteSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    if (registry.get(hubSessionModeAtom)) {
      yield* runHubAction(registry, { op: 'deleteSession', input: arg });
      return;
    }
    const snapshot = registry.get(backendHarnessSnapshotAtom(arg.launchTarget));
    const usable = isUsablePhase(snapshot.phase);

    const session = arg.sessionId in snapshot.sessions ? snapshot.sessions[arg.sessionId] : undefined;
    const needsClose = session !== undefined && session.status !== 'inactive';
    const blocked = beginSessionDelete(registry, arg);
    if (blocked !== undefined) return yield* blocked;
    yield* tearDownSessionLocally(registry, arg).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          updateHarnessSnapshot(registry, arg.launchTarget, current => endSessionClose(current, arg.sessionId));
        }),
      ),
    );

    if (!usable) {
      yield* Effect.logWarning('deleteSession untracked only; backend not usable').pipe(
        annotateLaunchTargetLogs(arg.launchTarget),
      );
      return;
    }

    // An active session is closed on the agent whether or not it advertises `session/delete`.
    if (needsClose) {
      yield* Effect.logInfo('Closing session before delete').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      yield* closeOnAgent(snapshot.agentCapabilities, arg.launchTarget, arg.sessionId).pipe(Effect.ignore);
    }
    if (snapshot.agentCapabilities.sessionDelete) {
      yield* Effect.logInfo('Deleting session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
      yield* deleteOnAgent(arg.launchTarget, arg.sessionId);
    }
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('deleteSession', arg)),
);

/**
 * The local half of archiving a Project, run by every connected instance when the archive reaches it (and again after a
 * reconnect, for an archive it missed): Deactivates each of the Project's Active sessions concurrently (each Deactivate
 * logs its own failure; the first is raised at the end, never blocking the cleanup), resets Selected to a fresh Virtual
 * draft when it belonged to the Project, and clears the Handoff sources of its sessions. Never deletes sessions or pins, and
 * never touches the agent-side sessions. Idempotent.
 */
export const archiveProjectLocally = Effect.fn('archiveProjectLocally')(function* (
  registry: Registry,
  projectId: string,
) {
  const { activeSessions, selectedInProject, virtualBoundInProject } = registry.get(projectMembershipAtom(projectId));
  const virtual = registry.get(virtualSessionAtom);
  // The Bound Virtual session is closed by discarding the blob below, not here; see `projectMembership` for the rule.
  const toDeactivate = activeSessions.filter(
    target => !(virtualBoundInProject && target.sessionId === virtual?.sessionId),
  );
  const exits = yield* Effect.forEach(
    toDeactivate,
    target =>
      Effect.exit(
        Effect.gen(function* () {
          if (registry.get(hubSessionModeAtom)) yield* runHubAction(registry, { op: 'snooze', input: target });
          else yield* deactivateSession(registry, target);
        }),
      ),
    {
      concurrency: 'unbounded',
    },
  );
  const selectedBefore = registry.get(selectedAtom);
  if (virtualBoundInProject) {
    yield* discardVirtual(registry);
    // The discard clears Selected unconditionally; an unrelated Selected session must survive it.
    if (!selectedInProject && selectedBefore !== undefined) registry.set(selectedAtom, selectedBefore);
  }
  // Selected belonged to the Project (or was just cleared by the discard): fall back to a Virtual draft, keeping
  // an existing unrelated one.
  if (selectedInProject || (virtualBoundInProject && registry.get(selectedAtom) === undefined)) {
    yield* ensureVirtual(registry, {});
  }
  clearHandoffSourcesOfProject(registry, projectId);
  clearSelectedIfMissing(registry);
  const failed = exits.find(Exit.isFailure);
  if (failed !== undefined) {
    return yield* failed;
  }
});

/**
 * Archive a Project: archives it in the hub (it leaves Session History and the pickers; its sessions, their archived flags and
 * pins stay as they are), then runs the local cleanup. Other connected instances run the cleanup when the change reaches them.
 */
export const archiveProject = Effect.fn('archiveProject')(function* (registry: Registry, projectId: string) {
  if (!registry.get(projectsLoadedAtom)) {
    return yield* Effect.die(HoaStateUnavailable.for('Projects'));
  }
  yield* hubStore.archiveProject({ id: projectId });
  // Rereading the Projects also runs the cleanup (it is the same path an archive from another instance takes).
  yield* refreshProjects(registry);
  yield* archiveProjectLocally(registry, projectId);
  dropProjectRows(registry, projectId);
});
