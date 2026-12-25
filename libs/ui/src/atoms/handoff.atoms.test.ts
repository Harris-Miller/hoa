import { resolve } from 'node:path';

/**
 * Handoff through its AtomFn, against a real registry, the Harness event fold, fake ACP agents on both launch targets
 * and a fake hub connection. The source agent "calls" `submit_handoff` by handing a tool call to the same handler the
 * hub connection feeds.
 */
import { assert, describe, it } from '@effect/vitest';
import { Notifier } from '@lib/context-services';
import type { OS } from '@lib/context-services';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { HistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import { toLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { DEFAULT_SEED_TEXT, HANDOFF_FIXED_SUFFIX } from '@lib/orchestration/harness/handoffDocument';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { configValue } from '@lib/orchestration/harness/sessionConfiguration';
import { createSession } from '@lib/orchestration/harness/sessionRpc';
import { StoreNotReady } from '@lib/orchestration/protocol';
import { Effect, Exit, Fiber, Layer, Redacted } from 'effect';
import type { FileSystem } from 'effect/FileSystem';
import type { Path } from 'effect/Path';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../host/hubControl.ts';
import { handleHubToolCall } from '../host/hubSessions.ts';
import type { HubWireResult } from '../host/hubSessions.ts';
import { hubStore, installHubStore } from '../host/hubStore.ts';
import { backendHarnessSnapshotAtom, selectedAtom, selectedHandoffSourceAtom } from './backendState.atoms.ts';
import {
  advertise,
  bearerOf,
  CLAUDE,
  CODEX,
  freshRegistry,
  gated,
  installFakeAgent,
  installFakeHub,
  setPhase,
} from './fakeAgent.testing.ts';
import type { McpReceived, SessionRequest } from './fakeAgent.testing.ts';
import { createHandoffAtoms, deliverHandoff, handoffSourcePrompt, SOURCE_TURN_TIMEOUT } from './handoff.atoms.ts';
import {
  clearHandoffPending,
  clearHandoffSource,
  handoffInProgressAtom,
  handoffSourceKey,
  handoffSourcesAtom,
} from './handoffState.atoms.ts';
import type { HandoffPending, HandoffSourceState } from './handoffState.atoms.ts';
import { makeHarnessEventFold } from './harnessEventFold.ts';
import { hubRows, seedHub, seedSession } from './hubProjects.testing.ts';
import { readTrackedSessions, trackedSessionRows } from './legacyStores.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { refreshProjects } from './projects.atoms.ts';
import { projectsAtom, windowProjectIdAtom } from './projectsState.atoms.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import {
  afterTrackedWrites,
  hydrateTrackedSessions,
  settleTrackedSessionWrites,
  startTrackedSessions,
} from './trackedSessions/index.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';
import { createWorkstreamIn } from './workstreamActions.ts';
import {
  adoptIntoWorkstream,
  orphanFromWorkstream,
  workstreamsAtom,
  workstreamsLoadedAtom,
} from './workstreams.atoms.ts';

const planFields = { currentState: 'half done', goal: 'the plan', nextSteps: 'finish it' };
const planDocument = '## Goal\n\nthe plan\n\n## Current state\n\nhalf done\n\n## Next steps\n\nfinish it';

const submitHandoff = (
  received: McpReceived[],
  fields: Record<string, unknown> | string,
  registry: AtomRegistry.AtomRegistry = AtomRegistry.make(),
): Effect.Effect<HubWireResult> =>
  handleHubToolCall(
    {
      args: typeof fields === 'string' ? { ...planFields, goal: fields } : fields,
      token: bearerOf(received[0].servers),
      tool: 'submit_handoff',
    },
    { registry },
  ).pipe(Effect.provide(mockHostLayer));

const setHandoffEnabled = (registry: AtomRegistry.AtomRegistry, enabled: boolean) => {
  registry.update(userSettingsDocumentAtom, current =>
    AsyncResult.success({ ...AsyncResult.getOrElse(current, () => ({})), appOrchestratedAgentsEnabled: enabled }),
  );
};

/** A Codex source session `bound-1`, created through the real RPC so it holds a hub credential. */
const sourceSession = Effect.fnUntraced(function* (
  received: McpReceived[],
  opts: Parameters<typeof installFakeAgent>[1],
  historyExtras: Partial<HistoryEntry> = {},
) {
  const registry = yield* freshRegistry;
  const { hub, projects } = yield* seedHub(registry, [resolve('/w'), resolve('/other')]);
  const [home] = projects;
  setHandoffEnabled(registry, true);
  advertise(registry, CODEX, {});
  advertise(registry, CLAUDE, {});
  const sourceCalls: string[] = [];
  yield* installFakeAgent(sourceCalls, { ...opts, mcp: { received } });
  yield* createSession(CODEX, resolve('/w'));
  // The source is already tracked: the hub knows it (so it can be adopted into a Workstream) and so does memory.
  yield* seedSession(CODEX, home.id, { cwd: resolve('/w'), sessionId: 'bound-1', title: 'Source' });
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [
      { cwd: resolve('/w'), projectId: home.id, sessionId: 'bound-1', title: 'Source', ...historyExtras },
    ],
    sessions: { 'bound-1': initialSessionSnapshot('bound-1', 'active') },
  }));
  return { hub, projects, registry, sourceCalls };
});

const handoffArg = {
  background: false,
  configValues: { model: 'o1' },
  location: { _tag: 'SourceProject' },
  sourceLaunchTarget: CODEX,
  sourceSessionId: 'bound-1',
  targetLaunchTarget: CLAUDE,
} as const;

