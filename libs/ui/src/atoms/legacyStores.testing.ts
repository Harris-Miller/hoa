/**
 * Test helpers with the shape the old hoa-home file stores had (`addProject`, `upsertTrackedSessions`, `readTrackedSessions`,
 * `pinSession`…), implemented on the in-memory Hub store. They let the many tests that seed or inspect "what is persisted"
 * keep reading naturally; each needs the fake hub installed (`seedHub` / `installTestHubStore`) first.
 */
import type { StoreTrackedSession, TrackedSessionPayload } from '@lib/orchestration/protocol';
import { Effect, Option } from 'effect';

import { hubStore } from '../host/hubStore.ts';
import { inferProject } from '../host/projectResolution.ts';
import type { Project } from '../host/projectResolution.ts';

type Target = string;
type Record_ = TrackedSessionPayload;

const baseName = (path: string): string =>
  path
    .replace(/[/\\]+$/u, '')
    .split(/[/\\]/u)
    .pop() ?? path;

/** Creates (or returns) the Project for a path: a directory path gets the idempotent get-or-create, a Workspace file its own Project. */
export const addProject = (path: string): Effect.Effect<Project> =>
  (path.toLowerCase().endsWith('.code-workspace')
    ? hubStore.listProjects({}).pipe(
        Effect.flatMap(projects =>
          Option.match(Option.fromNullishOr(projects.find(project => project.workspaceFile === path)), {
            onNone: () =>
              hubStore.createProject({
                _tag: 'workspace',
                name: baseName(path).replace(/\.code-workspace$/iu, ''),
                workspaceFile: path,
              }),
            onSome: Effect.succeed,
          }),
        ),
      )
    : hubStore.ensureProject({ cwd: path })
  ).pipe(Effect.orDie);

/** Writes records as Tracked session rows: each joins the Project its cwd and Workspace file name (none: projectless), existing rows are updated. */
export const upsertTrackedSessions = (target: Target, records: readonly Record_[]): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (const record of records) {
      const projects = yield* hubStore.listProjects({});
      const project = inferProject(projects, record);
      const existing = (yield* hubStore.listTrackedSessions({ launchTarget: target })).find(
        row => row.sessionId === record.sessionId,
      );
      if (existing === undefined) {
        yield* hubStore.createTrackedSession({
          launchTarget: target,
          membership: project === undefined ? { _tag: 'projectless' } : { _tag: 'project', projectId: project.id },
          origin: 'created',
          record,
        });
      } else {
        yield* hubStore.updateTrackedSession({
          launchTarget: target,
          payload: record,
          revision: existing.revision,
          sessionId: record.sessionId,
        });
      }
    }
  }).pipe(Effect.orDie);

/** The hub's rows of a launch target as the old document: records grouped by cwd, in order. */
export const readTrackedSessions = (
  target: Target,
): Effect.Effect<{ readonly cwds: Record<string, readonly Record_[]> }> =>
  hubStore.listTrackedSessions({ launchTarget: target }).pipe(
    Effect.map(rows => {
      const cwds: Record<string, Record_[]> = {};
      for (const row of rows) {
        (cwds[row.cwd] ??= []).push(row.payload);
      }
      return { cwds };
    }),
    Effect.orDie,
  );

export const trackedSessionRows = (document: {
  readonly cwds: Record<string, readonly Record_[]>;
}): readonly Record_[] => Object.values(document.cwds).flat();

export const removeTrackedSession = (target: Target, _cwd: string, sessionId: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const row = (yield* hubStore.listTrackedSessions({ launchTarget: target })).find(r => r.sessionId === sessionId);
    if (row !== undefined) {
      yield* hubStore.deleteTrackedSession({ launchTarget: target, revision: row.revision, sessionId });
    }
  }).pipe(Effect.orDie);

export const pinSession = (
  target: Target,
  pin: { readonly cwd: string; readonly sessionId: string },
): Effect.Effect<void> =>
  hubStore.pinSession({ launchTarget: target, sessionId: pin.sessionId }).pipe(Effect.asVoid, Effect.orDie);

/** The pinned sessions of a launch target, in pin order. */
export const readPinned = (
  target: Target,
): Effect.Effect<readonly { readonly cwd: string; readonly sessionId: string }[]> =>
  hubStore.listTrackedSessions({ launchTarget: target }).pipe(
    Effect.map((rows: readonly StoreTrackedSession[]) =>
      rows
        .filter(row => row.pinnedAt !== null)
        .toSorted((a, b) => (a.pinOrdinal ?? 0) - (b.pinOrdinal ?? 0))
        .map(row => ({ cwd: row.cwd, sessionId: row.sessionId })),
    ),
    Effect.orDie,
  );
