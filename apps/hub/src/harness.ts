import { NodeServices } from '@effect/platform-node';
import { AtomicFile, OS } from '@lib/context-services';
import { OSLive } from '@lib/context-services-node';
import type { ProviderDistribution } from '@lib/hoa-home';
import {
  normalizeProjectDirectories,
  readCommandCatalogCache,
  readConfigOptionIndexCache,
  readWorkspaceFolders,
} from '@lib/hoa-home';
import {
  isSessionActiveOrActivating,
  isUsablePhase,
  touchHistoryUpdatedAt,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import type {
  BackendHarnessSnapshot,
  NormalizedSessionInfo,
  SharedComposerDraft,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import {
  ALL_AGENT_LAUNCH_TARGETS,
  MOUNTED_AGENT_LAUNCH_TARGETS,
  toLaunchTarget,
} from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { rootAncestor } from '@lib/orchestration/harness/ancestry';
import {
  backendDesiredStateAtom,
  commandCatalogAtom,
  configOptionIndexAtom,
} from '@lib/orchestration/harness/backendAtoms';
import { probeFreshConfigOptionIndex } from '@lib/orchestration/harness/backendHarness';
import { closeOnAgent } from '@lib/orchestration/harness/closeOnAgent';
import type { ComposerImageAttachment } from '@lib/orchestration/harness/composerImageAttachment';
import {
  composerImageAttachmentFromPath,
  IMAGE_ATTACH_MAX_BYTES_PER,
  ImageAttachmentRejected,
} from '@lib/orchestration/harness/composerImageAttachment';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import { findExecutableOnPath } from '@lib/orchestration/harness/findExecutableOnPath';
import type { ForkPoint } from '@lib/orchestration/harness/forkPoint';
import { effectiveSeedText, effectiveSourceGuidance } from '@lib/orchestration/harness/handoffMode';
import type { HandoffMode } from '@lib/orchestration/harness/handoffMode';
import { makeHarnessEventFold } from '@lib/orchestration/harness/harnessEventFold';
import type { HarnessServices } from '@lib/orchestration/harness/harnessServices';
import {
  backendHarnessSnapshotAtom,
  committedHarnessSnapshot,
  updateHarnessSnapshot,
} from '@lib/orchestration/harness/harnessSnapshot';
import {
  addCreatedSession,
  bindSession,
  dropSession,
  dropSessionEntry,
  endSessionClose,
  markSessionInactive,
  releaseSession,
  reviveSession,
  setSessionDraft,
  upsertIntoSnapshot,
} from '@lib/orchestration/harness/harnessStateTransitions';
import { withArchived } from '@lib/orchestration/harness/historyEntry';
import { runKeepAwake } from '@lib/orchestration/harness/keepAwake';
import { listSessionsPayload } from '@lib/orchestration/harness/listSessionPages';
import type { McpSessions } from '@lib/orchestration/harness/mcpSessions';
import { EMPTY_MODEL_PICKER_PREFS } from '@lib/orchestration/harness/modelPickerPrefs';
import type { PromptTurnInput, PromptTurnResult } from '@lib/orchestration/harness/promptTurn';
import { cancelPromptTurn, makePromptTurns } from '@lib/orchestration/harness/promptTurn';
import {
  awaitBackendUsable,
  BackendRestartFailed,
  makeProviderLifecycle,
} from '@lib/orchestration/harness/providerLifecycle';
import {
  activateDownloadedRuntime,
  deactivateRuntime,
  downloadProviderRuntime,
  isManagedProvider,
  purgeAllRuntimes,
  purgeSupersededRuntimes,
  readProviderRuntimeInfo,
  readRuntimeSnapshot,
  resolveLatestRuntime,
  runStartupRuntimeCleanup,
} from '@lib/orchestration/harness/providerRuntime';
import {
  applySessionConfigValues,
  configureNewSession,
  setSessionConfigOption,
} from '@lib/orchestration/harness/sessionConfigChange';
import type { NewSessionConfigResult } from '@lib/orchestration/harness/sessionConfigChange';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
/**
 * The Agent Harness running in the Hub: its own `AtomRegistry`, Node host services rooted at the Hub's HOA home, the
 * shared Provider lifecycle and event fold, and orphan cleanup. Startup prepares settings, then starts enabled Providers.
 */
import {
  DirectoryEditRefused,
  normalizeSessionDirectories,
  omitSessionDirectories,
  reloadSessionDirectories,
  resolveSessionDirectories,
  sameDirectories,
} from '@lib/orchestration/harness/sessionDirectories';
import {
  beginSessionDelete,
  effectiveCwdOf,
  honorsReopenCwd,
  makeSessionLifecycle,
} from '@lib/orchestration/harness/sessionLifecycle';
import { historyEntryFromNew } from '@lib/orchestration/harness/sessionMaterialize';
import * as sessionRpc from '@lib/orchestration/harness/sessionRpc';
import { renameSession, rewindSession, unarchiveSession } from '@lib/orchestration/harness/sessionVerbs';
import {
  canCancelSubagent,
  descendantSubagents,
  isWorking,
  sessionHasLiveWork,
} from '@lib/orchestration/harness/subagent';
import { sessionKey } from '@lib/orchestration/protocol';
import type { ProviderCommand, SessionKey, StoreProject } from '@lib/orchestration/protocol';
import { sessionAttributes } from '@lib/orchestration/telemetryKeys';
import {
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Layer,
  Option,
  Redacted,
  Schema,
  Semaphore,
} from 'effect';
import type { Duration, Scope } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { Atom, AtomRegistry } from 'effect/reactivity';

import { quietProviderStderr } from './providerSpawner.ts';
import { makeHubSettings } from './settings.ts';
import type { HubSettings } from './settings.ts';
import { providerRequirementsAtom } from './sync/projections.ts';

/** A Provider the User settings disable is never started. */
export class ProviderDisabled extends Schema.TaggedError<ProviderDisabled>()('ProviderDisabled', {
  message: Schema.String,
}) {}

class EmptySessionBlocksRescan extends Schema.TaggedError<EmptySessionBlocksRescan>()('EmptySessionBlocksRescan', {}) {}

class UnsupportedProviderJob extends Schema.TaggedError<UnsupportedProviderJob>()('UnsupportedProviderJob', {
  launchTarget: Schema.Literals(ALL_AGENT_LAUNCH_TARGETS),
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
  readonly onTurnEnd?: (
    ref: SessionKey,
    stopReason: Extract<PromptTurnResult, { _tag: 'Ended' }>['stopReason'],
  ) => void;
  readonly onPromptAccepted?: (ref: SessionKey, configValues: ConfigOptionValues) => Effect.Effect<void>;
  readonly findProject?: (projectId: string) => Effect.Effect<StoreProject | undefined>;
  readonly onPending?: (ref: SessionKey, kind: 'elicitation' | 'permission') => void;
  /** Bound on each agent call of orphan cleanup. */
  readonly closeTimeout?: Duration.Input;
  readonly keepAwake?: boolean;
  readonly deferSettingsLoad?: boolean;
};

class SessionReopenCancelled extends Schema.TaggedError<SessionReopenCancelled>()('SessionReopenCancelled', {}) {}

export const makeHubHarness = Effect.fnUntraced(function* (
  options: HubHarnessOptions,
): Effect.fn.Return<HubHarness, never, Scope.Scope> {
  const mcp = options.mcp ?? noMcpSessions;
  const closeTimeout = options.closeTimeout ?? '10 seconds';
  const registry = AtomRegistry.make();
  const archived = new Map<
    string,
    {
      readonly ref: SessionKey;
      readonly live: boolean;
      readonly connection: BackendHarnessSnapshot['initializeResult'];
    }
  >();
  const connectionLostListeners = new Set<(launchTarget: AgentLaunchTarget) => void>();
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
  const atomicFs = Context.get(services, FileSystem);
  const atomicPath = Context.get(services, Path);
  const replaceFileString: AtomicFile['replaceFileString'] = (destination, content) =>
    Effect.scoped(
      Effect.gen(function* () {
        const staging = yield* Effect.acquireRelease(
          atomicFs.makeTempDirectory({ directory: atomicPath.dirname(destination) }),
          directory => atomicFs.remove(directory, { recursive: true, force: true }).pipe(Effect.ignore),
        );
        const temp = atomicPath.join(staging, atomicPath.basename(destination));
        yield* atomicFs.writeFileString(temp, content, { mode: 0o600 });
        yield* atomicFs.rename(temp, destination);
      }),
    );
  const providerServices = Context.add(services, AtomicFile, { replaceFileString });
  const fibers = yield* FiberSet.make();
  const fork = yield* FiberSet.runtime(fibers)<HarnessServices>().pipe(Effect.provide(providerServices));
  const run = <A, E>(effect: Effect.Effect<A, E, AtomicFile | HarnessServices>) =>
    Effect.provide(effect, providerServices);

  const settings = yield* makeHubSettings(replaceFileString).pipe(Effect.provide(services));
  if (options.deferSettingsLoad !== true) yield* settings.load.pipe(Effect.ignore);
  if (options.keepAwake !== false) {
    const enabled = Atom.make(settings.current().keepAwakeEnabled !== false).pipe(Atom.keepAlive);
    const unsubscribe = settings.subscribe(snapshot => {
      registry.set(enabled, snapshot.settings.keepAwakeEnabled !== false);
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
    const input = Atom.make(get => ({
      enabled: get(enabled),
      snapshots: ALL_AGENT_LAUNCH_TARGETS.map(target => get(backendHarnessSnapshotAtom(target))),
    }));
    fork(runKeepAwake(AtomRegistry.toStream(registry, input)));
  }

  const { awaitBackendExit, backendHarnessAtom, startBackend, stopAndReconcile } = makeProviderLifecycle({
    hostRunFork: effect => fork(effect),
    makeCallbacks: launchTarget =>
      makeHarnessEventFold({
        hooks: {
          mcp,
          onConfigOptionIndexPublished: () => undefined,
          onConnectionLost: () => {
            for (const [key, entry] of archived) {
              if (entry.ref.launchTarget === launchTarget) archived.delete(key);
            }
            for (const listener of connectionLostListeners) listener(launchTarget);
          },
          onModelsAdded: () => undefined,
          onPending: (_snapshot, sessionId, kind) =>
            Effect.sync(() => options.onPending?.({ launchTarget, sessionId }, kind)),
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

  const { sendPromptTurn, steerPromptTurn } = makePromptTurns({
    onAccepted: () => Effect.void,
    beforeDispatch: (_, ref) => {
      const entry = committedHarnessSnapshot(registry, ref.launchTarget).sessionHistory.find(
        row => row.sessionId === ref.sessionId,
      );
      return entry?.configValues === undefined
        ? Effect.void
        : (options.onPromptAccepted?.(ref, entry.configValues) ?? Effect.void);
    },
    onEnded: () => Effect.void,
    onSteered: () => Effect.void,
    onTurnEndAttention: (_, ref, stopReason) => Effect.sync(() => options.onTurnEnd?.(ref, stopReason)),
  });

  /** Sessions whose agent-side close is still under way; reviving one waits for it. */
  const closing = new Map<string, Deferred.Deferred<undefined>>();
  const awaitClose = (ref: SessionKey) =>
    Effect.suspend(() => {
      const pending = closing.get(sessionKey(ref));
      return pending === undefined ? Effect.void : Deferred.await(pending);
    });
  const reopens = new Map<string, Set<Fiber.Fiber<unknown, unknown>>>();

  /** Run one Session's reopen independently of the Provider job or command that asked for it. */
  const withReopen = <A, E, R>(ref: SessionKey, work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const key = sessionKey(ref);
      const task = yield* Effect.forkChild(
        Effect.withFiber((fiber): Effect.Effect<A, E | SessionReopenCancelled, R> => {
          if (committedHarnessSnapshot(registry, ref.launchTarget).released?.has(ref.sessionId) === true) {
            return Effect.fail(new SessionReopenCancelled({}));
          }
          const pending = reopens.get(key) ?? new Set<Fiber.Fiber<unknown, unknown>>();
          pending.add(fiber);
          reopens.set(key, pending);
          return work.pipe(
            Effect.ensuring(
              Effect.sync(() => {
                pending.delete(fiber);
                if (pending.size === 0) reopens.delete(key);
              }),
            ),
          );
        }),
        { startImmediately: true },
      );
      const result = yield* Fiber.await(task);
      if (Exit.hasInterrupts(result)) return yield* new SessionReopenCancelled({});
      return yield* result;
    });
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
      const key = sessionKey(ref);
      if (closing.has(key)) return [];
      const retained = archived.get(key);
      archived.delete(key);
      const wasArchived = retained !== undefined && retained.connection === snapshot.initializeResult;
      const session = snapshot.sessions[ref.sessionId];
      const pending = [...(reopens.get(key) ?? [])];
      if (session === undefined && !wasArchived && pending.length === 0) return [];
      const live = session === undefined ? wasArchived && retained.live : sessionHasLiveWork(snapshot, session);
      // Read now: releasing the parent drops them.
      const background = descendantSubagents(snapshot.subagents, ref.sessionId).filter(
        child => child.kind === 'native' && isWorking(child) && canCancelSubagent(child),
      );
      const parent = parents.get(sessionKey(ref))?.parent;
      return [
        {
          background,
          canClose: (session !== undefined || wasArchived) && snapshot.agentCapabilities.sessionClose,
          live,
          parent,
          pending,
          ref,
        },
      ];
    });
    for (const ref of refs) parents.delete(sessionKey(ref));
    const closes = loaded.map(({ background, canClose, live, parent, pending, ref }) => {
      const { launchTarget, sessionId } = ref;
      const done = Deferred.makeUnsafe<undefined>();
      closing.set(sessionKey(ref), done);
      // One write: the writer cancels every Pending interaction and ignores whatever arrives for the Session later.
      updateHarnessSnapshot(registry, launchTarget, current => releaseSession(current, sessionId));
      const cleanup = Effect.gen(function* () {
        // A reopen may still be binding a credential or rolling back metadata. Finish it before revoking.
        yield* Fiber.interruptAll(pending);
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
      });
      const attributes = parent === undefined ? {} : sessionAttributes(launchTarget, sessionId, parent.sessionId);
      return cleanup.pipe(
        Effect.annotateSpans(attributes),
        Effect.annotateLogs(attributes),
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

  const mounted = new Set<AgentLaunchTarget>();
  const renames = Object.fromEntries(
    ALL_AGENT_LAUNCH_TARGETS.map(target => [target, Semaphore.makeUnsafe(1)]),
  ) as Record<AgentLaunchTarget, Semaphore.Semaphore>;
  const providerLocks = Object.fromEntries(
    ALL_AGENT_LAUNCH_TARGETS.map(target => [target, Semaphore.makeUnsafe(1)]),
  ) as Record<AgentLaunchTarget, Semaphore.Semaphore>;
  const enabled = (launchTarget: AgentLaunchTarget) =>
    settings.current().providerEnabled?.[toLaunchTarget(launchTarget)] !== false;

  const startProvider = Effect.fnUntraced(function* (launchTarget: AgentLaunchTarget, op?: 'enableProvider') {
    if (!enabled(launchTarget)) {
      return yield* new ProviderDisabled({ message: `${launchTarget} is disabled in settings.` });
    }
    const index = yield* readConfigOptionIndexCache(toLaunchTarget(launchTarget));
    if (index._tag === 'Some' && registry.get(configOptionIndexAtom(launchTarget)) === undefined) {
      registry.set(configOptionIndexAtom(launchTarget), index.value);
    }
    const catalog = yield* readCommandCatalogCache(toLaunchTarget(launchTarget));
    if (catalog._tag === 'Some' && registry.get(commandCatalogAtom(launchTarget)) === undefined) {
      registry.set(commandCatalogAtom(launchTarget), catalog.value);
    }
    startBackend(launchTarget, { registry });
    if (!mounted.has(launchTarget)) {
      mounted.add(launchTarget);
      registry.mount(backendHarnessAtom(launchTarget));
    }
    const usable = awaitBackendUsable(registry, launchTarget);
    yield* op === 'enableProvider'
      ? Effect.raceFirst(
          usable,
          awaitBackendExit(launchTarget).pipe(
            Effect.andThen(Effect.fail(new BackendRestartFailed({ launchTarget, reason: 'Provider launch failed' }))),
          ),
        )
      : usable;
  });

  const lifecycle = makeSessionLifecycle({
    cancelPrompt: cancelPromptTurn,
    retainArchived: (ref, snapshot, session) => {
      // Archive drops the snapshot even on ACP refusal. Attachments still own cleanup of the agent Session.
      archived.set(sessionKey(ref), {
        connection: snapshot.initializeResult,
        live: sessionHasLiveWork(snapshot, session),
        ref,
      });
    },
    clearSelection: () => Effect.void,
    endSpawnedChildren: (_, ref) => Effect.suspend(() => release(treeOf(ref).slice(1))),
    loadFolder: (_, { cwd, launchTarget, pinnedCwd, projectId }) =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem;
          const unavailable = { _tag: 'Unavailable', message: 'The Session folder is unavailable.' } as const;
          const folderState = (path: string) =>
            fs.stat(path).pipe(
              Effect.map(info => (info.type === 'Directory' ? ('directory' as const) : ('missing' as const))),
              Effect.catch(error =>
                Effect.succeed(error.reason._tag === 'NotFound' ? ('missing' as const) : ('inaccessible' as const)),
              ),
            );
          if (pinnedCwd !== undefined) {
            if (!honorsReopenCwd(launchTarget) || (yield* folderState(pinnedCwd)) === 'missing') return unavailable;
            return { _tag: 'Load', cwd: pinnedCwd } as const;
          }
          if ((yield* folderState(cwd)) !== 'missing') return { _tag: 'Load', cwd } as const;
          const project =
            projectId === undefined ? undefined : yield* options.findProject?.(projectId) ?? Effect.succeed(undefined);
          const folder =
            project?.workspaceFile == null
              ? project?.cwd
              : yield* readWorkspaceFolders(project.workspaceFile).pipe(
                  Effect.map(folders => folders[0]),
                  Effect.orElseSucceed(() => undefined),
                );
          if (folder == null || (yield* folderState(folder)) === 'missing') return unavailable;
          return {
            _tag: 'Load',
            cwd: folder,
            failureMessage:
              'Reopening the Session from its Project folder failed. The Provider may require the original folder.',
          } as const;
        }),
      ),
    modelPickerPrefs: () => EMPTY_MODEL_PICKER_PREFS,
    requireAvailable: (_, launchTarget) =>
      run(
        Effect.gen(function* () {
          if (!enabled(launchTarget)) {
            return yield* new ProviderDisabled({ message: `${launchTarget} is disabled in settings.` });
          }
        }),
      ),
    select: () => Effect.void,
    trackSession: () => Effect.void,
    workspaceDirectories: (stored, cwd) => {
      const { workspaceFile } = stored;
      if (workspaceFile === undefined || cwd === undefined || stored.directoriesEdited === true) {
        return Effect.succeed(stored);
      }
      return run(
        readWorkspaceFolders(workspaceFile).pipe(
          Effect.map(folders =>
            normalizeSessionDirectories({
              additionalDirectories: folders.filter(folder => folder !== cwd),
              workspaceFile,
            }),
          ),
          Effect.orElseSucceed(() => stored),
        ),
      );
    },
  });

  const reopen = (ref: SessionKey, historyEntry?: NormalizedSessionInfo) =>
    withReopen(
      ref,
      Effect.suspend(() => {
        if (historyEntry !== undefined) {
          updateHarnessSnapshot(registry, ref.launchTarget, current => upsertIntoSnapshot(current, { historyEntry }));
        }
        return lifecycle.reopenSession(registry, ref);
      }),
    );

  const applyDirectories = Effect.fnUntraced(function* (
    ref: SessionKey,
    directories: readonly string[],
    history: NormalizedSessionInfo | undefined,
  ) {
    const { launchTarget, sessionId } = ref;
    const snapshot = committedHarnessSnapshot(registry, launchTarget);
    const entry = history ?? snapshot.sessionHistory.find(row => row.sessionId === sessionId);
    if (entry === undefined) return undefined;
    const session = snapshot.sessions[sessionId];
    const wanted = normalizeProjectDirectories(entry.cwd, directories);
    if (sameDirectories(wanted, resolveSessionDirectories(session, entry).additionalDirectories)) return undefined;
    const active = session?.status === 'active';
    if (
      session !== undefined &&
      (session.pendingClientRequest !== undefined ||
        session.pendingCloses !== undefined ||
        sessionHasLiveWork(snapshot, session))
    ) {
      return yield* new DirectoryEditRefused({ reason: 'busy' });
    }

    const reload =
      active &&
      snapshot.agentCapabilities.sessionAdditionalDirectories &&
      (snapshot.agentCapabilities.sessionLoad ||
        (snapshot.agentCapabilities.sessionResume && session.transcript.items.length > 0));
    const { additionalDirectories: _previous, ...rest } = entry;
    const next = {
      ...rest,
      ...(wanted.length === 0 ? {} : { additionalDirectories: wanted }),
      directoriesEdited: true,
    } as const;
    const write = (row: NormalizedSessionInfo) => {
      updateHarnessSnapshot(registry, launchTarget, current => upsertIntoSnapshot(current, { historyEntry: row }));
    };
    if (!reload) {
      write(next);
      return wanted;
    }

    const inPlace = session.cwd === undefined ? {} : { liveCwd: session.cwd };
    if (inPlace.liveCwd !== undefined) {
      const fs = yield* FileSystem;
      const missing = yield* fs.stat(inPlace.liveCwd).pipe(
        Effect.map(info => info.type !== 'Directory'),
        Effect.catch(error => Effect.succeed(error.reason._tag === 'NotFound')),
      );
      if (missing) return yield* new DirectoryEditRefused({ reason: 'missing-folder' });
      const latest = committedHarnessSnapshot(registry, launchTarget);
      const live = latest.sessions[sessionId];
      if (
        live?.status !== 'active' ||
        live.cwd !== inPlace.liveCwd ||
        latest.initializeResult !== snapshot.initializeResult ||
        live.additionalDirectories !== session.additionalDirectories
      ) {
        return yield* new DirectoryEditRefused({ reason: 'session-changed' });
      }
      if (
        live.pendingClientRequest !== undefined ||
        live.pendingCloses !== undefined ||
        sessionHasLiveWork(latest, live)
      ) {
        return yield* new DirectoryEditRefused({ reason: 'busy' });
      }
    }
    const blocked = beginSessionDelete(registry, ref);
    if (blocked !== undefined) return yield* blocked;
    yield* closeOnAgent(snapshot.agentCapabilities, launchTarget, sessionId).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          updateHarnessSnapshot(registry, launchTarget, current => endSessionClose(current, sessionId));
        }),
      ),
    );
    return yield* withReopen(
      ref,
      reloadSessionDirectories(
        Effect.sync(() => {
          updateHarnessSnapshot(registry, launchTarget, current => {
            const inactive = markSessionInactive(current, sessionId);
            const live = inactive.sessions[sessionId];
            if (live === undefined) return inactive;
            const { additionalDirectories: _old, ...metadata } = live;
            return {
              ...inactive,
              sessions: {
                ...inactive.sessions,
                [sessionId]: {
                  ...metadata,
                  ...(wanted.length === 0 ? {} : { additionalDirectories: wanted }),
                  directoriesEdited: true,
                },
              },
            };
          });
          write(next);
          return wanted;
        }),
        lifecycle.reopenSession(registry, ref, inPlace),
        Effect.sync(() => {
          updateHarnessSnapshot(registry, launchTarget, current => {
            const { [sessionId]: _failed, ...sessions } = current.sessions;
            return { ...current, sessions };
          });
          write(entry);
        }),
      ),
    );
  });

  const restart = Effect.fnUntraced(function* (
    launchTarget: AgentLaunchTarget,
    selected: (ref: SessionKey) => boolean,
    isHeld: (ref: SessionKey) => boolean,
    onClosed: (ref: SessionKey) => void,
    trackedHistory: TrackedHistory,
    index?: Parameters<typeof sessionRpc.publishRescannedIndex>[1],
  ) {
    const { sessions, sessionHistory } = committedHarnessSnapshot(registry, launchTarget);
    const active = Object.entries(sessions)
      .filter(([, session]) => isSessionActiveOrActivating(session.status))
      .map(([sessionId]) => ({ launchTarget, sessionId }));
    const children = new Map<string, SessionKey>();
    for (const ref of active) {
      for (const child of treeOf(ref).slice(1)) children.set(sessionKey(child), child);
      if (parents.has(sessionKey(ref)) || !sessionHistory.some(row => row.sessionId === ref.sessionId)) {
        children.set(sessionKey(ref), ref);
      }
    }
    for (const ref of children.values()) onClosed(ref);
    const closeChildren = release([...children.values()]);
    yield* stopAndReconcile(launchTarget, { registry }).pipe(Effect.ensuring(closeChildren));
    if (!enabled(launchTarget)) return;
    yield* startProvider(launchTarget);
    if (index !== undefined) yield* sessionRpc.publishRescannedIndex(launchTarget, index);
    for (const ref of active) {
      if (!children.has(sessionKey(ref)) && (index !== undefined || selected(ref))) {
        const history = yield* trackedHistory(ref).pipe(Effect.option);
        if (isHeld(ref) && Option.isSome(history)) yield* reopen(ref, history.value).pipe(Effect.ignore);
      }
    }
  });

  const updates = new Map<AgentLaunchTarget, ProviderDistribution>();
  const refreshProviderRequirements = Effect.fnUntraced(function* (target: AgentLaunchTarget) {
    const info = yield* readProviderRuntimeInfo(target);
    registry.update(providerRequirementsAtom(target), prior => ({ ...prior, info }));
    return info;
  });

  const checkProviderUpdate = Effect.fnUntraced(function* (target: AgentLaunchTarget) {
    if (!isManagedProvider(target)) return yield* new UnsupportedProviderJob({ launchTarget: target });
    const state = providerRequirementsAtom(target);
    registry.update(state, prior => ({ ...prior, latest: { _tag: 'Checking' as const } }));
    const distribution = yield* resolveLatestRuntime(target).pipe(
      Effect.tapError(error =>
        Effect.sync(() => {
          registry.update(state, prior => ({ ...prior, latest: { _tag: 'Failed' as const, message: error.message } }));
        }),
      ),
    );
    const { document } = yield* refreshProviderRequirements(target);
    const installed =
      document._tag === 'Read' &&
      (document.snapshot.active === distribution.version ||
        document.snapshot.downloaded.includes(distribution.version));
    registry.update(state, prior => ({
      ...prior,
      latest: installed ? { _tag: 'UpToDate' as const } : { _tag: 'Available' as const, version: distribution.version },
    }));
    updates.set(target, distribution);
    return distribution;
  });

  const providerJob = Effect.fnUntraced(function* (
    launchTarget: AgentLaunchTarget,
    op: ProviderCommand['op'],
    selected: (ref: SessionKey) => boolean,
    isHeld: (ref: SessionKey) => boolean,
    onClosed: (ref: SessionKey) => void,
    trackedHistory: TrackedHistory,
    isCurrent: () => boolean,
  ) {
    switch (op) {
      case 'enableProvider':
      case 'disableProvider': {
        const enable = op === 'enableProvider';
        const saved = yield* settings.patch({ providerEnabled: { [toLaunchTarget(launchTarget)]: enable } }, isCurrent);
        if (saved !== 'ok') return saved === 'stale-socket' ? saved : ('failed' as const);
        if (enable) {
          yield* startProvider(launchTarget, op);
        } else {
          registry.set(backendDesiredStateAtom(launchTarget), 'stopped');
          yield* stopAndReconcile(launchTarget, { registry });
        }
        return;
      }
      case 'startProvider':
        yield* startProvider(launchTarget, 'enableProvider');
        return;
      case 'stopProvider':
        registry.set(backendDesiredStateAtom(launchTarget), 'stopped');
        yield* stopAndReconcile(launchTarget, { registry });
        return;
      case 'restartProvider':
      case 'recheckProvider':
        yield* restart(launchTarget, selected, isHeld, onClosed, trackedHistory);
        return;
      case 'rescanModels': {
        const index = yield* sessionRpc.probeConfigOptionIndex(launchTarget, probeFreshConfigOptionIndex(launchTarget));
        const previous = registry.get(configOptionIndexAtom(launchTarget));
        if (JSON.stringify(previous) === JSON.stringify(index)) return;
        const { sessions } = committedHarnessSnapshot(registry, launchTarget);
        if (
          Object.values(sessions).some(
            session => isSessionActiveOrActivating(session.status) && session.transcript.items.length === 0,
          )
        ) {
          return yield* new EmptySessionBlocksRescan({});
        }
        yield* restart(launchTarget, selected, isHeld, onClosed, trackedHistory, index);
        return;
      }
      case 'downloadProvider': {
        if (!isManagedProvider(launchTarget)) return yield* new UnsupportedProviderJob({ launchTarget });
        const distribution = updates.get(launchTarget) ?? (yield* checkProviderUpdate(launchTarget));
        registry.update(providerRequirementsAtom(launchTarget), prior => ({
          ...prior,
          job: { _tag: 'Downloading' as const, version: distribution.version },
        }));
        const downloaded = yield* downloadProviderRuntime(launchTarget, distribution);
        registry.update(providerRequirementsAtom(launchTarget), prior => ({
          ...prior,
          latest: { _tag: 'Idle' as const },
        }));
        updates.delete(launchTarget);
        if (downloaded.activated && enabled(launchTarget)) yield* startProvider(launchTarget);
        return;
      }
      case 'installProvider': {
        if (!isManagedProvider(launchTarget)) return yield* new UnsupportedProviderJob({ launchTarget });
        const runtime = yield* readRuntimeSnapshot(launchTarget);
        const version = runtime.downloaded.at(-1);
        if (version === undefined) return yield* new UnsupportedProviderJob({ launchTarget });
        registry.update(providerRequirementsAtom(launchTarget), prior => ({
          ...prior,
          job: { _tag: 'Installing' as const, version },
        }));
        yield* activateDownloadedRuntime(launchTarget, version);
        yield* restart(launchTarget, selected, isHeld, onClosed, trackedHistory);
        yield* purgeSupersededRuntimes(launchTarget);
        return;
      }
      case 'removeProvider':
        if (!isManagedProvider(launchTarget)) return yield* new UnsupportedProviderJob({ launchTarget });
        yield* deactivateRuntime(launchTarget);
        registry.set(backendDesiredStateAtom(launchTarget), 'stopped');
        yield* stopAndReconcile(launchTarget, { registry });
        yield* purgeAllRuntimes(launchTarget);
    }
  });

  const prepareAttachments = Effect.fnUntraced(function* (
    launchTarget: AgentLaunchTarget,
    refs: SharedComposerDraft['attachments'],
    inlines: ReadonlyMap<string, ComposerImageAttachment>,
  ) {
    const path = yield* Path;
    const { agentCapabilities } = committedHarnessSnapshot(registry, launchTarget);
    return yield* Effect.forEach(
      refs,
      Effect.fnUntraced(function* (ref) {
        if (ref.uri === undefined) {
          return (
            inlines.get(ref.id) ?? (yield* new ImageAttachmentRejected({ message: 'Inline attachment is unavailable' }))
          );
        }
        if (!path.isAbsolute(ref.uri)) {
          return yield* new ImageAttachmentRejected({ message: 'Expected an absolute image path' });
        }
        if (agentCapabilities.promptImage) {
          const fs = yield* FileSystem;
          const info = yield* fs
            .stat(ref.uri)
            .pipe(
              Effect.mapError(() => new ImageAttachmentRejected({ message: 'Could not read the path-backed image' })),
            );
          if (info.type !== 'File' || Number(info.size) > IMAGE_ATTACH_MAX_BYTES_PER) {
            return yield* new ImageAttachmentRejected({
              message: 'The image is not a regular file within the image limit',
            });
          }
          const image = yield* composerImageAttachmentFromPath(ref.uri, ref.mimeType);
          return { ...image, id: ref.id };
        }
        const uri = yield* path.toFileUrl(ref.uri);
        return { ...ref, byteLength: 0, previewDataUrl: '', uri: uri.href };
      }),
    );
  });

  return {
    registry,
    settings,
    rootOf,
    onConnectionLost: listener => {
      connectionLostListeners.add(listener);
      return () => {
        connectionLostListeners.delete(listener);
      };
    },
    activate: (ref, historyEntry) => run(reopen(ref, historyEntry)),
    importSession: (ref, candidate, canCommit) =>
      run(
        Effect.gen(function* () {
          let history: NormalizedSessionInfo | undefined;
          const result = yield* withReopen(
            ref,
            lifecycle.reopenSession(registry, ref, {
              candidate,
              forceLoad: true,
              provisional: true,
              commit: ({ cwd, directories }) => {
                if (!canCommit()) return false;
                const current = committedHarnessSnapshot(registry, ref.launchTarget);
                const replay = current.sessions[ref.sessionId]?.replayInfo;
                const row = withArchived(
                  {
                    ...omitSessionDirectories(candidate),
                    ...directories,
                    cwd,
                    sessionId: ref.sessionId,
                    ...(replay?.title === undefined ? {} : { title: replay.title }),
                  },
                  false,
                );
                [history] =
                  replay?.updatedAt === undefined
                    ? [row]
                    : touchHistoryUpdatedAt([row], ref.sessionId, replay.updatedAt);
                return {};
              },
            }),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                updateHarnessSnapshot(registry, ref.launchTarget, current =>
                  current.sessions[ref.sessionId]?.provisional === true
                    ? dropSessionEntry(current, ref.sessionId)
                    : current,
                );
              }),
            ),
          );
          return result._tag === 'Activated' ? history : undefined;
        }),
      ),
    listImports: (launchTarget, cwd, cursor) =>
      run(sessionRpc.listSessionsPage(launchTarget, listSessionsPayload(launchTarget, cwd), cursor)),
    forkSession: (ref, cwd, directories, atMessage, afterFork) =>
      run(
        lifecycle.forkSession(registry, {
          ...ref,
          ...(atMessage === undefined ? {} : { atMessage }),
          afterFork,
          cwd,
          ...(directories === undefined ? {} : { directories }),
        }),
      ),
    applyDirectories: (ref, directories, entry) => run(applyDirectories(ref, directories, entry)),
    reopenRelocated: (ref, cwd, allowInterruptions, lookup) =>
      run(
        Effect.gen(function* () {
          const { launchTarget, sessionId } = ref;
          const snapshot = committedHarnessSnapshot(registry, launchTarget);
          const session = snapshot.sessions[sessionId];
          if (session?.status !== 'active' || session.cwd === cwd) return true;
          if (!snapshot.agentCapabilities.sessionLoad || !honorsReopenCwd(launchTarget)) return false;
          if (
            !allowInterruptions &&
            (session.pendingClientRequest !== undefined || sessionHasLiveWork(snapshot, session))
          ) {
            return false;
          }
          const check = Effect.gen(function* () {
            const entry = yield* lookup;
            if (entry === undefined || effectiveCwdOf(entry) !== cwd) {
              return yield* Effect.fail(new Error('The Session destination changed.'));
            }
            const fs = yield* FileSystem;
            const info = yield* fs.stat(cwd);
            if (info.type !== 'Directory') return yield* Effect.fail(new Error('The Session destination is missing.'));
            return entry;
          });
          yield* check;
          yield* lifecycle.deactivateSession(registry, {
            ...ref,
            keepSelection: true,
            beforeClose: check.pipe(Effect.asVoid),
          });
          const entry = yield* check;
          updateHarnessSnapshot(registry, launchTarget, current =>
            upsertIntoSnapshot(current, { historyEntry: entry }),
          );
          const reopened = yield* withReopen(
            ref,
            lifecycle.reopenSession(registry, ref, { expectedCwd: cwd, forceLoad: true }),
          );
          return reopened._tag === 'Activated';
        }),
      ),
    archive: ref => run(lifecycle.archiveSession(registry, ref)),
    unarchive: ref => run(unarchiveSession(registry, ref)),
    snooze: (ref, hooks) => run(lifecycle.deactivateSession(registry, { ...ref, ...hooks })),
    rename: (ref, title) =>
      run(renames[ref.launchTarget].withPermit(renameSession(registry, { ...ref, optimistic: false, title }))),
    setConfig: (ref, change) => run(setSessionConfigOption(registry, ref, change)),
    delete: (ref, removeLocal) =>
      run(
        Effect.gen(function* () {
          const blocked = beginSessionDelete(registry, ref);
          if (blocked !== undefined) return yield* blocked;
          const snapshot = committedHarnessSnapshot(registry, ref.launchTarget);
          yield* Effect.gen(function* () {
            const members = treeOf(ref);
            yield* removeLocal(members);
            const close = release(members);
            for (const member of members) {
              updateHarnessSnapshot(registry, member.launchTarget, current => dropSession(current, member.sessionId));
            }
            yield* close;
            if (isUsablePhase(snapshot.phase) && snapshot.agentCapabilities.sessionDelete) {
              yield* attempt(sessionRpc.deleteSession(ref.launchTarget, ref.sessionId));
            }
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                updateHarnessSnapshot(registry, ref.launchTarget, current => endSessionClose(current, ref.sessionId));
              }),
            ),
          );
        }),
      ),
    treeOf,

    /** Cross-Provider half of the tree contract: `child` shares its parent's attachments and lifetime. */
    linkSubagent: (child: SessionKey, parent: SessionKey): void => {
      parents.set(sessionKey(child), { child, parent });
    },

    /** Orphan cleanup of a whole tree. Sessions on the same Providers outside it keep running. */
    releaseTree: (root: SessionKey): Effect.Effect<void> => Effect.suspend(() => release(treeOf(root))),

    awaitClose,

    /** Let a released Session be opened again, after its close attempt settled or timed out. */
    revive: (ref: SessionKey): Effect.Effect<void> =>
      awaitClose(ref).pipe(
        Effect.andThen(
          Effect.sync(() => {
            updateHarnessSnapshot(registry, ref.launchTarget, current => reviveSession(current, ref.sessionId));
          }),
        ),
      ),

    prepareProviders: run(
      Effect.gen(function* () {
        yield* settings.load;
        if (settings.current().providerEnabled === undefined) {
          const claude = (yield* findExecutableOnPath('claude'))._tag === 'Some';
          const codex = (yield* findExecutableOnPath('codex'))._tag === 'Some';
          const saved = yield* settings.patch(
            {
              providerEnabled: {
                'antigravity-acp': false,
                'claude-agent-acp': claude,
                'codex-acp': codex,
                'cursor-acp': false,
              },
            },
            () => true,
          );
          if (saved !== 'ok') return yield* Effect.fail(saved);
        }
        yield* runStartupRuntimeCleanup(MOUNTED_AGENT_LAUNCH_TARGETS);
        yield* Effect.forEach(MOUNTED_AGENT_LAUNCH_TARGETS, refreshProviderRequirements, {
          concurrency: 'unbounded',
          discard: true,
        });
      }),
    ),
    startEnabledProviders: Effect.sync(() => {
      for (const target of MOUNTED_AGENT_LAUNCH_TARGETS) {
        if (settings.current().providerEnabled?.[target] === true) {
          fork(
            run(providerLocks[target].withPermit(startProvider(target))).pipe(
              Effect.catchCause(cause => Effect.logWarning('Could not start enabled Provider', Redacted.make(cause))),
            ),
          );
        }
      }
    }),
    startProvider: launchTarget => run(providerLocks[launchTarget].withPermit(startProvider(launchTarget))),

    checkProviderUpdate: target => run(providerLocks[target].withPermit(checkProviderUpdate(target))),
    providerJob: (launchTarget, op, selected, isHeld, onClosed, trackedHistory, isCurrent) =>
      run(
        providerLocks[launchTarget].withPermit(
          Effect.gen(function* () {
            const state = providerRequirementsAtom(launchTarget);
            const runtimeJob = op === 'downloadProvider' || op === 'installProvider' || op === 'removeProvider';
            if (op === 'downloadProvider' || op === 'removeProvider') {
              registry.update(state, prior => ({
                ...prior,
                job:
                  op === 'downloadProvider'
                    ? { _tag: 'Downloading' as const, version: 'latest' }
                    : { _tag: 'Removing' as const },
              }));
            }
            const result = yield* Effect.exit(
              providerJob(launchTarget, op, selected, isHeld, onClosed, trackedHistory, isCurrent),
            );
            yield* refreshProviderRequirements(launchTarget).pipe(Effect.ignore);
            if (runtimeJob) {
              registry.update(state, prior => ({
                ...prior,
                job:
                  result._tag === 'Success'
                    ? { _tag: 'Idle' as const }
                    : {
                        _tag: 'Failed' as const,
                        message: 'Provider runtime action failed.',
                        detail: 'Try the provider action again.',
                      },
              }));
            }
            return yield* result;
          }),
        ),
      ),

    handoffDefaults: mode =>
      Effect.sync(() => ({
        seedText: effectiveSeedText(settings.current(), mode),
        sourceGuidance: effectiveSourceGuidance(settings.current(), mode),
      })),
    orchestrationEnabled: Effect.sync(() => settings.current().appOrchestratedAgentsEnabled === true),
    applyConfig: (ref, config, stillCurrent) => run(applySessionConfigValues(registry, ref, config, stillCurrent)),
    configureNewSession: (ref, config, stillCurrent) =>
      run(configureNewSession(registry, ref, config, undefined, stillCurrent)),
    materialize: (ref, updatedAt, projectId) => {
      updateHarnessSnapshot(registry, ref.launchTarget, current => {
        const session = current.sessions[ref.sessionId];
        if (session?.cwd === undefined) return current;
        const historyEntry = historyEntryFromNew(
          { sessionId: ref.sessionId, updatedAt },
          session.cwd,
          updatedAt,
          session,
          session.systemPrompt,
        );
        if (historyEntry === undefined) return current;
        return upsertIntoSnapshot(current, {
          historyEntry: {
            ...historyEntry,
            ...(projectId === undefined ? {} : { projectId }),
          },
          session,
        });
      });
    },
    createSession: (launchTarget, cwd, createOptions, bound) =>
      run(
        Effect.gen(function* () {
          const { initializeResult } = committedHarnessSnapshot(registry, launchTarget);
          const created = yield* sessionRpc.createSession(launchTarget, cwd, createOptions);
          const publishHistory = createOptions?.parentSessionId === undefined && bound !== true;
          const historyEntry = publishHistory
            ? historyEntryFromNew(
                created.result,
                created.cwd,
                DateTime.formatIso(yield* DateTime.now),
                created.directories,
                created.systemPrompt,
              )
            : undefined;
          if (committedHarnessSnapshot(registry, launchTarget).initializeResult !== initializeResult) {
            return yield* new sessionRpc.BackendNotConnected({ launchTarget });
          }
          updateHarnessSnapshot(registry, launchTarget, current =>
            publishHistory
              ? addCreatedSession(current, created, historyEntry)
              : bindSession(current, created, createOptions?.workspaceFile),
          );
          return created.result.sessionId;
        }),
      ),

    prompt: (ref, text) => run(sendPromptTurn(registry, { ...ref, text })),
    promptTurn: input => run(sendPromptTurn(registry, input)),
    rewind: input => rewindSession(registry, input),

    sendDraft: (input, refs, inlines) =>
      run(
        prepareAttachments(input.launchTarget, refs, inlines).pipe(
          Effect.flatMap(attachments => sendPromptTurn(registry, { ...input, attachments })),
        ),
      ),
    steerDraft: (input, refs, inlines) => {
      const prepare = run(prepareAttachments(input.launchTarget, refs, inlines)).pipe(
        Effect.catchTag(
          'BadArgument',
          () => new ImageAttachmentRejected({ message: 'Could not prepare the image path' }),
        ),
      );
      return run(
        prepare.pipe(Effect.flatMap(attachments => steerPromptTurn(registry, { ...input, attachments }, prepare))),
      );
    },

    cancel: (ref: SessionKey) => {
      const child = subagentsOf(ref.launchTarget)[ref.sessionId];
      if (child?.kind === 'native') {
        return canCancelSubagent(child)
          ? run(sessionRpc.cancelSession(ref.launchTarget, ref.sessionId)).pipe(Effect.as(true))
          : Effect.succeed(false);
      }
      return run(cancelPromptTurn(registry, ref));
    },

    setDraft: ({ launchTarget, sessionId }: SessionKey, text: string): void => {
      updateHarnessSnapshot(registry, launchTarget, current =>
        setSessionDraft(current, sessionId, { attachments: [], text }),
      );
    },
  };
});