describe('handoffSessionAtomFn', () => {
  it.effect('waits for Hub completion before offering to archive the source after dispatch or retry', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const { registry } = yield* sourceSession([], {});
      const { handoffSessionAtomFn, retryHandoffAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.set(hubSessionModeAtom, true);
      const commands: string[] = [];
      registry.set(hubControlAtom, {
        command: ({ op }) =>
          Effect.sync(() => {
            commands.push(op);
            return { commandId: op, status: 'accepted', type: 'commandResult' };
          }),
        instance: Symbol('Hub'),
        patchSettings: () => Effect.succeed(undefined),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
      });
      const source = { launchTarget: CODEX, sessionId: handoffArg.sourceSessionId };
      const key = handoffSourceKey(source.launchTarget, source.sessionId);
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      assert.isUndefined(registry.get(handoffSourcesAtom)[key]);
      yield* runAtomFn(registry, retryHandoffAtomFn, source);
      assert.isUndefined(registry.get(handoffSourcesAtom)[key]);
      assert.deepStrictEqual(commands, ['startHandoff', 'retryHandoff']);
    }).pipe(Effect.scoped),
  );

  it.effect('seeds the target with exactly the rendered document, whatever the agent says afterwards', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      let sourceFold: ReturnType<typeof makeHarnessEventFold> | undefined;
      const { registry, sourceCalls } = yield* sourceSession(received, {
        duringPrompt: Effect.gen(function* () {
          yield* submitHandoff(received, 'the plan');
          // A chattier agent: more text after the tool call must not matter.
          sourceFold?.onSessionUpdate('bound-1', {
            content: { text: 'Done.', type: 'text' },
            sessionUpdate: 'agent_message_chunk',
          });
        }),
      });
      sourceFold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry,
        runFork: () => undefined,
      });
      const targetFold = makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CLAUDE,
        registry,
        runFork: () => undefined,
      });
      const targetCalls: string[] = [];
      const seeds: string[] = [];
      yield* installFakeAgent(
        targetCalls,
        {
          duringSetConfig: Effect.sync(() => {
            // A session/update landing during the target Config diffs survives the Handoff.
            targetFold.onSessionUpdate('claude-1', {
              availableCommands: [{ description: 'Review the diff', isSkill: false, name: 'review' }],
              sessionUpdate: 'available_commands_update',
            });
          }),
          promptTexts: seeds,
        },
        CLAUDE,
      );
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);
      // The user is viewing the source, so the target is selected as its first prompt is sent.
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'bound-1' });

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(sourceCalls, ['new', 'prompt:bound-1']);
      assert.deepStrictEqual(targetCalls, ['new:claude', 'set:model:o1', 'prompt:claude-1']);
      assert.strictEqual(seeds.length, 1);
      assert.include(seeds[0], `<handoff>\n${planDocument}\n</handoff>`);
      assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'claude-1' });
      const target = registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions['claude-1'];
      assert.strictEqual(configValue(target.configuration, 'model'), 'o1');
      assert.deepStrictEqual(target.availableCommands, [
        { description: 'Review the diff', isSkill: false, name: 'review' },
      ]);
    }),
  );

  it.effect.each([
    { capable: true, sent: [resolve('/lib/a'), resolve('/lib/b')] },
    { capable: false, sent: undefined },
  ])('the target inherits the source Additional directories (target capable: $capable)', ({ capable, sent }) =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(
        received,
        { duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')) },
        {
          additionalDirectories: [resolve('/lib/a'), resolve('/lib/b')],
          workspaceFile: resolve('/w/app.code-workspace'),
        },
      );
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { additionalDirectories: capable, requests }, CLAUDE);
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(requests[0].params.additionalDirectories, sent);
      const targetEntry = registry
        .get(backendHarnessSnapshotAtom(CLAUDE))
        .sessionHistory.find(entry => entry.sessionId === 'claude-1');
      assert.deepStrictEqual(targetEntry?.additionalDirectories, [resolve('/lib/a'), resolve('/lib/b')]);
      assert.strictEqual(targetEntry?.workspaceFile, resolve('/w/app.code-workspace'));
      const target = registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions['claude-1'];
      assert.deepStrictEqual(target.additionalDirectories, [resolve('/lib/a'), resolve('/lib/b')]);
    }),
  );

  it.effect(
    'the target of an edited source keeps the edited marker, so the workspace file never replaces the list',
    () =>
      Effect.gen(function* () {
        yield* installFakeHub([]);
        const received: McpReceived[] = [];
        const { registry } = yield* sourceSession(
          received,
          { duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')) },
          {
            additionalDirectories: [resolve('/lib/a')],
            directoriesEdited: true,
            workspaceFile: resolve('/w/app.code-workspace'),
          },
        );
        yield* installFakeAgent([], { additionalDirectories: true }, CLAUDE);
        const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
        registry.mount(handoffSessionAtomFn);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        const targetEntry = registry
          .get(backendHarnessSnapshotAtom(CLAUDE))
          .sessionHistory.find(entry => entry.sessionId === 'claude-1');
        assert.strictEqual(targetEntry?.directoriesEdited, true);
      }),
  );

  it.effect('fails with HandoffError when the turn ends without submit_handoff, and creates no target', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(received, {});
      const targetCalls: string[] = [];
      yield* installFakeAgent(targetCalls, {}, CLAUDE);
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);

      const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

      assert.strictEqual(exit._tag, 'Failure');
      assert.deepStrictEqual(targetCalls, []);
    }),
  );

  it.effect('cancels the source turn and fails when the agent never finishes it', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const { registry, sourceCalls } = yield* sourceSession([], { duringPrompt: Effect.never });
      const run = yield* Effect.forkChild(
        handoffSourcePrompt(registry, CODEX, 'bound-1').pipe(Effect.provide(mockHostLayer)),
      );
      yield* Effect.yieldNow;
      yield* TestClock.adjust(SOURCE_TURN_TIMEOUT);

      const exit = yield* Effect.exit(Fiber.join(run));

      assert.strictEqual(exit._tag, 'Failure');
      assert.include(sourceCalls, 'cancel:bound-1');
    }),
  );

  it.effect('is unavailable, without prompting the source, when the source session has no hub credential', () =>
    Effect.gen(function* () {
      // No hub installed: the session is created without an MCP server.
      const received: McpReceived[] = [];
      const { registry, sourceCalls } = yield* sourceSession(received, {});
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);

      const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

      assert.strictEqual(exit._tag, 'Failure');
      assert.deepStrictEqual(received[0].servers, []);
      assert.deepStrictEqual(sourceCalls, ['new']);
    }),
  );

  it.effect('renders every non-empty field in order, then the seed text; blank optional fields are left out', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(received, {
        duringPrompt: Effect.suspend(() =>
          submitHandoff(received, {
            ...planFields,
            artifacts: 'docs/spec.md\nhttps://example.com/issues/1',
            decisions: 'Use Effect',
            notes: '  ',
            openQuestions: 'Which DB?',
          }),
        ),
      });
      const seeds: string[] = [];
      yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      const headings = [...seeds[0].matchAll(/^## (.+)$/gm)].map(m => m[1]);
      assert.deepStrictEqual(headings, [
        'Goal',
        'Current state',
        'Decisions',
        'Open questions',
        'Next steps',
        'Referenced artifacts',
      ]);
      assert.include(seeds[0], 'https://example.com/issues/1');
      assert.isTrue(seeds[0].indexOf('</handoff>') < seeds[0].indexOf('ask the user what they would like'));
    }),
  );

  it.effect(
    'an invalid submit_handoff consumes nothing: the agent retries in the same turn and the Handoff succeeds',
    () =>
      Effect.gen(function* () {
        yield* installFakeHub([]);
        const received: McpReceived[] = [];
        const rejected: unknown[] = [];
        const { registry } = yield* sourceSession(received, {
          duringPrompt: Effect.gen(function* () {
            rejected.push(yield* Effect.exit(submitHandoff(received, { goal: 'only a goal' })));
            rejected.push(yield* Effect.exit(submitHandoff(received, { ...planFields, nextSteps: '  ' })));
            yield* submitHandoff(received, 'the plan');
          }),
        });
        const seeds: string[] = [];
        yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
        const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
        registry.mount(handoffSessionAtomFn);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.isTrue(rejected.every(exit => Exit.isFailure(exit as Exit.Exit<unknown>)));
        assert.include(seeds[0], `<handoff>\n${planDocument}\n</handoff>`);
      }),
  );

  it.effect('returns a tool error for submit_handoff when no Handoff is pending', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(received, {});

      const result = yield* submitHandoff(received, 'unsolicited', registry);

      assert.deepStrictEqual(result, {
        isError: true,
        value: {
          message: 'No handoff was requested for this session, so nothing was submitted.',
          reason: 'not_requested',
        },
      });
    }),
  );

  it.effect('returns the disabled tool error for an unsolicited submit_handoff while the setting is off', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(received, {});
      setHandoffEnabled(registry, false);

      const result = yield* submitHandoff(received, 'unsolicited', registry);

      assert.deepStrictEqual(result, {
        isError: true,
        value: { message: 'Handoff is disabled in Settings.', reason: 'not_requested' },
      });
    }),
  );

  it.effect('refuses a new Handoff while the setting is off, without prompting the source or creating a target', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry, sourceCalls } = yield* sourceSession(received, {});
      setHandoffEnabled(registry, false);
      const targetCalls: string[] = [];
      yield* installFakeAgent(targetCalls, {}, CLAUDE);
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);
      const before = [...sourceCalls];

      const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

      assert.strictEqual(exit._tag, 'Failure');
      assert.deepStrictEqual(sourceCalls, before);
      assert.deepStrictEqual(targetCalls, []);
    }),
  );

  it.effect('lets an already requested Handoff finish when the setting is switched off mid-turn', () =>
    Effect.gen(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      let registryHolder: AtomRegistry.AtomRegistry | undefined;
      const { registry } = yield* sourceSession(received, {
        duringPrompt: Effect.suspend(() => {
          setHandoffEnabled(registryHolder!, false);
          return submitHandoff(received, 'the plan', registryHolder);
        }),
      });
      registryHolder = registry;
      const targetCalls: string[] = [];
      yield* installFakeAgent(targetCalls, {}, CLAUDE);
      const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(handoffSessionAtomFn);

      const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

      assert.strictEqual(exit._tag, 'Success');
      assert.isAbove(targetCalls.length, 0);
    }),
  );

  describe('a source edited in Session History', () => {
    /** A live Session still holding the old directories and Workspace file, and an edited History row emptying them. */
    const divergent = Effect.fnUntraced(function* (historyExtras: Partial<HistoryEntry>) {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(
        received,
        { duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')) },
        { directoriesEdited: true, ...historyExtras },
      );
      updateHarnessSnapshot(registry, CODEX, current => ({
        ...current,
        sessions: {
          'bound-1': {
            ...initialSessionSnapshot('bound-1', 'active'),
            additionalDirectories: [resolve('/lib/live')],
            cwd: resolve('/w'),
            workspaceFile: resolve('/w/live.code-workspace'),
          },
        },
      }));
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'bound-1' });
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { additionalDirectories: true, requests }, CLAUDE);
      const atoms = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(atoms.handoffSessionAtomFn);
      registry.mount(atoms.retryHandoffAtomFn);
      return { ...atoms, registry, requests };
    });

    it.effect('previews the edited record, an explicitly emptied one included, and the target gets the same', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, requests } = yield* divergent({});
        const { projectId, ...location } = registry.get(selectedHandoffSourceAtom) ?? {};
        assert.deepStrictEqual(location, {
          additionalDirectories: [],
          cwd: resolve('/w'),
          directoriesEdited: true,
        });
        // The History row's stored Project rides along, so the modal never guesses it from the cwd.
        assert.isString(projectId);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.deepStrictEqual(requests[0].params.additionalDirectories, undefined);
        const target = registry
          .get(backendHarnessSnapshotAtom(CLAUDE))
          .sessionHistory.find(entry => entry.sessionId === 'claude-1');
        assert.strictEqual(target?.directoriesEdited, true);
        assert.isUndefined(target?.workspaceFile);
        assert.isUndefined(target?.additionalDirectories);
      }),
    );

    it.effect('previews the edited list and the target-only edit still overrides it', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, requests } = yield* divergent({
          additionalDirectories: [resolve('/lib/a')],
        });
        assert.deepStrictEqual(registry.get(selectedHandoffSourceAtom)?.additionalDirectories, [resolve('/lib/a')]);

        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          location: { _tag: 'SourceProject', additionalDirectories: [] },
        });

        assert.isUndefined(requests[0].params.additionalDirectories);
      }),
    );

    it.effect('a retry replays the saved delivery, not a source edited since', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* divergent({
          additionalDirectories: [resolve('/lib/a')],
        });
        yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        updateHarnessSnapshot(registry, CODEX, current => ({
          ...current,
          sessionHistory: current.sessionHistory.map(row => ({
            ...row,
            additionalDirectories: [resolve('/lib/other')],
          })),
        }));
        const requests: SessionRequest[] = [];
        yield* installFakeAgent([], { additionalDirectories: true, requests }, CLAUDE);

        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.deepStrictEqual(requests[0].params.additionalDirectories, [resolve('/lib/a')]);
      }),
    );
  });

  describe('late target failures', () => {
    const sourceKey = handoffSourceKey(CODEX, 'bound-1');
    const pendingOf = (registry: AtomRegistry.AtomRegistry): HandoffSourceState | undefined =>
      registry.get(handoffSourcesAtom)[sourceKey];
    /** The saved retry; fails the test when there is none. */
    const savedRetry = (registry: AtomRegistry.AtomRegistry): HandoffPending => {
      const { pending } = pendingOf(registry) ?? {};
      assert.isDefined(pending);
      return pending;
    };

    /** A source that submits `the plan`, a mounted Handoff, and recording analytics. */
    const scenario = Effect.fnUntraced(function* (sourceOpts: Partial<Parameters<typeof installFakeAgent>[1]> = {}) {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry, sourceCalls } = yield* sourceSession(received, {
        duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')),
        ...sourceOpts,
      });
      const analytics = makeRecordingAnalytics();
      const atoms = createHandoffAtoms(createHostRuntime(Layer.merge(mockHostLayer, analytics.layer)));
      registry.mount(atoms.handoffSessionAtomFn);
      registry.mount(atoms.retryHandoffAtomFn);
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'bound-1' });
      return { ...atoms, analytics, registry, sourceCalls };
    });

    it.effect('keeps target rejection details out of the delivery error message', () =>
      Effect.gen(function* () {
        const { registry } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'reject' }, CLAUDE);
        const error = yield* Effect.flip(
          deliverHandoff(registry, { launchTarget: CODEX, sessionId: 'bound-1' }, Redacted.make('plan'), {
            additionalDirectories: [],
            background: true,
            configValues: {},
            cwd: resolve('/w'),
            directoriesEdited: false,
            mode: 'continue',
            planFile: undefined,
            seedText: DEFAULT_SEED_TEXT,
            targetLaunchTarget: CLAUDE,
            workspaceFile: undefined,
          }).pipe(Effect.provide(Layer.merge(mockHostLayer, makeRecordingAnalytics().layer))),
        );
        assert.notInclude(error.message, 'Exceeds max character length');
        assert.isDefined(error.detail);
        if (error.detail !== undefined) assert.include(Redacted.value(error.detail), 'Exceeds max character length');
      }),
    );

    it.effect('shows the target rejection details in the saved retry', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'reject' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        assert.include(savedRetry(registry).failure.message, 'Exceeds max character length');
      }),
    );

    it.effect(
      'keeps the document and choices when the target prompt fails, leaving the target and the user in place',
      () =>
        Effect.gen(function* () {
          const { analytics, handoffSessionAtomFn, registry, sourceCalls } = yield* scenario();
          const targetCalls: string[] = [];
          yield* installFakeAgent(targetCalls, { prompt: 'fail' }, CLAUDE);

          yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

          assert.strictEqual(savedRetry(registry).failure.stage, 'prompt');
          assert.strictEqual(Redacted.value(savedRetry(registry).document), planDocument);
          assert.strictEqual(savedRetry(registry).delivery.targetLaunchTarget, CLAUDE);
          assert.deepStrictEqual(savedRetry(registry).delivery.configValues, { model: 'o1' });
          assert.isFalse(savedRetry(registry).retrying);
          assert.isFalse(pendingOf(registry)?.archiveOffer);
          assert.deepStrictEqual(sourceCalls, ['new', 'prompt:bound-1']);
          // The partial target stays tracked and, as the prompt was sent from the source view, selected.
          assert.property(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions, 'claude-1');
          assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'claude-1' });
          assert.deepStrictEqual(analytics.events, []);
          assert.isFalse(registry.get(handoffInProgressAtom));
        }),
    );

    it.effect(
      'fails at the create stage without a target, then retries from the saved document with no source turn',
      () =>
        Effect.gen(function* () {
          const { analytics, handoffSessionAtomFn, registry, retryHandoffAtomFn, sourceCalls } = yield* scenario();
          yield* installFakeAgent([], { failNew: true }, CLAUDE);

          yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

          assert.strictEqual(savedRetry(registry).failure.stage, 'create');
          assert.notProperty(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions, 'claude-1');

          const seeds: string[] = [];
          yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
          yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

          assert.deepStrictEqual(sourceCalls, ['new', 'prompt:bound-1']);
          assert.strictEqual(seeds.length, 1);
          assert.include(seeds[0], `<handoff>\n${planDocument}\n</handoff>`);
          assert.isUndefined(pendingOf(registry)?.pending);
          assert.isTrue(pendingOf(registry)?.archiveOffer);
          assert.deepStrictEqual(summarize(analytics.events), [
            { name: 'handoff_completed', properties: { launch_target: CLAUDE, mode: 'continue' } },
          ]);
        }),
    );

    it.effect('a retry keeps the mode and edited seed text of the original Handoff', () =>
      Effect.gen(function* () {
        const { analytics, handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* scenario();
        yield* installFakeAgent([], { failNew: true }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          mode: 'second_opinion',
          seedText: 'Be harsh.',
        });
        assert.strictEqual(savedRetry(registry).delivery.mode, 'second_opinion');

        const seeds: string[] = [];
        yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.isTrue(seeds[0].endsWith('</handoff>\n\nBe harsh.'));
        assert.deepStrictEqual(summarize(analytics.events), [
          { name: 'handoff_completed', properties: { launch_target: CLAUDE, mode: 'second_opinion' } },
        ]);
      }),
    );

    it.effect('an Implement plan retry keeps its plan file and seed text', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* scenario();
        yield* installFakeAgent([], { failNew: true }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          mode: 'implement_plan',
          planFile: '/plans/a.md',
          seedText: 'Go slowly.',
        });

        const seeds: string[] = [];
        yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.deepStrictEqual(seeds, ['Implement /plans/a.md\n\nGo slowly.']);
      }),
    );

    it.effect('fails at the configure stage and never seeds the target', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario();
        const targetCalls: string[] = [];
        yield* installFakeAgent(targetCalls, { failSetConfig: true }, CLAUDE);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.strictEqual(savedRetry(registry).failure.stage, 'configure');
        assert.notInclude(targetCalls, 'prompt:claude-1');
        assert.property(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions, 'claude-1');
      }),
    );

    it.effect('keeps the saved retry through repeated failures, each retry leaving another partial target', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.strictEqual(Redacted.value(savedRetry(registry).document), planDocument);
        const { sessions } = registry.get(backendHarnessSnapshotAtom(CLAUDE));
        assert.sameMembers(Object.keys(sessions), ['claude-1', 'claude-2']);
      }),
    );

    it.effect('a failed target seed is linked, and the retry adds its own target beside it', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        const sourceOf = () =>
          registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.find(entry => entry.sessionId === 'bound-1');
        assert.deepStrictEqual(
          sourceOf()?.handoffTo?.map(ref => ref.sessionId),
          ['claude-1'],
        );

        yield* installFakeAgent([], {}, CLAUDE);
        yield* createSession(CLAUDE, resolve('/w'));
        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.deepStrictEqual(
          sourceOf()?.handoffTo?.map(ref => ref.sessionId),
          ['claude-1', 'claude-2'],
        );
      }),
    );

    it.effect('keeps the saved retry while the target is unavailable, and retries without the source being idle', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, retryHandoffAtomFn, sourceCalls } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        // The source is busy with another turn.
        updateHarnessSnapshot(registry, CODEX, current => ({
          ...current,
          sessions: {
            ...current.sessions,
            'bound-1': { ...current.sessions['bound-1'], pendingClientRequest: 'prompt' },
          },
        }));
        setPhase(registry, CLAUDE, 'error');

        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.strictEqual(savedRetry(registry).failure.stage, 'unavailable');
        assert.isFalse(savedRetry(registry).retrying);

        setPhase(registry, CLAUDE, 'ready');
        const seeds: string[] = [];
        yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
        yield* runAtomFn(registry, retryHandoffAtomFn, { launchTarget: CODEX, sessionId: 'bound-1' });

        assert.strictEqual(seeds.length, 1);
        assert.isUndefined(pendingOf(registry)?.pending);
        assert.deepStrictEqual(sourceCalls, ['new', 'prompt:bound-1']);
      }),
    );

    it.effect.each([
      { stopReason: 'max_tokens', complete: true },
      { stopReason: 'max_turn_requests', complete: true },
      { stopReason: 'cancelled', complete: false },
    ] as const)('a target turn that stops at $stopReason completes: $complete', ({ complete, stopReason }) =>
      Effect.gen(function* () {
        const { analytics, handoffSessionAtomFn, registry } = yield* scenario();
        yield* installFakeAgent([], { prompt: stopReason }, CLAUDE);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.strictEqual(pendingOf(registry)?.archiveOffer, complete);
        assert.strictEqual(pendingOf(registry)?.pending === undefined, complete);
        assert.strictEqual(analytics.events.length, complete ? 1 : 0);
      }),
    );

    it.effect('creates no target and offers no retry when the source turn fails after submitting', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario({ prompt: 'fail' });
        const targetCalls: string[] = [];
        yield* installFakeAgent(targetCalls, {}, CLAUDE);

        const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

        assert.strictEqual(exit._tag, 'Failure');
        assert.deepStrictEqual(targetCalls, []);
        assert.isUndefined(pendingOf(registry));
      }),
    );

    it.effect('creates no target when the source turn is cancelled after submitting', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario({ prompt: 'cancelled' });
        const targetCalls: string[] = [];
        yield* installFakeAgent(targetCalls, {}, CLAUDE);

        const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

        assert.strictEqual(exit._tag, 'Failure');
        assert.deepStrictEqual(targetCalls, []);
        assert.isUndefined(pendingOf(registry));
      }),
    );

    const limitMeta = {
      jetbrains: {
        air: {
          sessionFailure: { actions: [], category: 'limit', id: 'f1', revision: 1, severity: 'error', title: 'Limit' },
        },
      },
    };

    it.effect('a target turn that ends at a usage limit completes the Handoff', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario();
        yield* installFakeAgent([], { promptMeta: limitMeta }, CLAUDE);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.isTrue(pendingOf(registry)?.archiveOffer);
      }),
    );

    it.effect('creates no target when the source turn ends at a usage limit, even after submitting', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario({ promptMeta: limitMeta });
        const targetCalls: string[] = [];
        yield* installFakeAgent(targetCalls, {}, CLAUDE);

        const exit = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));

        assert.strictEqual(exit._tag, 'Failure');
        assert.deepStrictEqual(targetCalls, []);
      }),
    );

    /** Notifications the host was asked to show (title and body). */
    const recordNotifications = () => {
      // Only Handoff failures: the source and target turns end with their own Attention events.
      const notified: { readonly body: string }[] = [];
      const layer = Layer.succeed(Notifier, {
        isWindowFocused: Effect.succeed(false),
        notify: input =>
          Effect.sync(() => {
            if (input.body.startsWith('Handoff failed')) {
              notified.push({ body: input.body });
            }
          }),
        playSound: Effect.void,
        supported: 'os',
      });
      return { layer, notified };
    };

    const notifyScenario = Effect.fnUntraced(function* (targetOpts: Parameters<typeof installFakeAgent>[1]) {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { hub, registry } = yield* sourceSession(received, {
        duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')),
      });
      const recorder = recordNotifications();
      const atoms = createHandoffAtoms(createHostRuntime(Layer.merge(mockHostLayer, recorder.layer)));
      registry.mount(atoms.handoffSessionAtomFn);
      yield* installFakeAgent([], targetOpts, CLAUDE);
      return { ...atoms, ...recorder, hub, registry };
    });

    it.effect('raises an Attention notification for a late failure when the user is elsewhere', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, notified, registry } = yield* notifyScenario({ prompt: 'fail' });
        registry.set(selectedAtom, { _tag: 'Session', sessionId: 'elsewhere' });
        registry.set(handoffSessionAtomFn, { ...handoffArg, background: true });
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            assert.isDefined(registry.get(handoffSourcesAtom)[sourceKey]?.pending);
          }),
        );

        assert.deepStrictEqual(notified, [{ body: 'Handoff failed; retry available' }]);
      }),
    );

    it.effect('raises none while the user is viewing the source', () =>
      Effect.gen(function* () {
        // The create fails before the target prompt is sent, so the user is still on the source.
        const viewing = yield* notifyScenario({ failNew: true });
        viewing.registry.set(selectedAtom, { _tag: 'Session', sessionId: 'bound-1' });
        yield* runAtomFn(viewing.registry, viewing.handoffSessionAtomFn, handoffArg);
        assert.deepStrictEqual(viewing.notified, []);
      }),
    );

    it.effect('does not notify about a target turn the user cancelled, and keeps the retry', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, notified, registry } = yield* notifyScenario({ prompt: 'cancelled' });
        registry.set(selectedAtom, { _tag: 'Session', sessionId: 'elsewhere' });
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        assert.deepStrictEqual(notified, []);
        assert.isDefined(registry.get(handoffSourcesAtom)[sourceKey]?.pending);
      }),
    );

    it.effect('a failed delivery still links its tracked target to the source', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* notifyScenario({ prompt: 'cancelled' });
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        const history = registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory;
        assert.strictEqual(history.find(e => e.sessionId === 'bound-1')?.handoffTo?.length, 1);
        const created = registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessionHistory;
        assert.isTrue(created.every(e => e.handoffFrom !== undefined));
        const links = yield* hubStore.listSessionLinks({ launchTarget: CODEX, sessionId: 'bound-1' });
        assert.strictEqual(links[0]?.kind, 'handoff');
        assert.strictEqual(links[0]?.to.launchTarget, CLAUDE);
      }),
    );

    it.effect('a hub that cannot record the history-only link does not fail the Handoff', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, hub, registry } = yield* notifyScenario({ prompt: 'cancelled' });
        yield* installHubStore({ ...hub.store, recordSessionLink: () => Effect.fail(new StoreNotReady({})) });
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        const created = registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessionHistory;
        assert.isTrue(created.every(e => e.handoffFrom !== undefined));
      }),
    );

    it.effect('drops the saved retry on clear, and keeps an archive offer when only the retry is cleared', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* scenario();
        yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

        clearHandoffPending(registry, CODEX, 'bound-1');
        assert.isUndefined(pendingOf(registry));

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        clearHandoffSource(registry, CODEX, 'bound-1');
        assert.isUndefined(pendingOf(registry));
      }),
    );
  });

  describe('target selection and the global lock', () => {
    const setup = Effect.fnUntraced(function* (targetOpts: Parameters<typeof installFakeAgent>[1]) {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { registry } = yield* sourceSession(received, {
        duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')),
      });
      yield* installFakeAgent([], targetOpts, CLAUDE);
      const atoms = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(atoms.handoffSessionAtomFn);
      registry.set(selectedAtom, { _tag: 'Session', sessionId: 'bound-1' });
      return { ...atoms, registry };
    });

    it.effect('selects the target as its prompt is sent, before the target turn ends', () =>
      Effect.gen(function* () {
        const gate = yield* gated;
        const { handoffSessionAtomFn, registry } = yield* setup({ duringPrompt: gate.during });
        registry.set(handoffSessionAtomFn, handoffArg);

        yield* gate.started;

        assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'claude-1' });
        // Other sessions can Send again while the target runs, but a second Handoff cannot start.
        assert.isFalse(registry.get(handoffInProgressAtom));
        const second = yield* Effect.exit(runAtomFn(registry, handoffSessionAtomFn, handoffArg));
        assert.strictEqual(second._tag, 'Failure');
        yield* gate.release;
      }),
    );

    it.effect('never selects the target in background mode', () =>
      Effect.gen(function* () {
        const gate = yield* gated;
        const { handoffSessionAtomFn, registry } = yield* setup({ duringPrompt: gate.during });
        registry.set(handoffSessionAtomFn, { ...handoffArg, background: true });

        yield* gate.started;
        yield* gate.release;

        assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'bound-1' });
      }),
    );

    it.effect('does not steal selection when the user navigated away from the source', () =>
      Effect.gen(function* () {
        const gate = yield* gated;
        const { handoffSessionAtomFn, registry } = yield* setup({ duringPrompt: gate.during });
        registry.set(selectedAtom, { _tag: 'Session', sessionId: 'elsewhere' });
        registry.set(handoffSessionAtomFn, handoffArg);

        yield* gate.started;
        yield* gate.release;

        assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 'elsewhere' });
      }),
    );

    it.effect('releases the lock on failure so the next Handoff can start', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* setup({});
        // No hub credential for this id: the Handoff fails at the source.
        const exit = yield* Effect.exit(
          runAtomFn(registry, handoffSessionAtomFn, { ...handoffArg, sourceSessionId: 'missing' }),
        );
        assert.strictEqual(exit._tag, 'Failure');
        assert.isFalse(registry.get(handoffInProgressAtom));

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      }),
    );
  });

  describe('target location', () => {
    const locationSetup = Effect.fnUntraced(function* () {
      yield* installFakeHub([]);
      const received: McpReceived[] = [];
      const { projects, registry } = yield* sourceSession(
        received,
        { duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')) },
        { additionalDirectories: [resolve('/lib/a')] },
      );
      const requests: SessionRequest[] = [];
      yield* installFakeAgent([], { additionalDirectories: true, requests }, CLAUDE);
      const atoms = createHandoffAtoms(createHostRuntime(mockHostLayer));
      registry.mount(atoms.handoffSessionAtomFn);
      return { ...atoms, other: projects[1], registry, requests };
    });

    it.effect('edits only the target directories and marks them edited, leaving the source alone', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry, requests } = yield* locationSetup();

        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          location: { _tag: 'SourceProject', additionalDirectories: [resolve('/lib/b')] },
        });

        assert.deepStrictEqual(requests[0].params.additionalDirectories, [resolve('/lib/b')]);
        const snapshot = registry.get(backendHarnessSnapshotAtom(CLAUDE));
        const target = snapshot.sessionHistory.find(entry => entry.sessionId === 'claude-1');
        assert.deepStrictEqual(target?.additionalDirectories, [resolve('/lib/b')]);
        assert.strictEqual(target?.directoriesEdited, true);
        const source = registry
          .get(backendHarnessSnapshotAtom(CODEX))
          .sessionHistory.find(e => e.sessionId === 'bound-1');
        assert.deepStrictEqual(source?.additionalDirectories, [resolve('/lib/a')]);
      }),
    );

    it.effect('targets another Project: its cwd and own default directories, none from the source', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, other, registry, requests } = yield* locationSetup();
        yield* hubStore.setProjectDirectories({ additionalDirectories: [resolve('/lib/x')], id: other.id });
        yield* refreshProjects(registry);

        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          location: { _tag: 'Project', project: other.id },
        });

        assert.strictEqual(requests[0].params.cwd, resolve('/other'));
        assert.deepStrictEqual(requests[0].params.additionalDirectories, [resolve('/lib/x')]);
        const target = registry
          .get(backendHarnessSnapshotAtom(CLAUDE))
          .sessionHistory.find(entry => entry.sessionId === 'claude-1');
        assert.strictEqual(target?.cwd, resolve('/other'));
        assert.notDeepEqual(target?.additionalDirectories, [resolve('/lib/a')]);
        assert.isUndefined(target?.directoriesEdited);
      }),
    );

    it.effect('a Project with no directories sends none of the source ones', () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, other, registry, requests } = yield* locationSetup();

        yield* runAtomFn(registry, handoffSessionAtomFn, {
          ...handoffArg,
          location: { _tag: 'Project', project: other.id },
        });

        assert.isUndefined(requests[0].params.additionalDirectories);
      }),
    );
  });
});

