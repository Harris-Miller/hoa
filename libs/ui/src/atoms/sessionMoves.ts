/**
 * Relocate Project and Move sessions (desktop glossary): a preview read from the Hub store, then one transactional save of
 * it. Project relocation also reopens active sessions in this Harness.
 */
import { PathState } from '@lib/context-services';
import { normalizeProjectPath } from '@lib/hoa-home/projectPaths';
import { StaleMove } from '@lib/hub/protocol';
import type { StoreTrackedSession } from '@lib/hub/protocol';
import { Effect, Option, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import type { AtomRegistry } from 'effect/reactivity';

import type { BackendHarnessSnapshot } from '../host/acpSessionBootstrap.ts';
import { ALL_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { projectFolderOf } from '../host/gitRepoRoot.ts';
import { hubStore } from '../host/hubStore.ts';
import type { Project } from '../host/projectResolution.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { effectiveCwdOf, honorsReopenCwd, needsReopen } from '../host/reopenCwd.ts';
import { sessionDirectoriesBusyReason } from '../host/sessionDirectoriesLive.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import { dropTrackedRow } from './harnessHydration.ts';
import { refreshProjects } from './projects.atoms.ts';
import { deactivateSession, reopenSession } from './sessionLifecycle.ts';
import { syncExternalTrackedSessions } from './trackedSessions/index.ts';

/** The preview no longer has what it needs to be saved. */
export class MoveDestinationMissing extends Schema.TaggedError<MoveDestinationMissing>()('MoveDestinationMissing', {}) {
  override get message(): string {
    return 'Choose an existing folder. A file or a missing path cannot be used.';
  }
}

export type MovingSession = {
  readonly honorsReopenCwd: boolean;
  readonly launchTarget: AgentLaunchTarget;
  /** The folder it would reopen in now. */
  readonly from: string;
  readonly projectId: string | null;
  readonly revision: string;
  readonly sessionId: string;
  readonly title: string | undefined;
};

export type RelocatingSession = MovingSession & {
  /** Whether `reopenCwd` was a usable folder at preview time. */
  readonly destinationUsable: boolean;
  /** Where it reopens once the Project is relocated. */
  readonly reopenCwd: string;
};

export type RelocationPreview = {
  readonly cwd: string;
  readonly fromCwd: string;
  readonly sessions: readonly RelocatingSession[];
  readonly project: Project;
};

export type MovePreview = {
  /** An archived Project holding `root`'s default identity, when no unarchived one qualifies: nothing can be created. */
  readonly archived: Project | undefined;
  /** The unarchived directory Projects at `root`; none means the save creates one. */
  readonly candidates: readonly Project[];
  readonly cwd: string;
  /** The Project folder of `cwd`: its git repo's primary checkout root, else itself. */
  readonly root: string;
  readonly sessions: readonly MovingSession[];
};

export type MoveDestination =
  | { readonly _tag: 'create'; readonly name: string }
  | { readonly _tag: 'project'; readonly projectId: string };

const movingSession = (launchTarget: AgentLaunchTarget, row: StoreTrackedSession): MovingSession => ({
  from: effectiveCwdOf(row),
  honorsReopenCwd: honorsReopenCwd(launchTarget),
  launchTarget,
  projectId: row.projectId,
  revision: row.revision,
  sessionId: row.sessionId,
  title: typeof row.payload.title === 'string' ? row.payload.title : undefined,
});

/** A Windows drive or UNC path: either separator splits it, and its names compare ignoring case. */
const isWindowsPath = (path: string): boolean => /^(?:[A-Za-z]:|\\\\)/u.test(path);

/** `cwd` under `from`, moved under `to`; `undefined` when it is not `from` or inside it (an external worktree). */
export const rerootedCwd = (cwd: string, from: string, to: string): string | undefined => {
  const windows = isWindowsPath(from);
  // A backslash is an ordinary file name character on POSIX.
  const segments = (path: string) => path.split(windows ? /[\\/]+/u : /\/+/u).filter(segment => segment !== '');
  const key = (segment: string) => (windows ? segment.toLowerCase() : segment);
  const base = segments(from);
  const parts = segments(cwd);
  if (isWindowsPath(cwd) !== windows || !base.every((segment, index) => key(segment) === key(parts[index] ?? ''))) {
    return undefined;
  }
  const rest = parts.slice(base.length);
  if (rest.length === 0) return to;
  const separator = isWindowsPath(to) && (to.includes('\\') || !to.includes('/')) ? '\\' : '/';
  return [to.replace(isWindowsPath(to) ? /[\\/]+$/u : /\/+$/u, ''), ...rest].join(separator);
};

/**
 * Whether sessions can be sent to `path`: a directory, or a path the host cannot check (`inaccessible`, or a refused
 * stat), which is never read as missing.
 */
const usableFolder = Effect.fnUntraced(function* (path: string) {
  const state = yield* (yield* PathState).stateOf(path);
  if (state !== 'present') return state === 'inaccessible';
  const info = yield* Effect.option((yield* FileSystem).stat(path));
  return Option.isNone(info) || info.value.type === 'Directory';
});

const requireUsableFolder = Effect.fnUntraced(function* (path: string) {
  if (!(yield* usableFolder(path))) return yield* new MoveDestinationMissing();
});

/** The save is committed: a failed reload of the Projects is not a failed save (the change notification reloads too). */
const reloadAfterSave = (registry: AtomRegistry.AtomRegistry) =>
  refreshProjects(registry).pipe(
    Effect.asVoid,
    Effect.catchCause(() => Effect.logWarning('Projects could not be reloaded after a saved move')),
  );

const targetRows = (launchTarget: AgentLaunchTarget, projectIds?: readonly string[]) =>
  hubStore.listTrackedSessions(projectIds === undefined ? { launchTarget } : { launchTarget, projectIds });

/**
 * Where each member of a directory Project would go when its folder is now `destination`: the root and its subfolders keep
 * their relative path, a folder outside it (an external worktree) stays where it is. Every launch target's members are read: the hub refuses a save that leaves one out.
 */
export const previewRelocation = Effect.fn('previewRelocation')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  destination: string,
) {
  const project = (yield* refreshProjects(registry)).find(candidate => candidate.id === projectId);
  if (project?.cwd == null) return yield* new StaleMove({});
  const fromCwd = project.cwd;
  // Exactly the picked folder, never its repo root: that is where the user says the Project now is.
  const cwd = normalizeProjectPath(destination);
  yield* requireUsableFolder(cwd);
  const members = (yield* Effect.forEach(ALL_AGENT_LAUNCH_TARGETS, launchTarget =>
    Effect.map(targetRows(launchTarget, [projectId]), rows => rows.map(row => movingSession(launchTarget, row))),
  )).flat();
  const sessions = yield* Effect.forEach(members, member => {
    const reopenCwd = rerootedCwd(member.from, fromCwd, cwd) ?? member.from;
    return Effect.map(usableFolder(reopenCwd), destinationUsable => ({ ...member, destinationUsable, reopenCwd }));
  });
  return { cwd, fromCwd, sessions, project } satisfies RelocationPreview;
});

