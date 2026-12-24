/** Test setup: the in-memory Hub store installed for the current Scope, seeded with Projects, and mirrored into atoms. */
import type { StoreTrackedSession } from '@lib/orchestration/protocol';
import { Effect } from 'effect';
import type { Scope } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

import { installTestHubStore } from '../host/hubStore.testing.ts';
import type { TestHub } from '../host/hubStore.testing.ts';
import { hubStore } from '../host/hubStore.ts';
import type { Project } from '../host/projectResolution.ts';
import { refreshProjects } from './projects.atoms.ts';
import { windowProjectIdAtom } from './projectsState.atoms.ts';
import { refreshWorkstreams } from './workstreams.atoms.ts';

/** A Project to seed: a directory path (with optional name and Additional directories), or a Workspace file path. */
export type ProjectSeed =
  | string
  | {
      readonly additionalDirectories?: readonly string[];
      readonly cwd: string;
      readonly name?: string;
    };

const isWorkspaceFile = (path: string) => path.toLowerCase().endsWith('.code-workspace');

/** Installs the fake hub, creates `seeds` as Projects in it (in order) and loads them (and Workstreams) into `registry`. */
export const seedHub = Effect.fnUntraced(function* (
  registry: AtomRegistry.AtomRegistry,
  seeds: readonly ProjectSeed[] = [],
): Effect.fn.Return<{ readonly hub: TestHub; readonly projects: readonly Project[] }, never, Scope.Scope> {
  const hub = yield* installTestHubStore();
  const projects: Project[] = [];
  for (const seed of seeds) {
    const path = typeof seed === 'string' ? seed : seed.cwd;
    const name = typeof seed === 'string' ? undefined : seed.name;
    projects.push(
      yield* (
        isWorkspaceFile(path)
          ? hubStore.createProject({
              _tag: 'workspace',
              name: name ?? (path.split(/[/\\]/u).pop() ?? path).replace(/\.code-workspace$/iu, ''),
              workspaceFile: path,
            })
          : hubStore.createProject({
              _tag: 'directory',
              additionalDirectories: typeof seed === 'string' ? [] : (seed.additionalDirectories ?? []),
              cwd: path,
              name:
                name ??
                path
                  .replace(/[/\\]+$/u, '')
                  .split(/[/\\]/u)
                  .pop() ??
                path,
            })
      ).pipe(Effect.orDie),
    );
  }
  yield* refreshProjects(registry).pipe(Effect.orDie);
  yield* refreshWorkstreams(registry).pipe(Effect.orDie);
  return { hub, projects };
});

/** The window's Project in VS Code, created through the hub and set as the window Project. */
export const seedWindowProject = Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, cwd: string) {
  const project = yield* hubStore.ensureProject({ cwd }).pipe(Effect.orDie);
  yield* refreshProjects(registry).pipe(Effect.orDie);
  registry.set(windowProjectIdAtom, project.id);
  return project;
});

/** The hub's rows of one launch target, for assertions on what was written. */
export const hubRows = (launchTarget: string): Effect.Effect<readonly StoreTrackedSession[]> =>
  hubStore.listTrackedSessions({ launchTarget }).pipe(Effect.orDie);

/** A Tracked session row in the hub for `projectId` (what the persister writes), so a hydration or sync can read it. */
export const seedSession = (
  launchTarget: string,
  projectId: string,
  record: { readonly cwd: string; readonly sessionId: string } & Record<string, unknown>,
) =>
  hubStore
    .createTrackedSession({
      launchTarget,
      membership: { _tag: 'project', projectId },
      origin: 'created',
      record,
    })
    .pipe(Effect.orDie);
