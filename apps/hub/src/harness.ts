/**
 * The Agent Harness running in the Hub: its own `AtomRegistry`, Node host services rooted at the Hub's HOA home, the
 * shared Provider lifecycle and event fold, and orphan cleanup. Apps still run their own Harness, so nothing starts a
 * Provider here until a caller asks.
 */
import { NodeServices } from '@effect/platform-node';
import { OS } from '@lib/context-services';
import { OSLive } from '@lib/context-services-node';
import { readCommandCatalogCache, readConfigOptionIndexCache, readUserSettings } from '@lib/hoa-home';
import { toLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  backendDesiredStateAtom,
  commandCatalogAtom,
  configOptionIndexAtom,
} from '@lib/orchestration/harness/backendAtoms';
import { makeHarnessEventFold } from '@lib/orchestration/harness/harnessEventFold';
import type { HarnessServices } from '@lib/orchestration/harness/harnessServices';
import { committedHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  addCreatedSession,
  releaseSession,
  reviveSession,
  setSessionDraft,
} from '@lib/orchestration/harness/harnessStateTransitions';
import type { McpSessions } from '@lib/orchestration/harness/mcpSessions';
import { cancelPromptTurn, makePromptTurns } from '@lib/orchestration/harness/promptTurn';
import { awaitBackendUsable, makeProviderLifecycle } from '@lib/orchestration/harness/providerLifecycle';
import * as sessionRpc from '@lib/orchestration/harness/sessionRpc';
import { sessionHasLiveWork } from '@lib/orchestration/harness/subagent';
import type { SessionKey } from '@lib/orchestration/protocol';
import { Deferred, Effect, FiberSet, Layer, Schema } from 'effect';
import type { Duration, Scope } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

/** A Provider the User settings disable is never started. */
export class ProviderDisabled extends Schema.TaggedError<ProviderDisabled>()('ProviderDisabled', {
  message: Schema.String,
}) {}

export type SessionRef = { readonly launchTarget: AgentLaunchTarget; readonly sessionId: string };

/** Inert until the Session commands wire production MCP routing: no servers are injected, nothing to revoke. */
const noMcpSessions: McpSessions = {
  begin: () => Effect.succeed({ abandon: Effect.void, bind: () => Effect.void, params: { mcpServers: [] } }),
  revokeLaunchTarget: () => Effect.void,
  revokeSession: () => Effect.void,
};

export type HubHarnessOptions = {
  /** The Hub's resolved HOA home: settings, Provider runtimes and caches are all read and written there. */
  readonly home: string;
  readonly mcp?: McpSessions;
  /** Bound on each agent call of orphan cleanup. */
  readonly closeTimeout?: Duration.Input;
};

/** One entry per Session, whatever its launch target; the same text on both sides of a comparison. */
export const sessionKey = ({ launchTarget, sessionId }: SessionKey): string =>
  JSON.stringify([launchTarget, sessionId]);

