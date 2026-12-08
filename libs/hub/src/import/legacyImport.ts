/**
 * The first-start import of the legacy JSON documents (`projects.json`, `workstreams.json` and each launch target's
 * `tracked-sessions.json` / `pinned-sessions.json` under `<HOA home>/providers/`). It runs inside the staged database's
 * transaction (see `database/firstStart.ts`): an unreadable or undecodable document aborts it with a closed code naming
 * the document, nothing is committed, and the original files are never written. Throwaway: #594 removes it.
 */
import { createHash } from 'node:crypto';

import {
  LaunchTargetSchema,
  PinnedSessionsDocumentJsonString,
  ProjectsDocumentJsonString,
  TrackedSessionsDocumentJsonString,
  WorkstreamsDocumentJsonString,
} from '@lib/hoa-home/legacy';
import { Clock, Effect, Option, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import type { PlatformError } from 'effect/PlatformError';
import { SqlClient } from 'effect/sql';

import type { LegacyImport } from '../database/firstStart.ts';
import { StartupFailure } from '../database/startupFailure.ts';
import type { LegacyDocument } from '../protocol.ts';
import { planLegacyImport } from './plan.ts';
import type { ImportPlan, LegacyDocuments, LegacyTargetDocuments } from './plan.ts';

const PROVIDERS_DIRNAME = 'providers';
const isLaunchTarget = Schema.is(LaunchTargetSchema);

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

type ReadDocument<A> = { readonly hash: Option.Option<string>; readonly value: A };

/** A missing document counts as empty; unreadable or undecodable ones abort the import, naming the document. */
const readDocument = <A>(
  document: LegacyDocument,
  file: string,
  codec: Schema.Codec<A, string>,
  empty: A,
): Effect.Effect<ReadDocument<A>, StartupFailure, FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const text = yield* fs.readFileString(file).pipe(
      Effect.map(Option.some),
      Effect.catch((error: PlatformError) =>
        error.reason._tag === 'NotFound'
          ? Effect.succeed(Option.none<string>())
          : Effect.fail(new StartupFailure({ code: `import-unreadable:${document}`, detail: error.message })),
      ),
    );
    if (Option.isNone(text)) {
      return { hash: Option.none(), value: empty };
    }
    const value = yield* Schema.decodeEffect(codec)(text.value).pipe(
      Effect.mapError(error => new StartupFailure({ code: `import-malformed:${document}`, detail: error.message })),
    );
    return { hash: Option.some(sha256(text.value)), value };
  });

/** The launch targets with a directory under `providers/`, by name; entries that are not launch-target names are skipped. */
const discoverLaunchTargets = Effect.fnUntraced(function* (home: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const entries = yield* fs
    .readDirectoryEntries(path.join(home, PROVIDERS_DIRNAME))
    .pipe(
      Effect.catch((error: PlatformError) =>
        error.reason._tag === 'NotFound'
          ? Effect.succeed([])
          : Effect.fail(new StartupFailure({ code: 'import-unreadable:tracked-sessions', detail: error.message })),
      ),
    );
  return entries
    .filter(entry => entry.type === 'Directory' && isLaunchTarget(entry.name))
    .map(entry => entry.name)
    .toSorted();
});

type Source = {
  readonly documents: LegacyDocuments;
  /** `projects`, `workstreams`, `tracked-sessions:<launch target>` … → sha256 of the file as read. */
  readonly hashes: Readonly<Record<string, string>>;
};