describe('handoffSessionAtomFn modes', () => {
  /** A source that submits a document, with its prompts and the target's seeds recorded. */
  const run = Effect.fnUntraced(function* (arg: Record<string, unknown>, settings: Record<string, unknown> = {}) {
    yield* installFakeHub([]);
    const received: McpReceived[] = [];
    const sourcePrompts: string[] = [];
    const { registry, sourceCalls } = yield* sourceSession(received, {
      duringPrompt: Effect.suspend(() => submitHandoff(received, 'the plan')),
      promptTexts: sourcePrompts,
    });
    registry.update(userSettingsDocumentAtom, current =>
      AsyncResult.success({ ...AsyncResult.getOrElse(current, () => ({})), ...settings }),
    );
    const seeds: string[] = [];
    yield* installFakeAgent([], { promptTexts: seeds }, CLAUDE);
    const analytics = makeRecordingAnalytics();
    const { handoffSessionAtomFn } = createHandoffAtoms(createHostRuntime(Layer.merge(mockHostLayer, analytics.layer)));
    registry.mount(handoffSessionAtomFn);
    yield* runAtomFn(registry, handoffSessionAtomFn, { ...handoffArg, ...arg });
    return { analytics, seeds, sourceCalls, sourcePrompts };
  });

  it.effect('Continue with nothing changed seeds the default closing instruction', () =>
    Effect.gen(function* () {
      const { seeds } = yield* run({});
      assert.isTrue(seeds[0].endsWith(`</handoff>\n\n${DEFAULT_SEED_TEXT}`));
    }),
  );

  it.effect('the seed text replaces the closing instruction for that Handoff only', () =>
    Effect.gen(function* () {
      const { seeds } = yield* run({ mode: 'continue', seedText: 'Just fix the tests.' });
      assert.isTrue(seeds[0].endsWith('</handoff>\n\nJust fix the tests.'));
      assert.notInclude(seeds[0], DEFAULT_SEED_TEXT);
    }),
  );

  it.effect.each(['second_opinion', 'fresh_start'] as const)('%s prompts the source and seeds a document', mode =>
    Effect.gen(function* () {
      const { analytics, seeds, sourcePrompts } = yield* run({ mode });
      assert.strictEqual(sourcePrompts.length, 1);
      assert.include(sourcePrompts[0], HANDOFF_FIXED_SUFFIX);
      assert.include(seeds[0], `<handoff>\n${planDocument}\n</handoff>`);
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'handoff_completed', properties: { launch_target: CLAUDE, mode } },
      ]);
    }),
  );

  it.effect('Implement plan never prompts the source and seeds only the plan file', () =>
    Effect.gen(function* () {
      const { analytics, seeds, sourceCalls, sourcePrompts } = yield* run({
        mode: 'implement_plan',
        planFile: ' /plans/a.md ',
        seedText: 'Do it carefully.',
      });
      assert.deepStrictEqual(sourcePrompts, []);
      assert.deepStrictEqual(sourceCalls, ['new']);
      assert.deepStrictEqual(seeds, ['Implement /plans/a.md\n\nDo it carefully.']);
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'handoff_completed', properties: { launch_target: CLAUDE, mode: 'implement_plan' } },
      ]);
    }),
  );

  it.effect('Implement plan always starts with the plan file; the default seed is only the closing instruction', () =>
    Effect.gen(function* () {
      const { seeds } = yield* run({ mode: 'implement_plan', planFile: '/plans/a.md' });
      assert.isTrue(seeds[0].startsWith('Implement /plans/a.md\n\n'));
      assert.strictEqual(seeds[0].split('Implement').length, 2);
    }),
  );

  it.effect('Implement plan without a plan file fails before anything runs', () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(run({ mode: 'implement_plan', planFile: '  ' }));
      assert.isTrue(Exit.isFailure(exit));
    }),
  );

  it.effect('User settings overrides change the source guidance and default seed, never the fixed suffix', () =>
    Effect.gen(function* () {
      const { seeds, sourcePrompts } = yield* run(
        { mode: 'second_opinion' },
        { handoffModes: { second_opinion: { seedText: 'Be harsh.', sourceGuidance: 'Custom guidance.' } } },
      );
      assert.isTrue(sourcePrompts[0].startsWith('Custom guidance.'));
      assert.isTrue(sourcePrompts[0].endsWith(HANDOFF_FIXED_SUFFIX));
      assert.isTrue(seeds[0].endsWith('</handoff>\n\nBe harsh.'));
    }),
  );
});