/** Whether this Harness can move an open session: its Agent loads sessions and is verified to honor a changed folder. */
export const canReopenElsewhere = (snapshot: BackendHarnessSnapshot, launchTarget: AgentLaunchTarget): boolean =>
  snapshot.agentCapabilities.sessionLoad && honorsReopenCwd(launchTarget);

const reopenRelocatedSession = Effect.fnUntraced(function* (
  registry: AtomRegistry.AtomRegistry,
  target: SessionTarget,
  destination: string,
  allowInterruptions: boolean,
) {
  // Checked before closing: a session with nowhere to go keeps running.
  const usable = yield* usableFolder(destination);
  const snapshot = registry.get(backendHarnessSnapshotAtom(target.launchTarget));
  const session = snapshot.sessions[target.sessionId];
  if (session?.status !== 'active' || !needsReopen(session, { cwd: destination })) return true;
  if (!usable || !canReopenElsewhere(snapshot, target.launchTarget)) return false;
  // In-flight work may have started since the last preview the user saw.
  if (!allowInterruptions && sessionDirectoriesBusyReason(snapshot, session) !== undefined) return false;
  const result = yield* deactivateSession(registry, { ...target, keepSelection: true }).pipe(
    Effect.andThen(reopenSession(registry, { ...target, keepSelection: true }, { forceLoad: true })),
    Effect.exit,
  );
  return result._tag === 'Success' && result.value._tag === 'Activated';
});