const readSource = Effect.fnUntraced(function* (home: string) {
  const path = yield* Path;
  const hashes: Record<string, string> = {};
  const note = (name: string, hash: Option.Option<string>) => {
    if (Option.isSome(hash)) {
      hashes[name] = hash.value;
    }
  };

  const projects = yield* readDocument('projects', path.join(home, 'projects.json'), ProjectsDocumentJsonString, {
    projects: [],
  });
  note('projects', projects.hash);
  const workstreams = yield* readDocument(
    'workstreams',
    path.join(home, 'workstreams.json'),
    WorkstreamsDocumentJsonString,
    { workstreams: [] },
  );
  note('workstreams', workstreams.hash);

  const targets: LegacyTargetDocuments[] = [];
  for (const launchTarget of yield* discoverLaunchTargets(home)) {
    const directory = path.join(home, PROVIDERS_DIRNAME, launchTarget);
    const tracked = yield* readDocument(
      'tracked-sessions',
      path.join(directory, 'tracked-sessions.json'),
      TrackedSessionsDocumentJsonString,
      { cwds: {} },
    );
    const pinned = yield* readDocument(
      'pinned-sessions',
      path.join(directory, 'pinned-sessions.json'),
      PinnedSessionsDocumentJsonString,
      { pinned: [] },
    );
    note(`tracked-sessions:${launchTarget}`, tracked.hash);
    note(`pinned-sessions:${launchTarget}`, pinned.hash);
    targets.push({ launchTarget, pinned: pinned.value, tracked: tracked.value });
  }
  return { documents: { projects: projects.value, targets, workstreams: workstreams.value }, hashes } satisfies Source;
});

/** Inserts the plan; the caller's transaction makes it all or nothing. */
const writePlan = (plan: ImportPlan, now: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const project of plan.projects) {
      yield* sql`
        INSERT INTO projects (id, name, kind, cwd, workspace_file, dirs_key, ordinal, created_at)
        VALUES (${project.id}, ${project.name}, ${project.kind}, ${project.cwd}, ${project.workspaceFile},
          ${project.dirsKey}, ${project.ordinal}, ${now})
      `;
      for (const [index, directory] of project.additionalDirectories.entries()) {
        yield* sql`INSERT INTO project_directories (project_id, ordinal, path) VALUES (${project.id}, ${index}, ${directory})`;
      }
    }
    for (const workstream of plan.workstreams) {
      yield* sql`
        INSERT INTO workstreams (id, name, archived, ordinal, created_at)
        VALUES (${workstream.id}, ${workstream.name}, ${workstream.archived ? 1 : 0}, ${workstream.ordinal}, ${now})
      `;
    }
    for (const session of plan.sessions) {
      yield* sql`
        INSERT INTO sessions (
          launch_target, session_id, cwd, revision, project_id, workstream_id, ordinal, pin_ordinal, workstream_ordinal,
          project_membership, pinned_at, origin, last_activity_at, payload
        ) VALUES (
          ${session.launchTarget}, ${session.sessionId}, ${session.cwd}, ${crypto.randomUUID()}, ${session.projectId},
          ${session.workstreamId}, ${session.ordinal}, ${session.pinOrdinal}, ${session.workstreamOrdinal},
          ${session.projectMembership}, ${session.pinOrdinal === null ? null : now}, ${session.origin}, ${session.lastActivityAt},
          ${JSON.stringify(session.payload)}
        )
      `;
    }
    for (const link of plan.links) {
      yield* sql`
        INSERT INTO session_links (
          from_launch_target, from_session_id, to_launch_target, to_session_id, kind, handoff_mode, tool_call_id
        ) VALUES (
          ${link.from.launchTarget}, ${link.from.sessionId}, ${link.to.launchTarget}, ${link.to.sessionId}, 'handoff',
          ${link.handoffMode}, ${link.toolCallId}
        )
      `;
    }
  });

/** The import for a HOA home, ready to run in the first-start transaction. */
export const legacyImport = (home: string): LegacyImport =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const source = yield* readSource(home);
    const now = yield* Clock.currentTimeMillis;
    const plan = planLegacyImport(source.documents, () => crypto.randomUUID());
    yield* writePlan(plan, now);
    yield* sql`INSERT INTO meta (key, value) VALUES ('import', ${JSON.stringify({ at: now, documents: source.hashes })})`;
  }).pipe(
    Effect.catchTag('SqlError', error =>
      Effect.fail(new StartupFailure({ code: 'migration-failed', detail: `import: ${error.message}` })),
    ),
  );