describe('handoffSessionAtomFn Workstream inheritance', () => {
  const test = it;
  const source = { launchTarget: CODEX, sessionId: 'bound-1' };
  const target = { launchTarget: CLAUDE, sessionId: 'claude-1' };

  const setup = Effect.fnUntraced(function* (
    settings: Record<string, unknown> = { workstreamsEnabled: true },
    /** Runs while the source agent is still answering its Handoff prompt. */
    duringSourceTurn: (
      registry: AtomRegistry.AtomRegistry,
    ) => Effect.Effect<unknown, unknown, FileSystem | Path | OS> = () => Effect.void,
  ) {
    let registryHolder: AtomRegistry.AtomRegistry | undefined;
    yield* installFakeHub([]);
    const received: McpReceived[] = [];
    const { registry } = yield* sourceSession(received, {
      duringPrompt: Effect.suspend(() =>
        Effect.andThen(
          registryHolder === undefined
            ? Effect.void
            : duringSourceTurn(registryHolder).pipe(Effect.provide(mockHostLayer), Effect.orDie),
          submitHandoff(received, 'the plan'),
        ).pipe(Effect.asVoid),
      ),
    });
    registryHolder = registry;
    for (const launchTarget of [CODEX, CLAUDE]) {
      const stop = yield* startTrackedSessions(registry, launchTarget);
      // A test's queued writes never run into the next one's state.
      yield* Effect.addFinalizer(() =>
        Effect.promise(settleTrackedSessionWrites).pipe(Effect.andThen(Effect.sync(stop))),
      );
    }
    registry.update(userSettingsDocumentAtom, doc =>
      AsyncResult.success({ ...AsyncResult.getOrElse(doc, () => ({})), ...settings }),
    );
    yield* installFakeAgent([], {}, CLAUDE);
    const atoms = createHandoffAtoms(createHostRuntime(mockHostLayer));
    registry.mount(atoms.handoffSessionAtomFn);
    registry.mount(atoms.retryHandoffAtomFn);
    return { ...atoms, registry };
  });

  type Registry = AtomRegistry.AtomRegistry;
  const membersOf = (registry: Registry, id: string) =>
    registry.get(workstreamsAtom).find(ws => ws.id === id)?.sessions;

  /** The source agent's accepted `submit_handoff` call as the Harness event fold records it in the transcript. */
  const acceptHandoffCall = (registry: Registry, toolCallId: string) =>
    Effect.sync(() => {
      makeHarnessEventFold({
        setModelPickerPrefs: () => undefined,
        launchTarget: CODEX,
        registry,
        runFork: () => undefined,
      }).onSessionUpdate('bound-1', {
        content: [{ content: { text: 'Handoff document received.', type: 'text' }, type: 'content' }],
        rawInput: planFields,
        sessionUpdate: 'tool_call',
        status: 'completed',
        title: 'mcp__hoa_hub__submit_handoff',
        toolCallId,
      });
    });

  test.effect('records the Handoff lineage on the target and the source, across agents', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup(undefined, current =>
        acceptHandoffCall(current, 'call-A'),
      );

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      const entryOf = (launchTarget: typeof CODEX | typeof CLAUDE, sessionId: string) =>
        registry.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.find(e => e.sessionId === sessionId);
      assert.deepStrictEqual(entryOf(CLAUDE, 'claude-1')?.handoffFrom, { ...source, mode: 'continue' });
      assert.deepStrictEqual(entryOf(CODEX, 'bound-1')?.handoffTo, [
        { ...target, mode: 'continue', toolCallId: 'call-A' },
      ]);
    }),
  );

  test.effect(
    'the persister writes the lineage: handoffFrom on the target record, handoffTo on the source record',
    () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* setup(undefined, current =>
          acceptHandoffCall(current, 'call-A'),
        );
        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        yield* Effect.promise(settleTrackedSessionWrites);

        const recordOf = (launchTarget: typeof CODEX | typeof CLAUDE, sessionId: string) =>
          readTrackedSessions(toLaunchTarget(launchTarget)).pipe(
            Effect.map(document => trackedSessionRows(document).find(row => row.sessionId === sessionId)),
          );
        assert.deepStrictEqual((yield* recordOf(CLAUDE, 'claude-1'))?.handoffFrom, { ...source, mode: 'continue' });
        assert.deepStrictEqual((yield* recordOf(CODEX, 'bound-1'))?.handoffTo, [
          { ...target, mode: 'continue', toolCallId: 'call-A' },
        ]);
      }),
  );

  test.effect('the lineage survives a restart: a fresh registry hydrates it from the stored records', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup(undefined, current =>
        acceptHandoffCall(current, 'call-A'),
      );
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      yield* Effect.promise(settleTrackedSessionWrites);

      const restarted = yield* freshRegistry;
      restarted.set(sessionListScopeAtom, { _tag: 'Cwd', cwd: resolve('/w') });
      yield* refreshProjects(restarted);
      restarted.set(windowProjectIdAtom, registry.get(projectsAtom)[0]?.id);
      yield* Effect.forEach([CODEX, CLAUDE], launchTarget =>
        hydrateTrackedSessions(restarted, launchTarget).pipe(Effect.provide(mockHostLayer)),
      );
      const entryOf = (launchTarget: typeof CODEX | typeof CLAUDE, sessionId: string) =>
        restarted.get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.find(e => e.sessionId === sessionId);
      assert.deepStrictEqual(entryOf(CLAUDE, 'claude-1')?.handoffFrom, { ...source, mode: 'continue' });
      assert.deepStrictEqual(entryOf(CODEX, 'bound-1')?.handoffTo, [
        { ...target, mode: 'continue', toolCallId: 'call-A' },
      ]);
    }),
  );

  test.effect('each Handoff with an identical document records its own marker tool call', () =>
    Effect.gen(function* () {
      let call = 'call-A';
      const { handoffSessionAtomFn, registry } = yield* setup(undefined, current => acceptHandoffCall(current, call));

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      call = 'call-B';
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      const sourceEntry = registry
        .get(backendHarnessSnapshotAtom(CODEX))
        .sessionHistory.find(e => e.sessionId === 'bound-1');
      assert.deepStrictEqual(
        sourceEntry?.handoffTo?.map(ref => ref.toolCallId),
        ['call-A', 'call-B'],
      );
    }),
  );

  test.effect('a Handoff retry keeps the marker anchor of the Handoff it retries', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* setup(undefined, current =>
        acceptHandoffCall(current, 'call-A'),
      );
      yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      yield* installFakeAgent([], {}, CLAUDE);
      yield* runAtomFn(registry, retryHandoffAtomFn, source);

      const sourceEntry = registry
        .get(backendHarnessSnapshotAtom(CODEX))
        .sessionHistory.find(e => e.sessionId === 'bound-1');
      assert.deepStrictEqual(sourceEntry?.handoffTo, [{ ...target, mode: 'continue', toolCallId: 'call-A' }]);
    }),
  );

  test.effect('a failed attempt and its retry target hang off the same marker anchor', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* setup(undefined, current =>
        acceptHandoffCall(current, 'call-A'),
      );
      yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      const sourceEntry = () =>
        registry.get(backendHarnessSnapshotAtom(CODEX)).sessionHistory.find(e => e.sessionId === 'bound-1');
      assert.deepStrictEqual(
        sourceEntry()?.handoffTo?.map(ref => ref.toolCallId),
        ['call-A'],
      );

      yield* installFakeAgent([], {}, CLAUDE);
      yield* createSession(CLAUDE, resolve('/w'));
      yield* runAtomFn(registry, retryHandoffAtomFn, source);
      assert.deepStrictEqual(
        sourceEntry()?.handoffTo?.map(ref => [ref.sessionId, ref.toolCallId]),
        [
          ['claude-1', 'call-A'],
          ['claude-2', 'call-A'],
        ],
      );
    }),
  );

  test.effect('a Handoff whose source call is not in the transcript records the link without a marker', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      const sourceEntry = registry
        .get(backendHarnessSnapshotAtom(CODEX))
        .sessionHistory.find(e => e.sessionId === 'bound-1');
      assert.deepStrictEqual(sourceEntry?.handoffTo, [{ ...target, mode: 'continue' }]);
    }),
  );

  test.effect('with a destination Project, the target row in the hub lands in that Project', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();
      const other = registry.get(projectsAtom).find(project => project.cwd === resolve('/other'));
      assert.isDefined(other);

      yield* runAtomFn(registry, handoffSessionAtomFn, {
        ...handoffArg,
        location: { _tag: 'Project', project: other.id },
      });
      yield* afterTrackedWrites(registry, CLAUDE);

      const row = (yield* hubRows(CLAUDE)).find(r => r.sessionId === 'claude-1');
      assert.isDefined(row);
      assert.strictEqual(row.projectId, other.id);
    }),
  );

  test.effect(
    'without a destination Project, the target row in the hub inherits the source Project and Workstream',
    () =>
      Effect.gen(function* () {
        const { handoffSessionAtomFn, registry } = yield* setup();
        const home = registry.get(projectsAtom).find(project => project.cwd === resolve('/w'));
        assert.isDefined(home);
        const ws = yield* createWorkstreamIn(registry, 'W');
        yield* adoptIntoWorkstream(registry, ws.id, source);

        yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
        yield* afterTrackedWrites(registry, CLAUDE);

        const row = (yield* hubRows(CLAUDE)).find(r => r.sessionId === 'claude-1');
        assert.isDefined(row);
        assert.strictEqual(row.projectId, home.id);
        assert.strictEqual(row.workstreamId, ws.id);
      }),
  );

  test.effect('the target joins the Workstream that owns the source', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();
      const ws = yield* createWorkstreamIn(registry, 'W');
      yield* adoptIntoWorkstream(registry, ws.id, source);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(membersOf(registry, ws.id), [source, target]);
    }),
  );

  test.effect('inherits even while the Workstreams feature is off: ownership is durable', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup({ workstreamsEnabled: false });
      const ws = yield* createWorkstreamIn(registry, 'W');
      yield* adoptIntoWorkstream(registry, ws.id, source);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(membersOf(registry, ws.id), [source, target]);
    }),
  );

  test.effect('a source no Workstream owns leaves the target unowned', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();
      const ws = yield* createWorkstreamIn(registry, 'W');

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(membersOf(registry, ws.id), []);
      assert.property(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions, 'claude-1');
    }),
  );

  test.effect('only the target launch target and session id count: a same-id session elsewhere is not the source', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();
      const ws = yield* createWorkstreamIn(registry, 'W');
      // A session with the source's id exists on the other launch target too: a different session.
      yield* seedSession(CLAUDE, registry.get(projectsAtom)[0].id, { cwd: resolve('/w'), sessionId: 'bound-1' });
      yield* adoptIntoWorkstream(registry, ws.id, { launchTarget: CLAUDE, sessionId: 'bound-1' });

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(membersOf(registry, ws.id), [{ launchTarget: CLAUDE, sessionId: 'bound-1' }]);
    }),
  );

  test.effect('the Workstream the source belongs to when its turn ends wins over the one at the start', () =>
    Effect.gen(function* () {
      let secondId = '';
      const { handoffSessionAtomFn, registry } = yield* setup(undefined, reg =>
        adoptIntoWorkstream(reg, secondId, source),
      );
      const first = yield* createWorkstreamIn(registry, 'First');
      const second = yield* createWorkstreamIn(registry, 'Second');
      secondId = second.id;
      yield* adoptIntoWorkstream(registry, first.id, source);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      assert.deepStrictEqual(membersOf(registry, first.id), []);
      assert.deepStrictEqual(membersOf(registry, second.id), [source, target]);
    }),
  );

  test.effect('a retry joins the Workstream that owns the source now, not the one at the first attempt', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* setup();
      const first = yield* createWorkstreamIn(registry, 'First');
      const second = yield* createWorkstreamIn(registry, 'Second');
      yield* adoptIntoWorkstream(registry, first.id, source);
      yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      yield* adoptIntoWorkstream(registry, second.id, source);
      yield* installFakeAgent([], {}, CLAUDE);

      yield* runAtomFn(registry, retryHandoffAtomFn, source);

      // Adopting moves: the first attempt's target left the old Workstream with the source.
      assert.deepStrictEqual(membersOf(registry, first.id), []);
      assert.deepStrictEqual(membersOf(registry, second.id), [source, { launchTarget: CLAUDE, sessionId: 'claude-1' }]);
    }),
  );

  test.effect('a retry leaves the target unowned when the source was orphaned since', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry, retryHandoffAtomFn } = yield* setup();
      const ws = yield* createWorkstreamIn(registry, 'W');
      yield* adoptIntoWorkstream(registry, ws.id, source);
      yield* installFakeAgent([], { prompt: 'fail' }, CLAUDE);
      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);
      yield* orphanFromWorkstream(registry, source);
      yield* orphanFromWorkstream(registry, target);
      yield* installFakeAgent([], {}, CLAUDE);

      yield* runAtomFn(registry, retryHandoffAtomFn, source);

      assert.deepStrictEqual(membersOf(registry, ws.id), []);
      assert.isUndefined(registry.get(handoffSourcesAtom)[handoffSourceKey(CODEX, 'bound-1')]?.pending);
    }),
  );

  test.effect('a Workstreams file that could not be read fails the delivery before the target is prompted', () =>
    Effect.gen(function* () {
      const { handoffSessionAtomFn, registry } = yield* setup();
      const ws = yield* createWorkstreamIn(registry, 'W');
      yield* adoptIntoWorkstream(registry, ws.id, source);
      registry.set(workstreamsLoadedAtom, false);
      const targetCalls: string[] = [];
      yield* installFakeAgent(targetCalls, {}, CLAUDE);

      yield* runAtomFn(registry, handoffSessionAtomFn, handoffArg);

      const pending = registry.get(handoffSourcesAtom)[handoffSourceKey(CODEX, 'bound-1')]?.pending;
      assert.strictEqual(pending?.failure.stage, 'create');
      assert.isFalse(pending?.retrying);
      assert.deepStrictEqual(targetCalls, ['new:claude']);
      assert.deepStrictEqual(membersOf(registry, ws.id), [source]);
      assert.property(registry.get(backendHarnessSnapshotAtom(CLAUDE)).sessions, 'claude-1');
    }),
  );
});