type TrackedHistory = (ref: SessionKey) => Effect.Effect<NormalizedSessionInfo | undefined, unknown>;

export type HubHarness = {
  readonly awaitClose: (ref: SessionKey) => Effect.Effect<void>;
  readonly onConnectionLost: (listener: (launchTarget: AgentLaunchTarget) => void) => () => void;
  readonly activate: (
    ref: SessionKey,
    historyEntry?: NormalizedSessionInfo,
  ) => Effect.Effect<{ readonly _tag: string }, unknown>;
  readonly importSession: (
    ref: SessionKey,
    candidate: NormalizedSessionInfo,
    canCommit: () => boolean,
  ) => Effect.Effect<NormalizedSessionInfo | undefined, unknown>;
  readonly listImports: (
    target: AgentLaunchTarget,
    cwd: string,
    cursor: string | undefined,
  ) => ReturnType<typeof sessionRpc.listSessionsPage>;
  readonly forkSession: (
    ref: SessionKey,
    cwd: string,
    directories: readonly string[] | undefined,
    atMessage: ForkPoint | undefined,
    afterFork: (entry: NormalizedSessionInfo) => Effect.Effect<void, unknown>,
  ) => Effect.Effect<boolean, unknown>;
  readonly applyDirectories: (
    ref: SessionKey,
    directories: readonly string[],
    entry: NormalizedSessionInfo | undefined,
  ) => Effect.Effect<readonly string[] | undefined, unknown>;
  readonly reopenRelocated: (
    ref: SessionKey,
    cwd: string,
    allowInterruptions: boolean,
    lookup: Effect.Effect<NormalizedSessionInfo | undefined, unknown>,
  ) => Effect.Effect<boolean, unknown>;
  readonly archive: (ref: SessionKey) => Effect.Effect<void, unknown>;
  readonly unarchive: (ref: SessionKey) => Effect.Effect<void, unknown>;
  readonly delete: (
    ref: SessionKey,
    removeLocal: (members: readonly SessionKey[]) => Effect.Effect<void, unknown>,
  ) => Effect.Effect<void, unknown>;
  readonly rename: (ref: SessionKey, title: string) => Effect.Effect<boolean, unknown>;
  readonly setConfig: (ref: SessionKey, change: ConfigValueDiff) => Effect.Effect<void, unknown>;
  readonly snooze: (
    ref: SessionKey,
    options?: {
      readonly beforeCancel?: Effect.Effect<void>;
      readonly canClose?: () => boolean;
      readonly onClosed?: Effect.Effect<void>;
    },
  ) => Effect.Effect<void, unknown>;
  readonly cancel: (ref: SessionKey) => Effect.Effect<boolean, unknown>;
  readonly handoffDefaults: (
    mode: HandoffMode,
  ) => Effect.Effect<{ seedText: string; sourceGuidance: string | undefined }, unknown>;
  readonly orchestrationEnabled: Effect.Effect<boolean, unknown>;
  readonly applyConfig: (
    ref: SessionKey,
    config: Readonly<Record<string, boolean | string>>,
    stillCurrent?: () => boolean,
  ) => Effect.Effect<{ stoppedEarly: boolean }, unknown>;
  readonly materialize: (ref: SessionKey, updatedAt: string, projectId?: string) => void;
  readonly configureNewSession: (
    ref: SessionKey,
    config: ConfigOptionValues,
    stillCurrent: () => boolean,
  ) => Effect.Effect<NewSessionConfigResult>;
  readonly rewind: (
    input: SessionKey & { readonly cursorId: string; readonly owner: string; readonly canDispatch?: () => boolean },
  ) => Effect.Effect<boolean, unknown>;
  readonly createSession: (
    launchTarget: AgentLaunchTarget,
    cwd: string,
    options?: sessionRpc.CreateSessionOptions,
    bound?: boolean,
  ) => Effect.Effect<string, unknown>;
  readonly linkSubagent: (child: SessionKey, parent: SessionKey) => void;
  readonly promptTurn: (input: PromptTurnInput) => Effect.Effect<PromptTurnResult, unknown>;
  readonly prompt: (ref: SessionKey, text: string) => Effect.Effect<unknown, unknown>;
  readonly checkProviderUpdate: (target: AgentLaunchTarget) => Effect.Effect<ProviderDistribution, unknown>;
  readonly providerJob: (
    target: AgentLaunchTarget,
    op: ProviderCommand['op'],
    selected: (ref: SessionKey) => boolean,
    isHeld: (ref: SessionKey) => boolean,
    onClosed: (ref: SessionKey) => void,
    trackedHistory: TrackedHistory,
    isCurrent: () => boolean,
  ) => Effect.Effect<undefined | 'failed' | 'stale-socket', unknown>;
  readonly settings: HubSettings;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly releaseTree: (root: SessionKey) => Effect.Effect<void>;
  readonly revive: (ref: SessionKey) => Effect.Effect<void>;
  readonly treeOf: (ref: SessionKey) => readonly SessionKey[];
  readonly rootOf: (ref: SessionKey) => SessionKey;
  readonly sendDraft: (
    input: PromptTurnInput,
    refs: SharedComposerDraft['attachments'],
    inlines: ReadonlyMap<string, ComposerImageAttachment>,
  ) => Effect.Effect<PromptTurnResult, unknown>;
  readonly setDraft: (ref: SessionKey, text: string) => void;
  readonly steerDraft: (
    input: PromptTurnInput,
    refs: SharedComposerDraft['attachments'],
    inlines: ReadonlyMap<string, ComposerImageAttachment>,
  ) => Effect.Effect<void, unknown>;
  readonly prepareProviders: Effect.Effect<void, unknown>;
  readonly startEnabledProviders: Effect.Effect<void>;
  readonly startProvider: (launchTarget: AgentLaunchTarget) => Effect.Effect<void, unknown>;
};