/** Save the target paths even when a session's destination subfolder is missing. */
export const saveRelocation = Effect.fn('saveRelocation')(function* (
  registry: AtomRegistry.AtomRegistry,
  preview: RelocationPreview,
  allowInterruptions?: boolean,
) {
  yield* requireUsableFolder(preview.cwd);
  const sessions = preview.sessions.map(({ launchTarget, reopenCwd, revision, sessionId }) => ({
    launchTarget,
    reopenCwd,
    revision,
    sessionId,
  }));
  yield* hubStore.relocateProject({
    cwd: preview.cwd,
    fromCwd: preview.fromCwd,
    id: preview.project.id,
    sessions,
  });
  yield* reloadAfterSave(registry);

  let failed = 0;
  for (const [launchTarget, members] of Map.groupBy(sessions, session => session.launchTarget)) {
    const snapshot = registry.get(backendHarnessSnapshotAtom(launchTarget));
    // A session already in its destination (an external worktree) is left alone.
    const stale = members.filter(({ reopenCwd, sessionId }) =>
      needsReopen(snapshot.sessions[sessionId], { cwd: reopenCwd }),
    );
    if (stale.length > 0) {
      const synced = yield* syncExternalTrackedSessions(registry, launchTarget, { dropRow: dropTrackedRow(registry) });
      for (const target of stale) {
        if (!(
          synced && (yield* reopenRelocatedSession(registry, target, target.reopenCwd, allowInterruptions === true))
        )) {
          failed += 1;
        }
      }
    }
  }
  return { failed };
});

/** What moving `targets` to `destination` would do, and the Projects that qualify to take them. */
export const previewMove = Effect.fn('previewMove')(function* (
  registry: AtomRegistry.AtomRegistry,
  targets: readonly SessionTarget[],
  destination: string,
) {
  const cwd = normalizeProjectPath(destination);
  yield* requireUsableFolder(cwd);
  const root = normalizeProjectPath(yield* projectFolderOf(cwd));
  const atRoot = (yield* refreshProjects(registry)).filter(
    project => project.kind === 'directory' && project.cwd === root,
  );
  const candidates = atRoot.filter(project => project.archivedAt === null);
  const archived =
    candidates.length === 0 ? atRoot.find(project => project.additionalDirectories.length === 0) : undefined;
  const sessions = (yield* Effect.forEach(
    [...Map.groupBy(targets, target => target.launchTarget)],
    ([launchTarget, selected]) =>
      Effect.map(targetRows(launchTarget), rows => {
        const wanted = new Set(selected.map(target => target.sessionId));
        return rows.filter(row => wanted.has(row.sessionId)).map(row => movingSession(launchTarget, row));
      }),
  )).flat();
  // A selected row that is gone would make this a partial (or empty) move.
  const selected = new Set(targets.map(target => JSON.stringify([target.launchTarget, target.sessionId])));
  if (sessions.length === 0 || sessions.length !== selected.size) return yield* new StaleMove({});
  return { archived, candidates, cwd, root, sessions } satisfies MovePreview;
});

export const saveMove = Effect.fn('saveMove')(function* (
  registry: AtomRegistry.AtomRegistry,
  preview: MovePreview,
  destination: MoveDestination,
) {
  const chosen =
    destination._tag === 'project'
      ? preview.candidates.find(project => project.id === destination.projectId)
      : undefined;
  if (destination._tag === 'project' && chosen === undefined) return yield* new StaleMove({});
  yield* requireUsableFolder(preview.cwd);
  yield* hubStore.moveSessions({
    cwd: preview.cwd,
    destination:
      destination._tag === 'create'
        ? { _tag: 'create', cwd: preview.root, name: destination.name }
        : { _tag: 'project', projectCwd: preview.root, projectId: destination.projectId },
    sessions: preview.sessions.map(({ launchTarget, projectId, revision, sessionId }) => ({
      launchTarget,
      projectId,
      revision,
      sessionId,
    })),
  });
  yield* reloadAfterSave(registry);
});

/** Drops a session's Reopen cwd, keeping its Project. The original folder is not checked: it may not be back yet. */
export const restoreSessionCwd = Effect.fn('restoreSessionCwd')(function* (
  registry: AtomRegistry.AtomRegistry,
  { launchTarget, sessionId }: SessionTarget,
) {
  const row = (yield* targetRows(launchTarget)).find(candidate => candidate.sessionId === sessionId);
  if (row === undefined) return yield* new StaleMove({});
  yield* hubStore.restoreSessionCwd({ launchTarget, revision: row.revision, sessionId });
  yield* syncExternalTrackedSessions(registry, launchTarget, { dropRow: dropTrackedRow(registry) });
});
