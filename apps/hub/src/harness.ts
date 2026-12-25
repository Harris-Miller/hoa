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
import { rootAncestor } from '@lib/orchestration/harness/ancestry';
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
import {
  canCancelSubagent,
  descendantSubagents,
  isWorking,
  sessionHasLiveWork,
} from '@lib/orchestration/harness/subagent';
import { sessionKey } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { Deferred, Effect, FiberSet, Layer, Schema } from 'effect';
import type { Duration, Scope } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { quietProviderStderr } from './providerSpawner.ts';

/** A Provider the User settings disable is never started. */
export class ProviderDisabled extends Schema.TaggedError<ProviderDisabled>()('ProviderDisabled', {
  message: Schema.String,
}) {}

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
  const services = yield* Layer.build(
    Layer.mergeAll(quietProviderStderr.pipe(Layer.provideMerge(NodeServices.layer)), os),
  );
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
  const parents = new Map<string, { readonly child: SessionKey; readonly parent: SessionKey }>();

  const subagentsOf = (launchTarget: AgentLaunchTarget) => committedHarnessSnapshot(registry, launchTarget).subagents;

  /** The Session at the top of `ref`'s tree: up the Spawned links and the native Subagent parents. */
  const rootOf = (ref: SessionKey): SessionKey => {
    const refs = new Map([[sessionKey(ref), ref]]);
    const top = rootAncestor(key => {
      const current = refs.get(key)!;
      const nativeParent = subagentsOf(current.launchTarget)[current.sessionId]?.parentSessionId;
      const parent =
        parents.get(key)?.parent ??
        (nativeParent === undefined ? undefined : { launchTarget: current.launchTarget, sessionId: nativeParent });
      if (parent === undefined) return undefined;
      refs.set(sessionKey(parent), parent);
      return sessionKey(parent);
    }, sessionKey(ref));
    return refs.get(top)!;
  };

  /** `root` and everything below it, through native Subagent parents and Spawned links in any mix. */
  const treeOf = (root: SessionKey): readonly SessionKey[] => {
    const members = new Map([[sessionKey(root), root]]);
    // A Map iterates over what is added while it is being walked.
    for (const [key, { launchTarget, sessionId }] of members) {
      const native = descendantSubagents(subagentsOf(launchTarget), sessionId).map(child => ({
        launchTarget,
        sessionId: child.sessionId,
      }));
      const spawned = [...parents.values()].filter(link => sessionKey(link.parent) === key).map(link => link.child);
      for (const member of [...native, ...spawned]) members.set(sessionKey(member), member);
    }
    return [...members.values()];
  };

  /** Whether it succeeded in time. */
  const attempt = <A, E>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.timeout(closeTimeout),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  /**
   * Release Sessions: settle and drop their state at once, then cancel and close each on the agent, once. Everything is
   * read before anything is written: releasing a parent also drops the entries of its subagents.
   */
  const release = (refs: readonly SessionKey[]) => {
    const loaded = refs.flatMap(ref => {
      const snapshot = committedHarnessSnapshot(registry, ref.launchTarget);
      const session = snapshot.sessions[ref.sessionId];
      if (session === undefined) return [];
      const live = sessionHasLiveWork(snapshot, session);
      // Read now: releasing the parent drops them.
      const background = descendantSubagents(snapshot.subagents, ref.sessionId).filter(
        child => child.kind === 'native' && isWorking(child) && canCancelSubagent(child),
      );
      return [{ background, canClose: snapshot.agentCapabilities.sessionClose, live, ref }];
    });
    const closes = loaded.map(({ background, canClose, live, ref }) => {
      const { launchTarget, sessionId } = ref;
      const done = Deferred.makeUnsafe<undefined>();
      closing.set(sessionKey(ref), done);
      // One write: the writer cancels every Pending interaction and ignores whatever arrives for the Session later.
      updateHarnessSnapshot(registry, launchTarget, current => releaseSession(current, sessionId));
      return Effect.gen(function* () {
        if (live) yield* attempt(sessionRpc.cancelSession(launchTarget, sessionId));
        // `closeSession` revokes the MCP credential before it calls the agent.
        let closed = false;
        if (canClose) closed = yield* attempt(sessionRpc.closeSession(launchTarget, sessionId));
        else yield* mcp.revokeSession(launchTarget, sessionId);
        // A close takes native background work with it; without one, cancel each child that grants it.
        if (!closed) {
          yield* Effect.forEach(background, child => attempt(sessionRpc.cancelSession(launchTarget, child.sessionId)), {
            concurrency: 'unbounded',
            discard: true,
          });
        }
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            closing.delete(sessionKey(ref));
            return Deferred.succeed(done, undefined);
          }),
        ),
      );
    });
    return Effect.all(closes, { concurrency: 'unbounded', discard: true });
  };

  return {
    registry,
    rootOf,

    /** Cross-Provider half of the tree contract: `child` shares its parent's attachments and lifetime. */
    linkSubagent: (child: SessionKey, parent: SessionKey): void => {
      parents.set(sessionKey(child), { child, parent });
    },

    /** Orphan cleanup of a whole tree. Sessions on the same Providers outside it keep running. */
    releaseTree: (root: SessionKey): Effect.Effect<void> => Effect.suspend(() => release(treeOf(root))),

    /** Let a released Session be opened again, after its close attempt settled or timed out. */
    revive: (ref: SessionKey): Effect.Effect<void> =>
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

    prompt: (ref: SessionKey, text: string) => run(sendPromptTurn(registry, { ...ref, text })),

    cancel: (ref: SessionKey) => run(cancelPromptTurn(registry, ref)),

    setDraft: ({ launchTarget, sessionId }: SessionKey, text: string): void => {
      updateHarnessSnapshot(registry, launchTarget, current =>
        setSessionDraft(current, sessionId, { attachments: [], text }),
      );
    },
  };
});

export type HubHarness = {
  readonly cancel: (ref: SessionKey) => Effect.Effect<boolean, unknown>;
  readonly createSession: (launchTarget: AgentLaunchTarget, cwd: string) => Effect.Effect<string, unknown>;
  readonly linkSubagent: (child: SessionKey, parent: SessionKey) => void;
  readonly prompt: (ref: SessionKey, text: string) => Effect.Effect<unknown, unknown>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly releaseTree: (root: SessionKey) => Effect.Effect<void>;
  readonly revive: (ref: SessionKey) => Effect.Effect<void>;
  readonly rootOf: (ref: SessionKey) => SessionKey;
  readonly setDraft: (ref: SessionKey, text: string) => void;
  readonly startProvider: (launchTarget: AgentLaunchTarget) => Effect.Effect<void, unknown>;
};
