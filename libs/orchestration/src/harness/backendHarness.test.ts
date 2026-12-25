import { assert, describe, it } from '@effect/vitest';
import { makeAcpError } from '@lib/effect-acp';
import { Deferred, Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { vi } from 'vitest';

import type { AcpBootstrapPhase } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { BackendHarnessCallbacks } from './backendHarness.ts';
import type { HarnessFailure } from './harnessFailure.ts';
import { stubMcpSessions } from './mcpSessions.testing.ts';
import { BackendNotConnected, createSession, listSessionsPage } from './sessionRpc.ts';

const control = vi.hoisted(() => ({
  initializeResult: {} as unknown,
  listGate: undefined as unknown,
  probe: undefined as unknown,
  newRequests: [] as unknown[],
  probeCalls: 0,
  authProbe: undefined as unknown,
  authProbeCalls: 0,
  fullProbe: undefined as unknown,
  spawns: 0,
  closed: 0,
  exit: undefined as Deferred.Deferred<number> | undefined,
}));

vi.mock('@lib/effect-acp', async importOriginal => ({
  ...(await importOriginal<object>()),
  connectAcpAgent: () =>
    Effect.acquireRelease(
      Effect.sync(() => {
        control.spawns += 1;
        const exit = Deferred.makeUnsafe<number>();
        control.exit = exit;
        return {
          agent: {
            initialize: () => Effect.succeed(control.initializeResult),
            'session/list': () => control.listGate,
            'session/new': (params: unknown) => {
              control.newRequests.push(params);
              return Effect.succeed({ sessionId: 'new-1' });
            },
          },
          notify: () => Effect.void,
          sessionArchive: () => Effect.void,
          sessionFork: () => Effect.void,
          sessionRename: () => Effect.void,
          sessionSteering: () => Effect.void,
          sessionUnarchive: () => Effect.void,
          handle: { exitCode: Deferred.await(exit), pid: 1, stderr: undefined },
        };
      }),
      () =>
        Effect.sync(() => {
          control.closed += 1;
        }),
    ),
}));
vi.mock('./acpLaunchCommand.ts', () => ({ makeAcpLaunchCommand: () => Effect.succeed({}) }));
vi.mock('./configProbe.ts', async importOriginal => ({
  ...(await importOriginal<object>()),
  runConfigProbe: () => {
    control.probeCalls += 1;
    return control.probe;
  },
  runAuthProbe: () => {
    control.authProbeCalls += 1;
    return control.authProbe;
  },
  runFullConfigProbe: () => control.fullProbe,
}));

const { probeFreshConfigOptionIndex, runBackendHarness } = await import('./backendHarness.ts');

const makeHandlers = (events: string[], cached: boolean): BackendHarnessCallbacks => ({
  hasConfigOptionIndex: () => cached,
  mcp: stubMcpSessions,
  onConfigIndexEvent: () => undefined,
  onConfigOptionIndexPublish: () => {
    events.push('index');
  },
  onConnectionLost: () => {
    events.push('lost');
  },
  onElicitationCreate: () => undefined,
  onInitializeResult: () => undefined,
  onPermissionRequest: () => undefined,
  onPhase: (phase: AcpBootstrapPhase) => {
    events.push(phase);
  },
  onRpcMessage: () => undefined,
  onSessionUpdate: () => undefined,
});

const LT = 'claude-agent-acp' as const;
const listPayload = { cwd: '/w' };

const run = (events: string[], cached: boolean) =>
  Effect.forkChild(Effect.scoped(runBackendHarness(LT, makeHandlers(events, cached))) as Effect.Effect<void>);

describe('runBackendHarness', () => {
  it.effect('with a cached index: usable immediately, no probe, ready, and never lists sessions', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      let lists = 0;
      control.listGate = Effect.suspend(() => {
        lists += 1;
        return Effect.succeed({ sessions: [] });
      });
      control.probeCalls = 0;

      const fiber = yield* run(events, true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.include(events, 'usable');
      assert.include(events, 'ready');
      assert.strictEqual(lists, 0);
      assert.strictEqual(control.probeCalls, 0);
      assert.notInclude(events, 'index');
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect('without a cached index: probe publishes before usable', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      const probeGate = yield* Deferred.make<{ models: unknown[] }>();
      control.listGate = Effect.never;
      control.probe = Deferred.await(probeGate);
      control.probeCalls = 0;

      const fiber = yield* run(events, false);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.notInclude(events, 'usable');

      yield* Deferred.succeed(probeGate, { models: [] });
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.isBelow(events.indexOf('index'), events.indexOf('usable'));
      assert.strictEqual(control.probeCalls, 1);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect('a cold probe that always fails never reaches usable and exhausts retries', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      control.listGate = Effect.never;
      control.probe = Effect.fail(new Error('probe boom'));

      const fiber = yield* run(events, false);
      yield* TestClock.adjust('1 second');
      yield* TestClock.adjust('1 second');
      yield* TestClock.adjust('1 second');
      yield* Fiber.await(fiber);
      assert.deepStrictEqual(
        events.filter(event => event === 'lost' || event === 'error'),
        ['lost', 'error', 'lost', 'error', 'lost', 'error'],
      );
      assert.notInclude(events, 'usable');
    }),
  );

  it.effect(
    'interrupting a ready harness (Stop) reports Connection lost exactly once and unregisters the connection',
    () =>
      Effect.gen(function* () {
        const events: string[] = [];
        control.listGate = Effect.succeed({ sessions: [] });

        const fiber = yield* run(events, true);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        assert.include(events, 'ready');
        yield* listSessionsPage(LT, listPayload, undefined);

        yield* Fiber.interrupt(fiber);
        assert.deepStrictEqual(
          events.filter(event => event === 'lost' || event === 'error'),
          ['lost'],
        );
        const error = yield* Effect.flip(listSessionsPage(LT, listPayload, undefined));
        assert.instanceOf(error, BackendNotConnected);
      }),
  );

  it.effect('a ready child exit unregisters the connection and retries with a new child', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      control.listGate = Effect.succeed({ sessions: [] });
      const fiber = yield* run(events, true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.include(events, 'ready');
      const firstExit = control.exit!;
      yield* Deferred.succeed(firstExit, 1);
      yield* TestClock.adjust('0 millis');
      assert.deepStrictEqual(events.slice(-2), ['lost', 'error']);
      const error = yield* Effect.flip(listSessionsPage(LT, listPayload, undefined));
      assert.instanceOf(error, BackendNotConnected);

      yield* TestClock.adjust('1 second');
      assert.strictEqual(events.filter(event => event === 'ready').length, 2);
      assert.notStrictEqual(control.exit, firstExit);
      yield* listSessionsPage(LT, listPayload, undefined);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect('stops a post-ready crash loop and resets the retry budget after a stable connection', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      const fiber = yield* run(events, true);
      const uptimes = [0, 30_000, 0, 0];

      for (const [attempt, uptime] of uptimes.entries()) {
        yield* TestClock.adjust(uptime);
        assert.strictEqual(events.filter(event => event === 'ready').length, attempt + 1);
        yield* Deferred.succeed(control.exit!, 1);
        yield* TestClock.adjust('1 second');
      }

      assert.strictEqual(events.filter(event => event === 'ready').length, uptimes.length);
      assert.strictEqual(events.filter(event => event === 'lost').length, uptimes.length);
      yield* Fiber.await(fiber);
    }),
  );

  it.effect('retries exhausted leaves no connection registered', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      control.probe = Effect.fail(new Error('probe boom'));

      const fiber = yield* run(events, false);
      yield* TestClock.adjust('1 second');
      yield* TestClock.adjust('1 second');
      yield* Fiber.await(fiber);
      assert.strictEqual(events.filter(event => event === 'error').length, 3);
      const error = yield* Effect.flip(listSessionsPage(LT, listPayload, undefined));
      assert.instanceOf(error, BackendNotConnected);
    }),
  );

  describe('Antigravity warm cache', () => {
    const AGY = 'antigravity-acp' as const satisfies AgentLaunchTarget;
    const runAgy = (events: string[], failures: HarnessFailure[], hasConfigIndex = true) =>
      Effect.forkChild(
        Effect.scoped(
          runBackendHarness(AGY, {
            ...makeHandlers(events, hasConfigIndex),
            onPhase: (phase: AcpBootstrapPhase, failure?: HarnessFailure) => {
              events.push(phase);
              if (failure !== undefined) {
                failures.push(failure);
              }
            },
          }),
        ) as Effect.Effect<void>,
      );

    it.effect('signed out: initialize succeeds but the warm auth check surfaces NotSignedIn, never ready', () =>
      Effect.gen(function* () {
        const events: string[] = [];
        const failures: HarnessFailure[] = [];
        let lists = 0;
        control.initializeResult = { agentCapabilities: { sessionCapabilities: { list: {} } } };
        control.listGate = Effect.suspend(() => {
          lists += 1;
          return Effect.fail(makeAcpError(-32000, 'Authentication required'));
        });
        control.probeCalls = 0;
        control.newRequests = [];

        const fiber = yield* runAgy(events, failures);
        yield* Fiber.await(fiber);
        control.initializeResult = {};
        assert.notInclude(events, 'ready');
        assert.notInclude(events, 'usable');
        assert.strictEqual(lists, 1);
        assert.strictEqual(control.probeCalls, 0);
        assert.deepStrictEqual(control.newRequests, []);
        assert.strictEqual(failures.length, 1);
        assert.strictEqual(failures[0]._tag, 'NotSignedIn');
        assert.include(failures[0].message, 'agy acp --login');
      }),
    );

    it.effect('cold cache: a typed auth_required from the Config probe surfaces NotSignedIn, never usable', () =>
      Effect.gen(function* () {
        const events: string[] = [];
        const failures: HarnessFailure[] = [];
        control.initializeResult = {};
        control.listGate = Effect.never;
        control.probe = Effect.fail(makeAcpError(-32000, 'Authentication required'));
        control.probeCalls = 0;

        const fiber = yield* runAgy(events, failures, false);
        yield* Fiber.await(fiber);
        assert.notInclude(events, 'usable');
        assert.notInclude(events, 'ready');
        assert.strictEqual(control.probeCalls, 1);
        assert.strictEqual(failures.length, 1);
        assert.strictEqual(failures[0]._tag, 'NotSignedIn');
        assert.include(failures[0].message, 'agy acp --login');
      }),
    );

    it.effect('signed in: one read-only list, no probe session, cached index kept, ready', () =>
      Effect.gen(function* () {
        const events: string[] = [];
        let lists = 0;
        control.initializeResult = { agentCapabilities: { sessionCapabilities: { list: {} } } };
        control.listGate = Effect.suspend(() => {
          lists += 1;
          return Effect.succeed({ sessions: [] });
        });
        control.probeCalls = 0;

        const fiber = yield* runAgy(events, []);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        control.initializeResult = {};
        assert.include(events, 'ready');
        assert.strictEqual(lists, 1);
        assert.strictEqual(control.probeCalls, 0);
        assert.notInclude(events, 'index');
        yield* Fiber.interrupt(fiber);
      }),
    );

    it.effect('without an advertised session/list the warm check falls back to a discarded auth-only probe', () =>
      Effect.gen(function* () {
        const events: string[] = [];
        control.initializeResult = {};
        control.listGate = Effect.never;
        // The auth probe needs no model row, so a probe response without one still reports ready.
        control.authProbe = Effect.void;
        control.probeCalls = 0;
        control.authProbeCalls = 0;

        const fiber = yield* runAgy(events, []);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        assert.include(events, 'ready');
        assert.strictEqual(control.authProbeCalls, 1);
        assert.strictEqual(control.probeCalls, 0);
        assert.notInclude(events, 'index');
        yield* Fiber.interrupt(fiber);
      }),
    );
  });

  const newRequestAfterInitialize = (initializeResult: unknown) =>
    Effect.gen(function* () {
      const events: string[] = [];
      control.initializeResult = initializeResult;
      control.newRequests = [];
      control.listGate = Effect.never;
      const fiber = yield* run(events, true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.include(events, 'initialized');
      yield* createSession(LT, '/w', { additionalDirectories: ['/lib/a'] });
      yield* Fiber.interrupt(fiber);
      control.initializeResult = {};
      return control.newRequests[0] as Record<string, unknown>;
    });

  it.effect('an initialize result advertising sessionCapabilities.additionalDirectories puts them on session/new', () =>
    Effect.gen(function* () {
      const request = yield* newRequestAfterInitialize({
        agentCapabilities: { sessionCapabilities: { additionalDirectories: {} } },
      });
      assert.deepStrictEqual(request.additionalDirectories, ['/lib/a']);
    }),
  );

  it.effect('an initialize result without it leaves the key off session/new', () =>
    Effect.gen(function* () {
      const request = yield* newRequestAfterInitialize({ agentCapabilities: {} });
      assert.isFalse('additionalDirectories' in request);
    }),
  );
});

// The mocked launch command and connection need no Host services.
const probeFresh = () =>
  probeFreshConfigOptionIndex(LT) as unknown as Effect.Effect<{ readonly defaultModelId: string }, unknown>;

describe('probeFreshConfigOptionIndex', () => {
  it.effect('probes a separate process and kills it afterwards, leaving the live connection alone', () =>
    Effect.gen(function* () {
      const events: string[] = [];
      control.listGate = Effect.never;
      control.fullProbe = Effect.succeed({ byModel: {}, defaultModelId: 'a', unavailableModelIds: [] });
      control.spawns = 0;
      control.closed = 0;

      const live = yield* run(events, true);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.strictEqual(control.spawns, 1);

      const index = yield* probeFresh();
      assert.strictEqual(index.defaultModelId, 'a');
      assert.strictEqual(control.spawns, 2);
      assert.strictEqual(control.closed, 1);
      assert.notInclude(events, 'lost');

      control.fullProbe = Effect.fail(new Error('probe boom'));
      assert.isTrue((yield* Effect.exit(probeFresh()))._tag === 'Failure');
      assert.strictEqual(control.spawns, 3);
      assert.strictEqual(control.closed, 2);
      assert.notInclude(events, 'lost');
      yield* Fiber.interrupt(live);
    }),
  );
});
