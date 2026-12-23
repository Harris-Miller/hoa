/**
 * Relocate Project and Move sessions (desktop glossary): a preview read from the Hub store, then one transactional save of
 * it. Saving only records where each session is next reopened; nothing is asked of an agent here.
 */
import { PathState } from '@lib/context-services';
import { normalizeProjectPath } from '@lib/hoa-home/projectPaths';
import type { StoreTrackedSession } from '@lib/hub/protocol';
import { Effect, Schema } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { ALL_AGENT_LAUNCH_TARGETS } from '../host/agentLaunchTarget.ts';
import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { projectFolderOf } from '../host/gitRepoRoot.ts';
import { hubStore } from '../host/hubStore.ts';
import type { Project } from '../host/projectResolution.ts';
import type { SessionTarget } from '../host/projectSessions.ts';
import { honorsReopenCwd } from '../host/reopenCwd.ts';
import { refreshProjects } from './projects.atoms.ts';

/** The preview no longer has what it needs to be saved. */
export class MoveDestinationMissing extends Schema.TaggedError<MoveDestinationMissing>()('MoveDestinationMissing', {}) {
  override get message(): string {
    return 'Choose an existing folder for every missing one.';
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

/** Sessions sharing a folder, and where they would go (`undefined`: missing, the user picks a replacement). */
export type CwdGroup = {
  readonly from: string;
  readonly sessions: readonly MovingSession[];
  readonly to: string | undefined;
};

export type RelocationPreview = {
  readonly cwd: string;
  readonly fromCwd: string;
  readonly groups: readonly CwdGroup[];
  readonly project: Project;
};

export type MovePreview = {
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
  from: row.reopenCwd ?? row.cwd,
  honorsReopenCwd: honorsReopenCwd(launchTarget),
  launchTarget,
  projectId: row.projectId,
  revision: row.revision,
  sessionId: row.sessionId,
  title: typeof row.payload.title === 'string' ? row.payload.title : undefined,
});

/** `cwd` under `from`, moved under `to`; `undefined` when it is not `from` or inside it (an external worktree). */
export const rerootedCwd = (cwd: string, from: string, to: string): string | undefined =>
  cwd === from
    ? to
    : cwd.startsWith(from) && /^[/\\]/u.test(cwd.slice(from.length))
      ? to + cwd.slice(from.length)
      : undefined;

const exists = (path: string) =>
  Effect.flatMap(Effect.service(PathState), state => state.stateOf(path)).pipe(Effect.map(state => state !== 'absent'));

const targetRows = (launchTarget: AgentLaunchTarget, projectIds?: readonly string[]) =>
  hubStore.listTrackedSessions(projectIds === undefined ? { launchTarget } : { launchTarget, projectIds });

/**
 * Where each member of a directory Project would go when its folder is now `destination`: the root and its subfolders keep
 * their relative path, a folder outside it (an external worktree) stays where it is, and whatever does not exist there is
 * left for the user. Every launch target's members are read: the hub refuses a save that leaves one out.
 */
export const previewRelocation = Effect.fn('previewRelocation')(function* (
  registry: AtomRegistry.AtomRegistry,
  projectId: string,
  destination: string,
) {
  const project = (yield* refreshProjects(registry)).find(candidate => candidate.id === projectId);
  if (project?.cwd == null) return yield* new MoveDestinationMissing();
  const fromCwd = project.cwd;
  const cwd = normalizeProjectPath(yield* projectFolderOf(destination));
  const members = (yield* Effect.forEach(ALL_AGENT_LAUNCH_TARGETS, launchTarget =>
    Effect.map(targetRows(launchTarget, [projectId]), rows => rows.map(row => movingSession(launchTarget, row))),
  )).flat();
  const groups = yield* Effect.forEach(
    [...Map.groupBy(members, member => member.from)].toSorted(([left], [right]) => left.localeCompare(right)),
    ([from, sessions]) => {
      const to = rerootedCwd(from, fromCwd, cwd) ?? from;
      return Effect.map(exists(to), present => ({ from, sessions, to: present ? to : undefined }) satisfies CwdGroup);
    },
  );
  return { cwd, fromCwd, groups, project } satisfies RelocationPreview;
});

/** Saves a relocation; `replacements` (by current folder) answers each missing one. */
export const saveRelocation = Effect.fn('saveRelocation')(function* (
  registry: AtomRegistry.AtomRegistry,
  preview: RelocationPreview,
  replacements: Readonly<Record<string, string>>,
) {
  const sessions = yield* Effect.forEach(preview.groups, group =>
    Effect.gen(function* () {
      const to = replacements[group.from] ?? group.to;
      if (to === undefined || !(yield* exists(to))) return yield* new MoveDestinationMissing();
      return group.sessions.map(({ launchTarget, revision, sessionId }) => ({
        launchTarget,
        reopenCwd: to,
        revision,
        sessionId,
      }));
    }),
  );
  yield* hubStore.relocateProject({
    cwd: preview.cwd,
    fromCwd: preview.fromCwd,
    id: preview.project.id,
    sessions: sessions.flat(),
  });
  yield* refreshProjects(registry);
  return sessions.flat().length;
});

/** What moving `targets` to `destination` would do, and the Projects that qualify to take them. */
export const previewMove = Effect.fn('previewMove')(function* (
  registry: AtomRegistry.AtomRegistry,
  targets: readonly SessionTarget[],
  destination: string,
) {
  const cwd = normalizeProjectPath(destination);
  const root = normalizeProjectPath(yield* projectFolderOf(cwd));
  const candidates = (yield* refreshProjects(registry)).filter(
    project => project.kind === 'directory' && project.cwd === root && project.archivedAt === null,
  );
  const sessions = (yield* Effect.forEach(
    [...Map.groupBy(targets, target => target.launchTarget)],
    ([launchTarget, selected]) =>
      Effect.map(targetRows(launchTarget), rows => {
        const wanted = new Set(selected.map(target => target.sessionId));
        return rows.filter(row => wanted.has(row.sessionId)).map(row => movingSession(launchTarget, row));
      }),
  )).flat();
  return { candidates, cwd, root, sessions } satisfies MovePreview;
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
  if (destination._tag === 'project' && chosen === undefined) return yield* new MoveDestinationMissing();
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
  yield* refreshProjects(registry);
  return preview.sessions.length;
});

/** Puts a moved session's reopen back on its original Session cwd; it stays in the Project it was moved to. */
export const restoreSessionCwd = Effect.fn('restoreSessionCwd')(function* (target: SessionTarget) {
  const row = (yield* targetRows(target.launchTarget)).find(candidate => candidate.sessionId === target.sessionId);
  const project = (yield* hubStore.listProjects({})).find(candidate => candidate.id === row?.projectId);
  if (row === undefined || project?.cwd == null) return false;
  yield* hubStore.moveSessions({
    cwd: row.cwd,
    destination: { _tag: 'project', projectCwd: project.cwd, projectId: project.id },
    sessions: [
      {
        launchTarget: target.launchTarget,
        projectId: row.projectId,
        revision: row.revision,
        sessionId: row.sessionId,
      },
    ],
  });
  return true;
});