export const makeHubHarness = Effect.fnUntraced(function* (
  options: HubHarnessOptions,
): Effect.fn.Return<HubHarness, never, Scope.Scope> {
  const mcp = options.mcp ?? noMcpSessions;
  const closeTimeout = options.closeTimeout ?? '10 seconds';
  const registry = AtomRegistry.make();
  // Registered before the fibers: finalizers run in reverse, so Providers stop before their registry goes.
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      registry.dispose();
    }),
  );
  /** `HOA_HOME` pins every home lookup to the Hub's own, whatever the build flags of the bundled libraries say. */
  const os = Layer.effect(
    OS,
    Effect.map(OS, host => ({ ...host, env: () => ({ ...host.env(), HOA_HOME: options.home }) })),
  ).pipe(Layer.provide(OSLive));
  const services = yield* Layer.build(Layer.mergeAll(NodeServices.layer, os));
  const fibers = yield* FiberSet.make();
  const fork = yield* FiberSet.runtime(fibers)<HarnessServices>().pipe(Effect.provide(services));
  const run = <A, E>(effect: Effect.Effect<A, E, HarnessServices>) => Effect.provide(effect, services);

  const { backendHarnessAtom } = makeProviderLifecycle({
    hostRunFork: effect => fork(effect),
    makeCallbacks: launchTarget =>
      makeHarnessEventFold({
        hooks: {
          mcp,
          onConfigOptionIndexPublished: () => undefined,
          onConnectionLost: () => undefined,
          onModelsAdded: () => undefined,
          onPending: () => Effect.void,
          onUsable: () => Effect.void,
        },
        launchTarget,
        registry,
        runFork: effect => {
          fork(effect);
        },
      }),
    onStopped: () => undefined,
  });

  const { sendPromptTurn } = makePromptTurns({
    onAccepted: () => Effect.void,
    onEnded: () => Effect.void,
    onSteered: () => Effect.void,
    onTurnEndAttention: () => Effect.void,
  });

  /** Sessions whose agent-side close is still under way; reviving one waits for it. */
  const closing = new Map<string, Deferred.Deferred<undefined>>();
  /** Spawned subagent Session → parent Session, possibly on another launch target. One tree lives and dies together. */
  const parents = new Map<string, SessionKey & { readonly child: SessionRef }>();

  const isSpawnedChildOf = (ref: SessionKey, child: SessionKey) => {
    const parent = parents.get(sessionKey(child));
    return parent !== undefined && sessionKey(parent) === sessionKey(ref);
  };

  /** The Session at the top of `ref`'s tree: up the Spawned links and the native Subagent parents. */
  const rootOf = (ref: SessionKey): SessionKey => {
    const seen = new Set<string>();
    let current = ref;
    while (!seen.has(sessionKey(current))) {
      seen.add(sessionKey(current));
      const spawned = parents.get(sessionKey(current));
      const native =
        spawned ??
        (() => {
          const snapshot = committedHarnessSnapshot(registry, current.launchTarget as AgentLaunchTarget);
          return snapshot.subagents[current.sessionId] === undefined
            ? undefined
            : {
                launchTarget: current.launchTarget,
                sessionId: snapshot.subagents[current.sessionId].parentSessionId,
              };
        })();
      if (native === undefined) break;
      current = { launchTarget: native.launchTarget, sessionId: native.sessionId };
    }
    return current;
  };

  /** Release one Session: settle and drop its state at once, then cancel and close it on the agent, each once. */
  const release = Effect.fnUntraced(function* (ref: SessionRef) {
    const { launchTarget, sessionId } = ref;
    const snapshot = committedHarnessSnapshot(registry, launchTarget);
    const session = snapshot.sessions[sessionId];
    if (session === undefined) return;
    const done = Deferred.makeUnsafe<undefined>();
    closing.set(sessionKey(ref), done);
    const live = session.pendingClientRequest === 'prompt' || sessionHasLiveWork(snapshot, session);
    // One write: the writer cancels every Pending interaction and ignores whatever arrives for the Session later.
    updateHarnessSnapshot(registry, launchTarget, current => releaseSession(current, sessionId));
    const attempt = <A, E>(effect: Effect.Effect<A, E>) => effect.pipe(Effect.timeout(closeTimeout), Effect.ignore);
    yield* Effect.gen(function* () {
      if (live) yield* attempt(sessionRpc.cancelSession(launchTarget, sessionId));
      // `closeSession` revokes the MCP credential before it calls the agent.
      yield* snapshot.agentCapabilities.sessionClose
        ? attempt(sessionRpc.closeSession(launchTarget, sessionId))
        : mcp.revokeSession(launchTarget, sessionId);
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          closing.delete(sessionKey(ref));
          return Deferred.succeed(done, undefined);
        }),
      ),
    );
  });

  return {
    registry,
    rootOf,

    /** Cross-Provider half of the tree contract: `child` shares its parent's attachments and lifetime. */
    linkSubagent: (child: SessionRef, parent: SessionRef): void => {
      parents.set(sessionKey(child), { ...parent, child });
    },

    /** Orphan cleanup of a whole tree. Sessions on the same Providers outside it keep running. */
    releaseTree: (root: SessionKey): Effect.Effect<void> =>
      Effect.suspend(() => {
        const members: SessionRef[] = [root as SessionRef];
        for (let index = 0; index < members.length; index += 1) {
          for (const { child } of parents.values()) {
            if (isSpawnedChildOf(members[index], child) && !members.includes(child)) members.push(child);
          }
        }
        return Effect.forEach(members, release, { concurrency: 'unbounded', discard: true });
      }),

    /** Let a released Session be opened again, after its close attempt settled or timed out. */
    revive: (ref: SessionRef): Effect.Effect<void> =>
      Effect.suspend(() => {
        const pending = closing.get(sessionKey(ref));
        return pending === undefined ? Effect.void : Deferred.await(pending);
      }).pipe(
        Effect.andThen(
          Effect.sync(() => {
            updateHarnessSnapshot(registry, ref.launchTarget, current => reviveSession(current, ref.sessionId));
          }),
        ),
      ),

    /** Read settings and caches from the Hub's home, then start the Provider and wait until it is usable. */
    startProvider: (launchTarget: AgentLaunchTarget) =>
      run(
        Effect.gen(function* () {
          const settings = yield* readUserSettings();
          if (settings.providerEnabled?.[toLaunchTarget(launchTarget)] === false) {
            return yield* new ProviderDisabled({ message: `${launchTarget} is disabled in settings.` });
          }
          const index = yield* readConfigOptionIndexCache(toLaunchTarget(launchTarget));
          if (index._tag === 'Some') registry.set(configOptionIndexAtom(launchTarget), index.value);
          const catalog = yield* readCommandCatalogCache(toLaunchTarget(launchTarget));
          if (catalog._tag === 'Some') registry.set(commandCatalogAtom(launchTarget), catalog.value);
          registry.set(backendDesiredStateAtom(launchTarget), 'running');
          registry.mount(backendHarnessAtom(launchTarget));
          yield* awaitBackendUsable(registry, launchTarget);
        }),
      ),

    createSession: (launchTarget: AgentLaunchTarget, cwd: string) =>
      run(
        Effect.gen(function* () {
          const created = yield* sessionRpc.createSession(launchTarget, cwd);
          updateHarnessSnapshot(registry, launchTarget, current => addCreatedSession(current, created));
          return created.result.sessionId;
        }),
      ),

    prompt: (ref: SessionRef, text: string) => run(sendPromptTurn(registry, { ...ref, text })),

    cancel: (ref: SessionRef) => run(cancelPromptTurn(registry, ref)),

    setDraft: ({ launchTarget, sessionId }: SessionRef, text: string): void => {
      updateHarnessSnapshot(registry, launchTarget, current =>
        setSessionDraft(current, sessionId, { attachments: [], text }),
      );
    },
  };
});

export type HubHarness = {
  readonly cancel: (ref: SessionRef) => Effect.Effect<boolean, unknown>;
  readonly createSession: (launchTarget: AgentLaunchTarget, cwd: string) => Effect.Effect<string, unknown>;
  readonly linkSubagent: (child: SessionRef, parent: SessionRef) => void;
  readonly prompt: (ref: SessionRef, text: string) => Effect.Effect<unknown, unknown>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly releaseTree: (root: SessionKey) => Effect.Effect<void>;
  readonly revive: (ref: SessionRef) => Effect.Effect<void>;
  readonly rootOf: (ref: SessionKey) => SessionKey;
  readonly setDraft: (ref: SessionRef, text: string) => void;
  readonly startProvider: (launchTarget: AgentLaunchTarget) => Effect.Effect<void, unknown>;
};
