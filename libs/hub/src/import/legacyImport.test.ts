/**
 * The first-start import, end to end through the first-start gate: legacy JSON documents on disk in, the Hub store's view
 * of them out (through its public interface), with the original files untouched. The fixtures are the shapes the old
 * `@lib/hoa-home` stores wrote.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { assert, describe, it } from '@effect/vitest';
import { Effect, Exit, Layer } from 'effect';
import { FileSystem } from 'effect/FileSystem';

import { startDatabase } from '../database/startup.ts';
import type { Database } from '../database/startup.ts';
import type { StartupCode, StoreApi } from '../protocol.ts';
import { makeHubStore } from '../store/hubStore.ts';
import { legacyImport } from './legacyImport.ts';

const services = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const makeHome = Effect.gen(function* () {
  const fs = yield* FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: 'hoa-import-' });
});

const put = (home: string, file: string, content: unknown) => {
  const path = join(home, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return path;
};

const importFrom = (home: string) =>
  startDatabase({ databaseFile: 'hoa.sqlite', home, legacyImport: legacyImport(home) });

const storeOf = (database: Database): StoreApi => makeHubStore(database.sql, () => Effect.void);

const failureCode = (exit: Exit.Exit<unknown, { readonly code: StartupCode }>): StartupCode | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }
  const failure = exit.cause.reasons.find(reason => reason._tag === 'Fail');
  return failure?._tag === 'Fail' ? failure.error.code : undefined;
};

const CLAUDE = 'claude-agent-acp';
const CODEX = 'codex-acp';

const record = (sessionId: string, cwd: string, extra: Record<string, unknown> = {}) => ({
  cwd,
  sessionId,
  title: `Session ${sessionId}`,
  updatedAt: '2026-10-30T12:00:00.000Z',
  ...extra,
});

const sessionIds = (rows: readonly { readonly sessionId: string }[]) => rows.map(row => row.sessionId);

describe('legacy JSON import', () => {
  it.effect(
    'imports Projects with names and Additional directories in their original order, Workspace projects included',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', {
          additionalDirectories: { '/work/app': ['/work/lib/', '/work/lib', 'relative', '/work/app'], '/gone': ['/x'] },
          projects: ['/work/app', '/work/mono.code-workspace', '/work/other/', '/work/app'],
        });
        const store = storeOf(yield* importFrom(home));

        const projects = yield* store.listProjects({});
        assert.deepStrictEqual(
          projects.map(({ additionalDirectories, cwd, kind, name, ordinal, workspaceFile }) => ({
            additionalDirectories,
            cwd,
            kind,
            name,
            ordinal,
            workspaceFile,
          })),
          [
            {
              additionalDirectories: ['/work/lib'],
              cwd: '/work/app',
              kind: 'directory',
              name: 'app',
              ordinal: 1,
              workspaceFile: null,
            },
            {
              additionalDirectories: [],
              cwd: null,
              kind: 'workspace',
              name: 'mono',
              ordinal: 2,
              workspaceFile: '/work/mono.code-workspace',
            },
            {
              additionalDirectories: [],
              cwd: '/work/other',
              kind: 'directory',
              name: 'other',
              ordinal: 3,
              workspaceFile: null,
            },
          ],
        );
        assert.isTrue(projects.every(project => project.pinnedAt === null && project.archivedAt === null));
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'gives each session the Project it appears under today: Workspace file first, then the cwd, else it stays unmatched',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', { projects: ['/work/app', '/work/mono.code-workspace'] });
        put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
          cwds: {
            '/work/app': [
              record('in-app', '/work/app'),
              record('in-mono', '/work/app', { workspaceFile: '/work/mono.code-workspace' }),
              record('stale-workspace', '/work/app', { workspaceFile: '/gone.code-workspace' }),
            ],
            '/elsewhere': [record('unmatched', '/elsewhere')],
          },
        });
        const store = storeOf(yield* importFrom(home));
        const [app, mono] = yield* store.listProjects({});
        const rows = yield* store.listTrackedSessions({ launchTarget: CLAUDE });

        const byId = Object.fromEntries(rows.map(row => [row.sessionId, row]));
        assert.strictEqual(byId['in-app']?.projectId, app?.id);
        assert.strictEqual(byId['in-mono']?.projectId, mono?.id);
        assert.strictEqual(byId['stale-workspace']?.projectId, app?.id);
        assert.isNull(byId.unmatched?.projectId);
        assert.strictEqual(byId.unmatched?.projectMembership, 'unmatched_legacy');
        assert.strictEqual(byId['in-app']?.projectMembership, 'project');
        assert.isTrue(rows.every(row => row.origin === 'unknown'));
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'keeps every record unchanged in its payload, across launch targets, in source order with positions per cwd',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', { projects: ['/work/app'] });
        const first = record('a', '/work/app', {
          _meta: { jetbrains: { air: { archived: true, lastPromptAt: '2026-10-31T08:00:00.000Z' } } },
          additionalDirectories: ['/work/lib'],
          configValues: { model: 'm', fast: true },
          directoriesEdited: true,
          extraField: { kept: 1 },
        });
        put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
          cwds: { '/work/app': [first, record('b', '/work/app')], '/work/other': [record('c', '/work/other')] },
        });
        put(home, `providers/${CODEX}/tracked-sessions.json`, { cwds: { '/work/app': [record('x', '/work/app')] } });
        const store = storeOf(yield* importFrom(home));

        const claude = yield* store.listTrackedSessions({ launchTarget: CLAUDE });
        assert.deepStrictEqual(sessionIds(claude), ['a', 'b', 'c']);
        assert.deepStrictEqual(claude[0]?.payload, first);
        assert.deepStrictEqual(
          claude.map(row => row.ordinal),
          [0, 1, 0],
        );
        assert.deepStrictEqual(sessionIds(yield* store.listTrackedSessions({ launchTarget: CODEX })), ['x']);
        assert.strictEqual(claude[0]?.lastActivityAt, Date.parse('2026-10-31T08:00:00.000Z'));
        assert.isNull(claude[1]?.lastActivityAt);
        assert.isNull(claude[0]?.lastViewedAt);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'resolves duplicate records to the latest valid updatedAt, the later one winning a tie, and keeps the winner unchanged',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', { projects: ['/work/app'] });
        put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
          cwds: {
            '/work/app': [
              record('older', '/work/app', { title: 'old', updatedAt: '2026-01-01T00:00:00.000Z' }),
              record('newer-first', '/work/app', { title: 'newest', updatedAt: '2026-06-01T00:00:00.000Z' }),
              record('tie', '/work/app', { title: 'first', updatedAt: '2026-03-01T00:00:00.000Z' }),
              record('nodate', '/work/app', { title: 'first', updatedAt: undefined }),
              record('badly-dated', '/work/app', { title: 'dated', updatedAt: '2026-02-01T00:00:00.000Z' }),
            ],
            '/work/other': [
              record('older', '/work/other', { title: 'new', updatedAt: '2026-09-01T00:00:00.000Z' }),
              record('newer-first', '/work/other', { title: 'stale', updatedAt: '2026-02-01T00:00:00.000Z' }),
              record('tie', '/work/other', { title: 'second', updatedAt: '2026-03-01T00:00:00.000Z' }),
              record('nodate', '/work/other', { title: 'second', updatedAt: undefined }),
              record('badly-dated', '/work/other', { title: 'garbage', updatedAt: 'not a date' }),
            ],
          },
        });
        const store = storeOf(yield* importFrom(home));

        const rows = yield* store.listTrackedSessions({ launchTarget: CLAUDE });
        const titles = Object.fromEntries(rows.map(row => [row.sessionId, row.payload.title]));
        assert.deepStrictEqual(titles, {
          'badly-dated': 'dated',
          'newer-first': 'newest',
          nodate: 'second',
          older: 'new',
          tie: 'second',
        });
        assert.strictEqual(rows.length, 5);
        assert.strictEqual(rows.find(row => row.sessionId === 'older')?.cwd, '/work/other');
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('keeps pin order, drops pins without a Tracked session, and pins each session once', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      put(home, 'projects.json', { projects: ['/work/app'] });
      put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
        cwds: { '/work/app': [record('a', '/work/app'), record('b', '/work/app'), record('c', '/work/app')] },
      });
      put(home, `providers/${CLAUDE}/pinned-sessions.json`, {
        pinned: [
          { cwd: '/work/app', sessionId: 'c' },
          { cwd: '/work/app', sessionId: 'gone' },
          { cwd: '/work/app', sessionId: 'a' },
          { cwd: '/work/app', sessionId: 'c' },
        ],
      });
      // Pins of a launch target without tracked sessions are dropped too.
      put(home, `providers/${CODEX}/pinned-sessions.json`, { pinned: [{ cwd: '/work/app', sessionId: 'a' }] });
      const store = storeOf(yield* importFrom(home));

      const rows = yield* store.listTrackedSessions({ launchTarget: CLAUDE });
      const pinned = rows
        .filter(row => row.pinnedAt !== null)
        .toSorted((a, b) => (a.pinOrdinal ?? 0) - (b.pinOrdinal ?? 0));
      assert.deepStrictEqual(sessionIds(pinned), ['c', 'a']);
      assert.deepStrictEqual(sessionIds(yield* store.listTrackedSessions({ launchTarget: CODEX })), []);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'keeps Workstreams and member order, drops unmatched members, and gives a session listed twice to the first Workstream',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', { projects: ['/work/app'] });
        put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
          cwds: { '/work/app': [record('a', '/work/app'), record('b', '/work/app')] },
        });
        put(home, `providers/${CODEX}/tracked-sessions.json`, { cwds: { '/work/app': [record('x', '/work/app')] } });
        put(home, 'workstreams.json', {
          workstreams: [
            {
              archived: false,
              id: 'w1',
              name: 'First',
              sessions: [
                { launchTarget: CODEX, sessionId: 'x' },
                { launchTarget: CLAUDE, sessionId: 'missing' },
                { launchTarget: CLAUDE, sessionId: 'a' },
              ],
            },
            {
              archived: true,
              id: 'w2',
              name: 'Second',
              sessions: [
                { launchTarget: CLAUDE, sessionId: 'a' },
                { launchTarget: CLAUDE, sessionId: 'b' },
              ],
            },
            { archived: false, id: 'w1', name: 'Duplicate id', sessions: [] },
          ],
        });
        const store = storeOf(yield* importFrom(home));

        const workstreams = yield* store.listWorkstreams({});
        assert.deepStrictEqual(
          workstreams.map(({ archived, id, name, sessions }) => ({ archived, id, name, sessions })),
          [
            {
              archived: false,
              id: 'w1',
              name: 'First',
              sessions: [
                { launchTarget: CODEX, sessionId: 'x' },
                { launchTarget: CLAUDE, sessionId: 'a' },
              ],
            },
            { archived: true, id: 'w2', name: 'Second', sessions: [{ launchTarget: CLAUDE, sessionId: 'b' }] },
          ],
        );
        const rows = yield* store.listTrackedSessions({ launchTarget: CLAUDE });
        assert.strictEqual(rows.find(row => row.sessionId === 'a')?.projectMembership, 'project');
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('backfills Handoff links from both ends, deduplicated, keeping the mode and the tool call id', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      put(home, 'projects.json', { projects: ['/work/app'] });
      put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
        cwds: {
          '/work/app': [
            record('source', '/work/app', {
              handoffTo: [
                { launchTarget: CODEX, mode: 'continue', sessionId: 'target', toolCallId: 'call-1' },
                { launchTarget: CODEX, mode: 'second_opinion', sessionId: 'other-target' },
              ],
            }),
          ],
        },
      });
      put(home, `providers/${CODEX}/tracked-sessions.json`, {
        cwds: {
          '/work/app': [
            record('target', '/work/app', {
              handoffFrom: { launchTarget: CLAUDE, mode: 'continue', sessionId: 'source' },
            }),
            record('orphan-target', '/work/app', {
              handoffFrom: { launchTarget: CLAUDE, mode: 'fresh_start', sessionId: 'long-gone' },
            }),
          ],
        },
      });
      const store = storeOf(yield* importFrom(home));

      const sourceLinks = yield* store.listSessionLinks({ launchTarget: CLAUDE, sessionId: 'source' });
      assert.deepStrictEqual(
        sourceLinks.map(link => [link.to.sessionId, link.handoffMode, link.toolCallId, link.kind]),
        [
          ['target', 'continue', 'call-1', 'handoff'],
          ['other-target', 'second_opinion', null, 'handoff'],
        ],
      );
      assert.lengthOf(yield* store.listSessionLinks({ launchTarget: CODEX, sessionId: 'target' }), 1);
      const orphan = yield* store.listSessionLinks({ launchTarget: CODEX, sessionId: 'orphan-target' });
      assert.deepStrictEqual(
        orphan.map(link => link.from.sessionId),
        ['long-gone'],
      );
      // A record that names its source imports as a Handoff; the rest have no recorded origin.
      const origins = Object.fromEntries(
        [
          ...(yield* store.listTrackedSessions({ launchTarget: CLAUDE })),
          ...(yield* store.listTrackedSessions({ launchTarget: CODEX })),
        ].map(row => [row.sessionId, row.origin]),
      );
      assert.deepStrictEqual(origins, { 'orphan-target': 'handoff', source: 'unknown', target: 'handoff' });
      // The lineage stays in the payload as well.
      const [target] = yield* store.listTrackedSessions({ launchTarget: CODEX });
      assert.deepStrictEqual(target?.payload.handoffFrom, {
        launchTarget: CLAUDE,
        mode: 'continue',
        sessionId: 'source',
      });
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'leaves the original files untouched, records the import with a hash of each source, and never imports again',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        const projects = put(home, 'projects.json', { projects: ['/work/app'] });
        const tracked = put(home, `providers/${CLAUDE}/tracked-sessions.json`, {
          cwds: { '/work/app': [record('a', '/work/app')] },
        });
        const before = { projects: readFileSync(projects, 'utf8'), tracked: readFileSync(tracked, 'utf8') };

        const database = yield* importFrom(home);
        const [meta] = yield* database.sql<{
          readonly value: string;
        }>`SELECT value FROM meta WHERE key = 'import'`.pipe(Effect.orDie);
        const marker = JSON.parse(meta?.value ?? '{}') as { documents: Record<string, string> };

        assert.deepStrictEqual(marker.documents, {
          projects: createHash('sha256').update(before.projects).digest('hex'),
          [`tracked-sessions:${CLAUDE}`]: createHash('sha256').update(before.tracked).digest('hex'),
        });
        assert.strictEqual(readFileSync(projects, 'utf8'), before.projects);
        assert.strictEqual(readFileSync(tracked, 'utf8'), before.tracked);
        assert.deepStrictEqual(
          readdirSync(home)
            .filter(name => name.endsWith('.json') || name === 'providers')
            .toSorted(),
          ['projects.json', 'providers'],
        );
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    'treats missing documents as empty and ignores directories under providers/ that are not launch targets',
    () =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        mkdirSync(join(home, 'providers', 'Not A Target'), { recursive: true });
        put(home, 'providers/Not A Target/tracked-sessions.json', 'this would be malformed');
        writeFileSync(join(home, 'providers', 'stray-file'), 'x');
        const store = storeOf(yield* importFrom(home));

        assert.deepStrictEqual(yield* store.listProjects({}), []);
        assert.deepStrictEqual(yield* store.listWorkstreams({}), []);
        assert.deepStrictEqual(yield* store.listTrackedSessions({ launchTarget: CLAUDE }), []);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect.each([
    { bad: '{ not json', document: 'projects', file: 'projects.json' },
    { bad: { workstreams: 'nope' }, document: 'workstreams', file: 'workstreams.json' },
    {
      bad: { cwds: { '/a': [{ sessionId: 's' }] } },
      document: 'tracked-sessions',
      file: `providers/${CLAUDE}/tracked-sessions.json`,
    },
    { bad: { pinned: [{ cwd: 1 }] }, document: 'pinned-sessions', file: `providers/${CLAUDE}/pinned-sessions.json` },
  ])(
    'a malformed $document document aborts with import-malformed: nothing is published, the file stays, a fixed retry imports',
    ({ bad, document, file }) =>
      Effect.gen(function* () {
        const home = yield* makeHome;
        put(home, 'projects.json', { projects: ['/work/app'] });
        const broken = put(home, file, bad);
        const original = readFileSync(broken, 'utf8');

        const exit = yield* Effect.exit(importFrom(home));
        assert.strictEqual(failureCode(exit), `import-malformed:${document}`);
        assert.isFalse(existsSync(join(home, 'hoa.sqlite')));
        assert.isFalse(existsSync(join(home, 'sql-backups')));
        assert.deepStrictEqual(
          readdirSync(home).filter(name => name.includes('.starting-')),
          [],
        );
        assert.strictEqual(readFileSync(broken, 'utf8'), original);

        writeFileSync(
          broken,
          file === 'projects.json'
            ? JSON.stringify({ projects: ['/work/app'] })
            : '{"cwds":{},"pinned":[],"workstreams":[]}',
        );
        const database = yield* importFrom(home);
        assert.lengthOf(yield* storeOf(database).listProjects({}), 1);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect('an unreadable document (here: a directory where the file should be) aborts with import-unreadable', () =>
    Effect.gen(function* () {
      const home = yield* makeHome;
      mkdirSync(join(home, 'workstreams.json'));
      const exit = yield* Effect.exit(importFrom(home));

      assert.strictEqual(failureCode(exit), 'import-unreadable:workstreams');
      assert.isFalse(existsSync(join(home, 'hoa.sqlite')));
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});
