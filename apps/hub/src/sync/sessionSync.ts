/**
 * Session sync over `/clients`: the feeds and which windows hold which Sessions. A window is identified by its Window ID,
 * which outlives a socket: its attachments are dropped only once no socket of it has been back for the grace period.
 */
import { isAbsolute } from 'node:path';

import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { readWorkspaceFolders } from '@lib/hoa-home';
import { normalizeProjectPath } from '@lib/hoa-home/projectPaths';
import { isRewindPending, isUsablePhase, normalizeSessionInfo } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { BackendHarnessSnapshot, SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { ALL_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import { airRowMetaOf } from '@lib/orchestration/harness/airMeta';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import {
  canAcceptElicitation,
  elicitationFieldViews,
  elicitationSummaryRows,
  isElicitationFormRequest,
} from '@lib/orchestration/harness/elicitationFormViews';
import { forkPointForItem } from '@lib/orchestration/harness/forkPoint';
import {
  buildPlanSeedPrompt,
  buildSourceHandoffPrompt,
  buildTargetHandoffSeedPrompt,
  renderHandoffDocument,
} from '@lib/orchestration/harness/handoffDocument';
import type { HandoffMode } from '@lib/orchestration/harness/handoffMode';
import { HANDOFF_RECEIVED_TEXT } from '@lib/orchestration/harness/handoffToolCall';
import {
  backendHarnessSnapshotAtom,
  committedHarnessSnapshot,
  modifyHarnessSnapshot,
  updateHarnessSnapshot,
} from '@lib/orchestration/harness/harnessSnapshot';
import {
  answerElicitation,
  answerPermission,
  dropSession,
  replaceSessionHistory,
  setSessionDraft,
  setSessionWorkspaceFile,
} from '@lib/orchestration/harness/harnessStateTransitions';
import {
  decodeHistoryEntry,
  encodeHistoryEntry,
  withArchived,
  withLastPromptTime,
} from '@lib/orchestration/harness/historyEntry';
import {
  IDLE_SWEEP_INTERVAL_MS,
  IDLE_THRESHOLD_MS,
  isIdleSession,
  selectIdleSessions,
} from '@lib/orchestration/harness/idleSessions';
import { elicitationsOf, hasPendingInteraction, permissionsOf } from '@lib/orchestration/harness/pendingInteractions';
import { rpcWireLogAtom } from '@lib/orchestration/harness/rpcWireLog';
import { redactRpcWireMessage } from '@lib/orchestration/harness/rpcWireRedact';
import {
  DirectoryEditRefused,
  normalizeSessionDirectories,
  resolveSessionDirectories,
  sameDirectories,
} from '@lib/orchestration/harness/sessionDirectories';
import { SessionCloseBlocked, sessionReopenMode } from '@lib/orchestration/harness/sessionLifecycle';
import { getPromptSpan } from '@lib/orchestration/harness/sessionRpc';
import type { ElicitationSummary } from '@lib/orchestration/harness/sessionUpdateReducer';
import { sessionOrSubagentOf } from '@lib/orchestration/harness/subagentRouting';
import {
  diffFeed,
  feedKey,
  FirstSendCommand,
  ProviderCommand,
  SessionCommand,
  sessionKey,
  SubmitHandoffArgs,
} from '@lib/orchestration/protocol';
import type {
  AttentionFrame,
  ClientMessage,
  CommandChunk,
  CommandResult,
  FeedChunkFrame,
  FeedRef,
  HubToolName,
  PatchSettingsFrame,
  PatchSettingsResult,
  SelectionChangedFrame,
  SessionKey,
  SettingsChangedFrame,
  StoreError,
  StoreOps,
  SubmitHandoffFailure,
  SubmitHandoffSuccess,
} from '@lib/orchestration/protocol';
import { sessionAttributes } from '@lib/orchestration/telemetryKeys';
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FiberSet,
  Option,
  Schedule,
  Schema,
  Semaphore,
  Stream,
  Tracer,
} from 'effect';
import type { Scope } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Atom, AtomRegistry } from 'effect/reactivity';

import type { HubHarness } from '../harness.ts';
import type { CallResult } from '../state.ts';
import type { makeHubStore, WorkspaceRestamp } from '../store/hubStore.ts';
import { makeComposerCommands } from './composerCommands.ts';
import type { CommandReply } from './composerCommands.ts';
import { DEFAULT_FEED_LIMITS, makeFeedSender } from './feedSender.ts';
import type { FeedLimits, FeedSender } from './feedSender.ts';
import { feedSources, feedView, permissionView } from './projections.ts';
import { makeSubagentTools } from './subagentTools.ts';

export type SyncMessage = Extract<
  ClientMessage,
  { type: 'command' | 'commandChunk' | 'feedAck' | 'selection' | 'subscribe' | 'unsubscribe' }
>;

export type SessionSyncOptions = {
  /** How long a disconnected window keeps its attachments. */
  readonly attachmentGrace?: Duration.Input;
  readonly feedLimits?: Partial<FeedLimits>;
  readonly idleSweepInterval?: Duration.Input;
  readonly handoffSourceTimeout?: Duration.Input;
};

type Feed = { readonly ref: FeedRef; revision: number; state: unknown };

type Socket = {
  readonly sender: FeedSender;
  readonly send: Parameters<SessionSync['connect']>[0]['send'];
  readonly feeds: Set<string>;
};

const validWorkspacePaths = (cwd: string, directories: readonly string[] = [], workspaceFile?: string): boolean =>
  [cwd, ...directories, ...(workspaceFile === undefined ? [] : [workspaceFile])].every(
    path => isAbsolute(path) && !path.includes('\0'),
  );

type FirstSendReceipt = {
  readonly result: Deferred.Deferred<Pick<CommandResult, 'status' | 'session' | 'draftVersion'>>;
  sessionKey?: string;
  deleted?: boolean;
};

type BoundSlot = { materializing: boolean };

type HandoffCompleted = Extract<AttentionFrame['event'], { kind: 'handoff-completed' }>;

type Window = {
  readonly attached: Map<string, SessionKey>;
  readonly bound: Map<string, BoundSlot>;
  readonly firstSends: Map<string, FirstSendReceipt>;
  readonly awaitingActivation: Set<AbortController>;
  handoffCompletion: { event: HandoffCompleted; sent: boolean } | undefined;
  handoffSequence: number;
  selectionRevision: number;
  binding:
    | {
        readonly launchTarget: SessionKey['launchTarget'];
        readonly materializing: boolean;
        readonly socket: Socket;
        started: boolean;
      }
    | undefined;
  appSessionId: string | undefined;
  expiredSelection: SessionKey | null;
  handoffRunning: { readonly source: string; sendLocked: boolean } | undefined;
  current: Socket | undefined;
  lastAction: number;
  generation: number;
  selected: SessionKey | null;
  expiry: Fiber.Fiber<void> | undefined;
};

const rpcLogPage = (
  harness: HubHarness,
  {
    launchTarget,
    offset: requested,
    fromId,
  }: { readonly launchTarget: SessionKey['launchTarget']; readonly offset: number; readonly fromId?: string },
) => {
  const log = harness.registry.get(rpcWireLogAtom(launchTarget));
  const offset = requested > 0 && log[requested - 1]?.id !== fromId ? 0 : requested;
  const entries = [];
  const budget = 8 * 1024 * 1024;
  let bytes = 0;
  for (const entry of log.slice(offset, offset + 100)) {
    const message = redactRpcWireMessage(entry.message);
    const safe = { ...entry, message };
    const bounded =
      Buffer.byteLength(JSON.stringify(safe)) > budget
        ? { ...safe, message: { omitted: 'RPC message exceeds the log page size' } }
        : safe;
    const size = Buffer.byteLength(JSON.stringify(bounded));
    if (bytes + size > budget) break;
    bytes += size;
    entries.push(bounded);
  }
  return { entries, offset, hasMore: offset + entries.length < log.length };
};

export const makeSessionSync = Effect.fnUntraced(function* (
  harness: HubHarness,
  options: SessionSyncOptions,
  withStore: <A>(
    use: (store: ReturnType<typeof makeHubStore>) => Effect.Effect<A, StoreError>,
  ) => Effect.Effect<A, StoreError>,
  hasMcpCredential: (ref: SessionKey) => boolean,
): Effect.fn.Return<SessionSync, never, Scope.Scope> {
  const isProviderCommand = Schema.is(ProviderCommand);
  const decodeChunkedCommand = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Union([FirstSendCommand, SessionCommand])),
  );
  const grace = Duration.fromInputUnsafe(options.attachmentGrace ?? '5 seconds');
  const limits = { ...DEFAULT_FEED_LIMITS, ...options.feedLimits };
  const fork = yield* FiberSet.makeRuntime();
  const feeds = new Map<string, Feed>();
  const sockets = new Set<Socket>();
  const windows = new Map<string, Window>();
  const importing = new Set<string>();
  const activations = new Map<string, Set<AbortController>>();
  const stopActivations = (key: string): void => {
    for (const activation of activations.get(key) ?? []) activation.abort();
  };
  const origins = new Map<string, Window>();
  const resolvedInteractions = new Map<string, Set<string>>();
  const rememberResolved = (key: string, receipt: string): void => {
    const resolved = resolvedInteractions.get(key) ?? new Set<string>();
    resolved.add(receipt);
    resolvedInteractions.set(key, resolved);
  };
  const attachmentListeners = new Set<() => void>();
  const notifyAttachmentChange = () => {
    for (const listener of attachmentListeners) listener();
  };
  const subagents = makeSubagentTools(harness, fork, withStore);
  type Handoff = {
    document?: string;
    toolCallId?: string;
    acceptsDocument: boolean;
    ready: boolean;
    delivering: boolean;
    readonly background: boolean;
    readonly config: ConfigOptionValues;
    readonly cwd: string;
    readonly additionalDirectories?: readonly string[];
    readonly workspaceFile?: string;
    readonly seedText: string;
    readonly projectId?: string;
    readonly target: SessionKey['launchTarget'];
    readonly mode: HandoffMode;
    readonly planFile?: string;
  };
  const handoffs = new Map<string, Handoff>();
  const sourceLocked = (source: string, sendOnly = false): boolean =>
    [...windows.values()].some(window => {
      const operation = window.handoffRunning;
      return operation?.source === source && (!sendOnly || operation.sendLocked);
    });
  let activityOrder = 0;
  const markActive = (window: Window): void => {
    activityOrder += 1;
    window.lastAction = activityOrder;
  };

  const projectFeed = (ref: FeedRef) => {
    const key = ref.kind === 'session' ? sessionKey(ref) : '';
    const handoff = handoffs.get(key);
    const ready = handoff?.ready === true && !handoff.delivering && !sourceLocked(key);
    return feedView(harness.registry, ref, {
      handoffReady: ready,
      handoffLocksSend: sourceLocked(key, true),
      ...(ready && handoff.document !== undefined ? { handoffDocument: handoff.document } : {}),
    });
  };

  /** Bring a feed up to date: a change of content is one new revision, sent to its subscribers. */
  const refresh = (key: string, feed: Feed): void => {
    const state = projectFeed(feed.ref);
    const ops = diffFeed(feed.state, state);
    if (ops.length === 0) return;
    feed.state = state;
    feed.revision += 1;
    for (const socket of sockets) {
      if (socket.feeds.has(key)) socket.sender.changes(key, feed.revision, { ops });
    }
  };

  const refreshWatched = (): void => {
    const watched = new Set([...sockets].flatMap(socket => [...socket.feeds]));
    for (const key of watched) {
      const feed = feeds.get(key);
      if (feed !== undefined) refresh(key, feed);
    }
  };
  for (const source of feedSources) {
    const unsubscribe = harness.registry.subscribe(source, refreshWatched);
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  }

  /** A feed nobody follows keeps no state: the next subscriber starts from a fresh snapshot. */
  const forget = (key: string): void => {
    if (![...sockets].some(socket => socket.feeds.has(key))) feeds.delete(key);
  };

  const subscribe = (socket: Socket, ref: FeedRef): void => {
    const key = feedKey(ref);
    let feed = feeds.get(key);
    // Read and follow in one synchronous step: no change can fall between the snapshot and the changes after it.
    if (feed === undefined) {
      feed = { ref, revision: 1, state: projectFeed(ref) };
      feeds.set(key, feed);
    } else {
      refresh(key, feed);
    }
    socket.feeds.add(key);
    const current = feed;
    socket.sender.subscribe(ref, () => ({ revision: current.revision, state: current.state }));
  };

  /**
   * Commit a window's expiry: close the Sessions no remaining window holds, directly or through a member of the same
   * tree. From here the cleanup runs in Hub scope, and a reconnect no longer stops it.
   */
  const expire = (window: Window): void => {
    window.expiry = undefined;
    window.generation += 1;
    window.handoffCompletion = undefined;
    for (const controller of window.awaitingActivation) controller.abort();
    window.expiredSelection ??= window.selected;
    window.selected = null;
    const mine = [...window.attached.values()];
    window.attached.clear();
    window.bound.clear();
    window.binding = undefined;
    const held = new Set(
      [...windows.values()].flatMap(other => [...other.attached.values()].map(ref => sessionKey(harness.rootOf(ref)))),
    );
    const orphans = new Map(
      mine.map(ref => {
        const root = harness.rootOf(ref);
        return [sessionKey(root), root] as const;
      }),
    );
    for (const [key, root] of orphans) {
      if (!held.has(key)) {
        handoffs.delete(key);
        for (const ref of harness.treeOf(root)) {
          const member = sessionKey(ref);
          stopActivations(member);
          origins.delete(member);
          modifyHarnessSnapshot(harness.registry, ref.launchTarget, current => {
            const draft = current.drafts?.[ref.sessionId];
            return [
              undefined,
              draft?.queued === undefined
                ? current
                : setSessionDraft(current, ref.sessionId, { ...draft, queued: undefined }),
            ];
          });
        }
        subagents.forget(root);
        fork(harness.releaseTree(root));
      }
    }
    refreshWatched();
    notifyAttachmentChange();
  };

  const windowOf = (windowId: string): Window => {
    let window = windows.get(windowId);
    if (window === undefined) {
      window = {
        binding: undefined,
        appSessionId: undefined,
        expiredSelection: null,
        handoffRunning: undefined,
        attached: new Map(),
        awaitingActivation: new Set(),
        bound: new Map(),
        firstSends: new Map(),
        handoffCompletion: undefined,
        handoffSequence: 0,
        selectionRevision: 0,
        current: undefined,
        generation: 0,
        lastAction: 0,
        expiry: undefined,
        selected: null,
      };
      windows.set(windowId, window);
    }
    return window;
  };

  const boundElsewhere = (origin: Window, ref: SessionKey): boolean => {
    const key = sessionKey(ref);
    return [...windows.values()].some(window => window !== origin && window.bound.has(key));
  };

  const answerInteraction = (
    command: Extract<SessionCommand, { readonly op: 'answerPermission' | 'answerElicitation' }>,
  ): CommandResult['status'] => {
    const { interactionId, launchTarget, sessionId } = command.input;
    const key = sessionKey(command.input);
    const receipt = JSON.stringify([command.op, interactionId]);
    if (resolvedInteractions.get(key)?.has(receipt) === true) return 'already-resolved';
    const holder = sessionOrSubagentOf(committedHarnessSnapshot(harness.registry, launchTarget), sessionId);
    if (command.op === 'answerPermission') {
      const pending = holder?.pendingPermission;
      const { optionId } = command.input;
      if (
        pending === undefined ||
        permissionView(pending).id !== interactionId ||
        !pending.request.options.some(option => option.optionId === optionId)
      ) {
        return 'refused';
      }
      rememberResolved(key, receipt);
      // The writer cancels dropped interactions. Settle with the selected outcome first, in the same synchronous step.
      pending.resolve({ outcome: { optionId, outcome: 'selected' } });
      updateHarnessSnapshot(harness.registry, launchTarget, current => answerPermission(current, sessionId, pending));
      return 'ok';
    }
    const pending = holder?.pendingElicitation;
    if (pending?.id !== interactionId) return 'refused';
    const { response } = command.input;
    let summary: ElicitationSummary | undefined;
    if (response.action === 'accept' && isElicitationFormRequest(pending.request)) {
      const views = elicitationFieldViews(pending.request);
      const values = response.content ?? {};
      if (!canAcceptElicitation(views, values)) return 'refused';
      summary = { message: pending.request.message, rows: elicitationSummaryRows(views, values) };
    }
    rememberResolved(key, receipt);
    pending.resolve(response);
    updateHarnessSnapshot(harness.registry, launchTarget, current =>
      answerElicitation(current, sessionId, pending, summary),
    );
    return 'ok';
  };

  const attachedTo = (window: Window, ref: SessionKey): boolean => {
    const root = sessionKey(harness.rootOf(ref));
    return [...window.attached.values()].some(candidate => sessionKey(harness.rootOf(candidate)) === root);
  };
  const isHeld = (ref: SessionKey): boolean => [...windows.values()].some(window => attachedTo(window, ref));

  const releaseStaleBound = (window: Window): void => {
    if (window.binding?.materializing === false) window.binding = undefined;
    for (const [key, slot] of window.bound) {
      if (!slot.materializing) {
        window.bound.delete(key);
        const ref = window.attached.get(key);
        window.attached.delete(key);
        if (ref !== undefined && !isHeld(ref)) fork(harness.releaseTree(ref));
      }
    }
  };

  const attention = (
    origin: Window | undefined,
    event: Exclude<AttentionFrame['event'], { kind: 'handoff-completed' }>,
  ): void => {
    const preferred = origin?.current !== undefined && attachedTo(origin, event) ? origin : undefined;
    const recipient =
      preferred ??
      [...windows.values()]
        .filter(window => window.current !== undefined && attachedTo(window, event))
        .sort((a, b) => b.lastAction - a.lastAction)[0];
    if (
      event.kind === 'handoff-failed' &&
      recipient?.selected != null &&
      sessionKey(recipient.selected) === sessionKey(event)
    ) {
      return;
    }
    recipient?.current?.send({ event, type: 'attention' });
  };

  const awaitQueuedDispatch = (ref: SessionKey, canDispatch: (ref: SessionKey) => boolean) =>
    Effect.callback<boolean>(resume => {
      const check = () => {
        if (canDispatch(ref)) {
          resume(Effect.succeed(true));
        } else if (![...windows.values()].some(window => attachedTo(window, ref))) {
          resume(Effect.succeed(false));
        }
      };
      attachmentListeners.add(check);
      check();
      return Effect.sync(() => {
        attachmentListeners.delete(check);
      });
    });

  const track = (input: typeof StoreOps.createTrackedSession.input.Type) =>
    withStore(store => store.createTrackedSession(input));
  const trackedRow = (store: ReturnType<typeof makeHubStore>, { launchTarget, sessionId }: SessionKey) =>
    store.selectTrackedSession(launchTarget, sessionId).pipe(Effect.map(Option.getOrUndefined));
  const historyFromRow = (row: (typeof StoreOps.listTrackedSessions.output.Type)[number]) => ({
    ...decodeHistoryEntry(row.payload),
    cwd: row.cwd,
    ...(row.projectId === null ? {} : { projectId: row.projectId }),
    ...(row.reopenCwd == null ? {} : { reopenCwd: row.reopenCwd }),
  });
  const trackedHistory = (ref: SessionKey) =>
    withStore(store => trackedRow(store, ref)).pipe(
      Effect.map(row => (row === undefined ? undefined : historyFromRow(row))),
    );
  const knownHistory = new Map<string, Set<string>>();
  const historyRefresh = Semaphore.makeUnsafe(1);
  const refreshHistory = (targets: readonly string[] = ALL_AGENT_LAUNCH_TARGETS) =>
    historyRefresh.withPermit(
      Effect.forEach(
        ALL_AGENT_LAUNCH_TARGETS.filter(target => targets.includes(target)),
        target =>
          withStore(store => store.listTrackedSessions({ launchTarget: target })).pipe(
            Effect.tap(rows =>
              Effect.sync(() => {
                const known = knownHistory.get(target) ?? new Set<string>();
                const stored = new Map(rows.map(row => [row.sessionId, historyFromRow(row)]));
                knownHistory.set(target, new Set(stored.keys()));
                updateHarnessSnapshot(harness.registry, target, current =>
                  replaceSessionHistory(current, [
                    ...current.sessionHistory.filter(row => !known.has(row.sessionId) && !stored.has(row.sessionId)),
                    ...stored.values(),
                  ]),
                );
              }),
            ),
          ),
        { discard: true },
      ).pipe(Effect.ignore),
    );
  const removeTracking = (ref: SessionKey) =>
    withStore(store =>
      trackedRow(store, ref).pipe(
        Effect.flatMap(row =>
          row === undefined ? Effect.void : store.deleteTrackedSession({ ...ref, revision: row.revision }),
        ),
      ),
    );
  const updateTracking = (
    ref: SessionKey,
    patch: (
      payload: (typeof StoreOps.updateTrackedSession.input.Type)['payload'],
    ) => (typeof StoreOps.updateTrackedSession.input.Type)['payload'],
  ) =>
    withStore(store =>
      trackedRow(store, ref).pipe(
        Effect.flatMap(row =>
          row === undefined
            ? Effect.void
            : store.updateTrackedSession({ ...ref, payload: patch(row.payload), revision: row.revision }),
        ),
        Effect.retry({ while: error => error._tag === 'RevisionConflict', times: 3 }),
      ),
    );

  const archiveTracking = (ref: SessionKey, archived: boolean) =>
    updateTracking(ref, payload => encodeHistoryEntry(withArchived(decodeHistoryEntry(payload), archived)));

  const historyWrites = new Map(ALL_AGENT_LAUNCH_TARGETS.map(target => [target, Semaphore.makeUnsafe(1)]));
  const persistAcceptedConfig = (ref: SessionKey, configValues: ConfigOptionValues) =>
    historyWrites.get(ref.launchTarget)!.withPermit(
      updateTracking(ref, payload => ({ ...payload, configValues })).pipe(
        Effect.asVoid,
        Effect.catch(() => Effect.logWarning('Could not persist accepted Session configuration')),
      ),
    );

  for (const launchTarget of ALL_AGENT_LAUNCH_TARGETS) {
    const snapshotAtom = backendHarnessSnapshotAtom(launchTarget);
    let previous = committedHarnessSnapshot(harness.registry, launchTarget).sessionHistory;
    let pending = new Map<string, SessionKey>();
    const writes = historyWrites.get(launchTarget)!;
    const unsubscribe = harness.registry.subscribe(snapshotAtom, snapshot => {
      const activeInteractions = new Map<string, SessionKey>();
      // Spawned mirrors publish the same interactions as the owning Session on its Provider.
      const holders = [
        ...Object.values(snapshot.sessions),
        ...Object.values(snapshot.subagents).filter(child => child.kind === 'native'),
      ];
      for (const holder of holders) {
        for (const permission of permissionsOf(holder)) {
          activeInteractions.set(JSON.stringify(['answerPermission', permissionView(permission).id]), {
            launchTarget,
            sessionId: permission.sessionId,
          });
        }
        for (const elicitation of elicitationsOf(holder)) {
          activeInteractions.set(JSON.stringify(['answerElicitation', elicitation.id]), {
            launchTarget,
            sessionId: elicitation.sessionId,
          });
        }
      }
      for (const [receipt, ref] of pending) {
        if (!activeInteractions.has(receipt) && isHeld(ref)) rememberResolved(sessionKey(ref), receipt);
      }
      pending = activeInteractions;
      const rows = snapshot.sessionHistory;
      if (rows === previous) return;
      const before = new Map(previous.map(row => [row.sessionId, row]));
      previous = rows;
      for (const row of rows) {
        const old = before.get(row.sessionId);
        if (old !== undefined && old !== row) {
          const title = row.title === old.title ? undefined : row.title;
          const updatedAt = row.updatedAt === old.updatedAt ? undefined : row.updatedAt;
          const lastPromptTime = row.lastPromptTime === old.lastPromptTime ? undefined : row.lastPromptTime;
          if (title !== undefined || updatedAt !== undefined || lastPromptTime !== undefined) {
            fork(
              writes.withPermit(
                updateTracking({ launchTarget, sessionId: row.sessionId }, payload => {
                  const patch = {
                    ...payload,
                    ...(title === undefined ? {} : { title }),
                    ...(updatedAt === undefined ? {} : { updatedAt }),
                  };
                  if (lastPromptTime === undefined || Option.isNone(DateTime.make(lastPromptTime))) return patch;
                  const current = decodeHistoryEntry(patch);
                  return encodeHistoryEntry(
                    Option.isNone(DateTime.make(current.lastPromptTime ?? ''))
                      ? { ...current, lastPromptTime }
                      : withLastPromptTime(current, lastPromptTime),
                  );
                }).pipe(
                  Effect.asVoid,
                  Effect.catch(() => Effect.logWarning('Could not persist Session History update')),
                ),
              ),
            );
          }
        }
      }
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  }

  const select = (window: Window, selected: SessionKey | null): void => {
    window.selectionRevision += 1;
    window.selected = selected;
    window.expiredSelection = null;
    if (selected !== null) window.attached.set(sessionKey(selected), selected);
    window.current?.send({ selected, type: 'selectionChanged' });
    notifyAttachmentChange();
  };

  const clearSelection = (ref: SessionKey, detach = false): void => {
    const key = sessionKey(ref);
    if (detach) stopActivations(key);
    for (const window of windows.values()) {
      if (detach) {
        window.attached.delete(key);
        window.bound.delete(key);
      }
      if (
        (window.expiredSelection !== null && sessionKey(window.expiredSelection) === key) ||
        (window.selected !== null && sessionKey(window.selected) === key)
      ) {
        select(window, null);
      }
    }
  };

  const closeAttachments = (members: readonly SessionKey[]) => {
    for (const ref of members) clearSelection(ref, true);
    notifyAttachmentChange();
  };

  const selectedInConnectedWindow = (ref: SessionKey): boolean =>
    [...windows.values()].some(
      window =>
        window.current !== undefined && window.selected !== null && sessionKey(window.selected) === sessionKey(ref),
    );

  let archivedProjects = new Set<string>();
  const sendHandoffCompletion = (window: Window) => {
    const { current, handoffCompletion } = window;
    if (handoffCompletion === undefined) return;
    const { source, ...event } = handoffCompletion.event;
    if (source !== undefined) {
      const history = committedHarnessSnapshot(harness.registry, source.launchTarget).sessionHistory;
      const row = history.find(entry => entry.sessionId === source.sessionId);
      const projectId = row?.projectId;
      // A removed or archived source cannot offer Archive, but its Handoff still completed.
      handoffCompletion.event =
        row === undefined || row.archived === true || (projectId !== undefined && archivedProjects.has(projectId))
          ? event
          : {
              ...event,
              source: {
                launchTarget: source.launchTarget,
                sessionId: source.sessionId,
                ...(projectId === undefined ? {} : { projectId }),
              },
            };
    }
    if (current === undefined) return;
    handoffCompletion.sent = true;
    current.send({ event: handoffCompletion.event, type: 'attention' });
  };

  const deliverHandoff = Effect.fnUntraced(function* (
    source: SessionKey,
    handoff: Handoff,
    origin: Window,
    generation: number,
    navigate: boolean,
    reply: CommandReply,
  ) {
    const sourceKey = sessionKey(source);
    const reservation = origin.handoffRunning!;
    const { selectionRevision } = origin;
    const notifyFailure = () => {
      if (handoffs.get(sourceKey) === handoff) {
        attention(origin, { ...source, kind: 'handoff-failed' });
      }
    };
    const retry = () => {
      notifyFailure();
      reply('retry');
    };
    const held = () => origin.generation === generation && attachedTo(origin, source);
    const text =
      handoff.planFile !== undefined
        ? buildPlanSeedPrompt(handoff.planFile, handoff.seedText)
        : handoff.document === undefined
          ? undefined
          : buildTargetHandoffSeedPrompt(handoff.document, handoff.seedText);
    if (!handoff.ready || text === undefined || handoff.delivering) {
      reply('refused');
      return;
    }
    if (!held()) {
      retry();
      return;
    }
    handoff.delivering = true;
    let delivered = false;
    let failed = false;
    yield* Effect.gen(function* () {
      const launchTarget = handoff.target;
      yield* harness.startProvider(launchTarget);
      if (!held()) return;
      const snapshot = committedHarnessSnapshot(harness.registry, source.launchTarget);
      const inherited = resolveSessionDirectories(
        snapshot.sessions[source.sessionId],
        snapshot.sessionHistory.find(entry => entry.sessionId === source.sessionId),
      );
      const directories =
        handoff.projectId !== undefined ||
        (handoff.workspaceFile !== undefined && handoff.workspaceFile !== inherited.workspaceFile)
          ? normalizeSessionDirectories({
              additionalDirectories: handoff.additionalDirectories,
              ...(handoff.workspaceFile === undefined ? {} : { workspaceFile: handoff.workspaceFile }),
            })
          : handoff.additionalDirectories === undefined ||
              sameDirectories(handoff.additionalDirectories, inherited.additionalDirectories)
            ? inherited
            : normalizeSessionDirectories({
                ...inherited,
                additionalDirectories: handoff.additionalDirectories,
                directoriesEdited: true,
              });
      const row = handoff.projectId === undefined ? yield* withStore(store => trackedRow(store, source)) : undefined;
      if (!held()) return;
      const sessionId = yield* harness.createSession(launchTarget, handoff.cwd, directories);
      const target = { launchTarget, sessionId };
      if (held()) origin.attached.set(sessionKey(target), target);
      const result = yield* withStore(store =>
        store.createTrackedSession(
          {
            launchTarget,
            membership:
              handoff.projectId !== undefined
                ? { _tag: 'project', projectId: handoff.projectId }
                : row === undefined
                  ? { _tag: 'projectless' }
                  : { _tag: 'inherit', ...source },
            origin: 'handoff',
            record: { cwd: handoff.cwd, sessionId, ...directories },
          },
          { kind: 'handoff', source },
        ),
      ).pipe(
        Effect.andThen(
          withStore(store =>
            store.recordSessionLink({
              from: source,
              handoffMode: handoff.mode,
              kind: 'handoff',
              to: target,
              ...(handoff.toolCallId === undefined ? {} : { toolCallId: handoff.toolCallId }),
            }),
          ).pipe(Effect.catch(() => Effect.logWarning('Could not record Handoff lineage'))),
        ),
        Effect.andThen(
          Effect.gen(function* () {
            if (!held()) return;
            const configured = yield* harness.configureNewSession(target, handoff.config, held);
            if (configured.stoppedEarly) return;
            return yield* harness.promptTurn({
              ...target,
              canBegin: held,
              onDispatched: Effect.sync(() => {
                delivered = true;
                origins.set(sessionKey(target), origin);
                reservation.sendLocked = false;
                refreshWatched();
                if (navigate && !handoff.background && origin.selectionRevision === selectionRevision) {
                  select(origin, target);
                } else {
                  notifyAttachmentChange();
                }
                reply('accepted', { session: target });
              }),
              text,
            });
          }),
        ),
        Effect.ensuring(
          Effect.suspend(() => {
            if (delivered) return Effect.void;
            origin.attached.delete(sessionKey(target));
            notifyAttachmentChange();
            return [...windows.values()].some(window => attachedTo(window, target))
              ? Effect.void
              : harness.releaseTree(target);
          }),
        ),
      );
      if (!delivered || result === undefined || (result._tag === 'Ended' && result.stopReason === 'cancelled')) return;
      failed =
        result._tag === 'Rejected' ||
        result.stopReason === 'refusal' ||
        (result.failure !== undefined && result.failure.category !== 'limit');
      if (!failed && handoffs.get(sourceKey) === handoff) {
        handoffs.delete(sourceKey);
        if (origin.generation === generation) {
          origin.handoffSequence += 1;
          origin.handoffCompletion = {
            event: {
              kind: 'handoff-completed',
              launchTarget: handoff.target,
              mode: handoff.mode,
              sequence: origin.handoffSequence,
              source: { launchTarget: source.launchTarget, sessionId: source.sessionId },
            },
            sent: false,
          };
          sendHandoffCompletion(origin);
        }
      }
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          failed = true;
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          handoff.delivering = false;
          refreshWatched();
        }),
      ),
    );
    if (!delivered) retry();
    else if (failed) notifyFailure();
  });

  const clock = yield* Clock.Clock;
  const fs = yield* FileSystem.pipe(Effect.provide(NodeFileSystem.layer));
  const composer = makeComposerCommands(harness, fork, awaitQueuedDispatch, clock, fs);
  fork(Effect.sync(composer.pruneImages).pipe(Effect.repeat(Schedule.spaced('1 minute')), Effect.asVoid));

  const snooze = (ref: SessionKey, canClose?: () => boolean) =>
    Effect.suspend(() => {
      const members = harness.treeOf(ref);
      const detach = Effect.sync(() => {
        closeAttachments(members);
        subagents.forget(ref);
      });
      return harness
        .snooze(ref, {
          beforeCancel: Effect.sync(() => {
            composer.restoreQueue(ref);
          }),
          ...(canClose === undefined ? {} : { canClose, onClosed: detach }),
        })
        .pipe(
          // A manual Snooze still clears Selection when the Provider already disconnected.
          Effect.tap(() => (canClose === undefined ? detach : Effect.void)),
        );
    });

  // Project membership comes from the tracked History row. Wait for an in-flight activation or Rewind to
  // settle before closing, and let the same Hub do the work even when the archiving window disconnects.
  const projectRefresh = Semaphore.makeUnsafe(1);
  const closingArchived = new Set<string>();
  const canSnooze = (session: SessionSnapshot | undefined) =>
    session?.status === 'active' && !isRewindPending(session) && (session.pendingCloses ?? 0) === 0;
  const closeArchived = (
    ref: SessionKey,
    history: BackendHarnessSnapshot['sessionHistory'],
    projectId: string,
  ): void => {
    const { launchTarget, sessionId } = ref;
    const key = sessionKey(ref);
    if (closingArchived.has(key) || sessionKey(harness.rootOf(ref)) !== key) return;
    closingArchived.add(key);
    fork(
      snooze(ref, () => {
        const current = harness.registry.get(backendHarnessSnapshotAtom(launchTarget));
        if (!canSnooze(current.sessions[sessionId]) || sessionKey(harness.rootOf(ref)) !== key) return false;
        const project =
          current.sessionHistory === history
            ? projectId
            : current.sessionHistory.find(entry => entry.sessionId === sessionId)?.projectId;
        return project !== undefined && archivedProjects.has(project);
      }).pipe(
        // The failed close publishes its settled state while this worker still owns the claim.
        Effect.retry({ schedule: Schedule.spaced('5 seconds'), times: 10 }),
        Effect.ignore,
        Effect.ensuring(
          Effect.sync(() => {
            closingArchived.delete(key);
          }),
        ),
      ),
    );
  };
  const scheduleArchivedCleanup = (launchTarget: SessionKey['launchTarget']): void => {
    if (archivedProjects.size === 0) return;
    const { sessions, sessionHistory } = harness.registry.get(backendHarnessSnapshotAtom(launchTarget));
    for (const { projectId, sessionId } of sessionHistory) {
      if (canSnooze(sessions[sessionId]) && projectId !== undefined && archivedProjects.has(projectId)) {
        closeArchived({ launchTarget, sessionId }, sessionHistory, projectId);
      }
    }
  };
  for (const launchTarget of ALL_AGENT_LAUNCH_TARGETS) {
    const unsubscribe = harness.registry.subscribe(backendHarnessSnapshotAtom(launchTarget), () => {
      scheduleArchivedCleanup(launchTarget);
    });
    yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  }
  const refreshArchivedProjects = Effect.sync(() => {
    fork(
      projectRefresh.withPermit(
        withStore(store => store.listProjects({})).pipe(
          Effect.tap(projects =>
            Effect.sync(() => {
              archivedProjects = new Set(
                projects.filter(project => project.archivedAt !== null).map(project => project.id),
              );
              ALL_AGENT_LAUNCH_TARGETS.forEach(scheduleArchivedCleanup);
            }),
          ),
          Effect.ignore,
        ),
      ),
    );
  });

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      harness.onConnectionLost(launchTarget => {
        subagents.connectionLost(launchTarget);
        for (const window of windows.values()) {
          if (window.binding?.launchTarget === launchTarget && window.binding.started) window.binding = undefined;
          for (const key of window.bound.keys()) {
            const ref = window.attached.get(key);
            if (ref?.launchTarget === launchTarget) {
              closeAttachments([ref]);
              composer.deleteImages(ref);
              updateHarnessSnapshot(harness.registry, launchTarget, current => dropSession(current, ref.sessionId));
            }
          }
        }
      }),
    ),
    unsubscribe => Effect.sync(unsubscribe),
  );

  const hasConnectedAttachment = (ref: SessionKey): boolean =>
    [...windows.values()].some(window => window.current !== undefined && attachedTo(window, ref));

  const withWindowHandoff = (
    window: Window,
    ref: SessionKey,
    effect: Effect.Effect<void, unknown>,
    refuse: () => void,
  ) =>
    Effect.suspend(() => {
      const source = sessionKey(ref);
      if (window.handoffRunning !== undefined || sourceLocked(source)) return Effect.sync(refuse);
      const reservation = { source, sendLocked: true };
      window.handoffRunning = reservation;
      refreshWatched();
      return effect.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (window.handoffRunning === reservation) {
              window.handoffRunning = undefined;
              notifyAttachmentChange();
            }
            refreshWatched();
          }),
        ),
      );
    });

  const sendLocked = (origin: Window, ref?: SessionKey): boolean =>
    origin.handoffRunning?.sendLocked === true || (ref !== undefined && sourceLocked(sessionKey(ref), true));

  const awaitHandoffSourceTimeout = Effect.fnUntraced(function* (source: SessionKey) {
    const waiting = Atom.make(get => {
      const snapshots = new Map(
        ALL_AGENT_LAUNCH_TARGETS.map(target => [target, get(backendHarnessSnapshotAtom(target))]),
      );
      return harness.treeOf(source).some(ref => {
        const snapshot = snapshots.get(ref.launchTarget);
        const holder = snapshot === undefined ? undefined : sessionOrSubagentOf(snapshot, ref.sessionId);
        return holder !== undefined && hasPendingInteraction(holder);
      });
    });
    const awaitInput = (pending: boolean) =>
      AtomRegistry.toStream(harness.registry, waiting).pipe(
        Stream.filter(value => value === pending),
        Stream.runHead,
      );
    // An attached window may take as long as it needs to answer a Pending interaction.
    for (;;) {
      yield* awaitInput(false);
      const prompted = yield* awaitInput(true).pipe(Effect.timeoutOption(options.handoffSourceTimeout ?? '5 minutes'));
      if (Option.isNone(prompted) && !harness.registry.get(waiting)) return;
    }
  });

  const turnHooks = (origin: Window) => ({
    accept: (ref: SessionKey) => {
      origins.set(sessionKey(ref), origin);
      fork(withStore(store => store.recordActivity(ref)).pipe(Effect.ignore, Effect.asVoid));
    },
    canDispatch: (ref: SessionKey) => isHeld(ref) && !sendLocked(origin, ref),
    canDispatchQueued: (ref: SessionKey) => hasConnectedAttachment(ref) && !sendLocked(origin, ref),
  });

  const canActOnHistory = (command: SessionCommand): boolean => {
    switch (command.op) {
      case 'activate':
      case 'importSession':
        return true;
      case 'archiveSession':
      case 'unarchiveSession':
      case 'renameSession':
      case 'deleteSession':
      case 'forkSession':
      case 'snooze':
      case 'applyDirectories':
      case 'reopenRelocated': {
        const { launchTarget, sessionId } = command.input;
        return committedHarnessSnapshot(harness.registry, launchTarget).sessionHistory.some(
          row => row.sessionId === sessionId,
        );
      }
      default:
        return false;
    }
  };

  const runCommand = (
    command: SessionCommand,
    origin: Window,
    reply: CommandReply,
    admitActivation?: () => boolean,
  ): Effect.Effect<unknown, unknown> => {
    const { input } = command;
    const { launchTarget, sessionId } = input;
    switch (command.op) {
      case 'startHandoff':
        return withWindowHandoff(
          origin,
          input,
          Effect.gen(function* () {
            const key = sessionKey(input);
            const { generation } = origin;
            const source = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId];
            if (source?.cwd === undefined || handoffs.has(key) || !(yield* harness.orchestrationEnabled)) {
              reply('refused');
              return;
            }
            const { additionalDirectories, background, config, mode, seedText, target, projectId, workspaceFile } =
              command.input;
            const cwd = command.input.cwd ?? source.cwd;
            if (!validWorkspacePaths(cwd, additionalDirectories, workspaceFile)) {
              reply('refused');
              return;
            }
            const planFile = mode === 'implement_plan' ? command.input.planFile : undefined;
            if (planFile !== undefined && (!isAbsolute(planFile) || planFile.includes('\0'))) {
              reply('refused');
              return;
            }
            const defaults = yield* harness.handoffDefaults(mode);
            if (
              handoffs.has(key) ||
              origin.generation !== generation ||
              !attachedTo(origin, input) ||
              (planFile === undefined && !hasMcpCredential(input))
            ) {
              reply('refused');
              return;
            }
            const handoff: Handoff = {
              ...(additionalDirectories === undefined ? {} : { additionalDirectories }),
              background: background === true,
              config: config ?? {},
              cwd,
              ...(projectId === undefined ? {} : { projectId }),
              delivering: false,
              acceptsDocument: false,
              mode,
              ...(planFile === undefined ? {} : { planFile }),
              ready: planFile !== undefined,
              seedText: seedText ?? defaults.seedText,
              target,
              ...(workspaceFile === undefined ? {} : { workspaceFile }),
            };
            handoffs.set(key, handoff);
            const viewingSource = () => origin.selected !== null && sessionKey(origin.selected) === key;
            if (planFile !== undefined) {
              yield* deliverHandoff(input, handoff, origin, generation, viewingSource(), reply);
              return;
            }
            yield* Effect.gen(function* () {
              const turn = yield* harness
                .promptTurn({
                  launchTarget,
                  canBegin: () => isHeld(input) && hasMcpCredential(input),
                  onDispatched: Effect.sync(() => {
                    handoff.acceptsDocument = true;
                    origins.set(key, origin);
                  }),
                  sessionId,
                  text: buildSourceHandoffPrompt(defaults.sourceGuidance),
                })
                .pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      handoff.acceptsDocument = false;
                    }),
                  ),
                  Effect.forkChild,
                );
              const finished = yield* Effect.raceFirst(
                Fiber.join(turn).pipe(Effect.asSome),
                awaitHandoffSourceTimeout(input).pipe(Effect.as(Option.none())),
              );
              if (Option.isNone(finished)) {
                yield* harness.cancel(input).pipe(Effect.timeoutOption('2 seconds'), Effect.ignore);
                yield* Fiber.interrupt(turn);
                reply('refused');
                return;
              }
              const result = finished.value;
              if (
                result._tag !== 'Ended' ||
                result.stopReason !== 'end_turn' ||
                result.failure !== undefined ||
                handoff.document === undefined
              ) {
                reply('refused');
                return;
              }
              const { document } = handoff;
              const finishedSource = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId];
              const marker = finishedSource?.transcript.items.findLast(
                item =>
                  item.kind === 'tool_call' &&
                  !source.transcript.toolCallIndices.has(item.toolCallId) &&
                  item.handoffAccepted === true &&
                  item.handoffDocument === document,
              );
              if (marker?.kind === 'tool_call') handoff.toolCallId = marker.toolCallId;
              handoff.ready = true;
              yield* deliverHandoff(input, handoff, origin, generation, viewingSource(), reply);
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  if (!handoff.ready && handoffs.get(key) === handoff) handoffs.delete(key);
                }),
              ),
            );
          }),
          () => {
            reply('refused');
          },
        );
      case 'dismissHandoff':
        return Effect.sync(() => {
          const key = sessionKey(input);
          if (sourceLocked(key)) {
            reply('refused');
            return;
          }
          handoffs.delete(key);
          refreshWatched();
          reply('ok');
        });
      case 'retryHandoff':
        return withWindowHandoff(
          origin,
          input,
          Effect.suspend(() => {
            const handoff = handoffs.get(sessionKey(input));
            return handoff === undefined
              ? Effect.sync(() => {
                  reply('refused');
                })
              : deliverHandoff(input, handoff, origin, origin.generation, true, reply);
          }),
          () => {
            reply('refused');
          },
        );
      case 'forkSession':
        return Effect.gen(function* () {
          const { additionalDirectories, cwd, itemId } = command.input;
          if (!validWorkspacePaths(cwd, additionalDirectories)) {
            reply('refused');
            return;
          }
          const transcript = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId]?.transcript;
          const forkPoint =
            transcript === undefined || itemId === undefined
              ? undefined
              : yield* Effect.promise(() => forkPointForItem(transcript, itemId));
          if (itemId !== undefined && forkPoint === undefined) {
            reply('refused');
            return;
          }
          let forked: SessionKey | undefined;
          const { generation } = origin;
          const source = { launchTarget, sessionId };
          const result = yield* harness.forkSession(source, cwd, additionalDirectories, forkPoint, entry =>
            Effect.gen(function* () {
              const child = { launchTarget, sessionId: entry.sessionId };
              forked = child;
              const sourceRow = yield* withStore(store => trackedRow(store, source));
              yield* track({
                launchTarget,
                membership: sourceRow === undefined ? { _tag: 'projectless' } : { _tag: 'inherit', ...source },
                origin: 'fork',
                record: entry,
              });
              yield* withStore(store => store.recordSessionLink({ from: source, kind: 'fork', to: child })).pipe(
                Effect.catch(() => Effect.logWarning('Could not record Fork lineage')),
              );
            }),
          );
          if (!result || forked === undefined) {
            reply('refused');
            return;
          }
          if (origin.generation !== generation) {
            yield* harness.releaseTree(forked);
            reply('refused');
            return;
          }
          select(origin, forked);
          reply('ok', { session: forked });
        });
      case 'importSession':
        return Effect.suspend(() => {
          const { additionalDirectories, cwd, listed, projectId, workspaceFile, workspaceProjectCwd } = command.input;
          const ref = { launchTarget, sessionId };
          const key = sessionKey(ref);
          const candidate = normalizeSessionInfo({ ...listed, cwd, sessionId });
          if (
            candidate === undefined ||
            !validWorkspacePaths(cwd, additionalDirectories, workspaceFile) ||
            (workspaceProjectCwd !== undefined && !validWorkspacePaths(workspaceProjectCwd)) ||
            subagents.wasSpawned(ref) ||
            importing.has(key) ||
            activations.has(key)
          ) {
            return Effect.sync(() => {
              reply('refused');
            });
          }
          // One Confirm owns the Session key until persistence and attachment are settled.
          importing.add(key);
          const { generation, selectionRevision } = origin;
          let temporaryAttachment = false;
          let loadedForImport = false;
          let committed = false;
          return Effect.gen(function* () {
            yield* harness.startProvider(launchTarget);
            yield* harness.awaitClose(ref);
            if (origin.generation !== generation) return false;
            const tracked = yield* trackedHistory(ref);
            const status = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId]?.status;
            if (
              origin.generation !== generation ||
              status === 'activating' ||
              (tracked === undefined && status === 'active')
            ) {
              return false;
            }
            const project =
              projectId === undefined || tracked !== undefined
                ? undefined
                : yield* withStore(store => store.listProjects({})).pipe(
                    Effect.map(projects =>
                      projects.find(
                        candidateProject => candidateProject.id === projectId && candidateProject.archivedAt === null,
                      ),
                    ),
                  );
            if (
              (projectId !== undefined && tracked === undefined && project === undefined) ||
              (project?.workspaceFile != null &&
                workspaceFile !== undefined &&
                project.workspaceFile !== normalizeProjectPath(workspaceFile)) ||
              origin.generation !== generation
            ) {
              return false;
            }
            // Hold it during replay, so the same last-attachment cleanup can interrupt the load.
            if (!attachedTo(origin, ref)) {
              temporaryAttachment = true;
              origin.attached.set(key, ref);
              notifyAttachmentChange();
            }
            yield* harness.revive(ref);
            if (!isHeld(ref)) return false;
            if (tracked !== undefined) {
              const result = yield* harness.activate(ref, tracked);
              if (result._tag !== 'Activated' && result._tag !== 'AlreadyActive') return false;
              if (
                tracked.archived === true &&
                committedHarnessSnapshot(harness.registry, launchTarget).sessionHistory.some(
                  row => row.sessionId === sessionId && row.archived !== true,
                )
              ) {
                yield* archiveTracking(ref, false);
              }
            } else {
              const directories = normalizeSessionDirectories({
                additionalDirectories,
                ...(workspaceFile === undefined ? {} : { workspaceFile }),
              });
              const connection = committedHarnessSnapshot(harness.registry, launchTarget).initializeResult;
              const history = yield* harness.importSession(ref, { ...candidate, ...directories }, () => isHeld(ref));
              if (history === undefined) return false;
              loadedForImport = true;
              const persisted = yield* withStore(store =>
                Effect.gen(function* () {
                  if ((yield* trackedRow(store, ref)) !== undefined) return true;
                  const projectWorkspaceFile = project?.workspaceFile ?? null;
                  const workspaceReady =
                    projectWorkspaceFile === null ||
                    (yield* readWorkspaceFolders(projectWorkspaceFile).pipe(
                      Effect.provide(NodeFileSystem.layer),
                      Effect.provide(NodePath.layer),
                      Effect.option,
                      Effect.map(Option.isSome),
                    ));
                  if (!isHeld(ref)) return false;
                  const destination =
                    projectId ??
                    (workspaceProjectCwd === undefined
                      ? undefined
                      : (yield* store.ensureProject({ cwd: workspaceProjectCwd })).id);
                  return yield* store
                    .createTrackedSession(
                      {
                        launchTarget,
                        membership:
                          destination === undefined
                            ? { _tag: 'projectless' }
                            : { _tag: 'project', projectId: destination },
                        origin: 'imported',
                        record: encodeHistoryEntry(history),
                      },
                      {
                        kind: 'import',
                        workspaceFile: projectWorkspaceFile,
                        canCommit: () => {
                          const snapshot = committedHarnessSnapshot(harness.registry, launchTarget);
                          return (
                            workspaceReady &&
                            isHeld(ref) &&
                            snapshot.initializeResult === connection &&
                            isUsablePhase(snapshot.phase) &&
                            snapshot.sessions[sessionId]?.status === 'active'
                          );
                        },
                      },
                    )
                    .pipe(
                      Effect.as(true),
                      Effect.catchTag(['InvalidStoreRequest', 'StoreNotFound'], () => Effect.succeed(false)),
                    );
                }),
              );
              if (!persisted) return false;
              yield* refreshHistory([launchTarget]);
            }
            const { forkSource } = airRowMetaOf(candidate);
            if (forkSource !== undefined && forkSource !== sessionId) {
              yield* withStore(store =>
                store.recordSessionLink({ from: { launchTarget, sessionId: forkSource }, kind: 'fork', to: ref }),
              ).pipe(Effect.catch(() => Effect.logWarning('Could not record imported Fork lineage')));
            }
            committed = true;
            if (origin.generation !== generation) return false;
            if (origin.selectionRevision === selectionRevision) select(origin, ref);
            return true;
          }).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                if (committed) return Effect.void;
                if (temporaryAttachment && origin.generation === generation) {
                  origin.attached.delete(key);
                  notifyAttachmentChange();
                }
                return loadedForImport || (temporaryAttachment && !isHeld(ref))
                  ? harness.releaseTree(ref)
                  : Effect.void;
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                importing.delete(key);
              }),
            ),
            Effect.tap(ok =>
              Effect.sync(() => {
                if (ok) reply('ok', { session: ref });
                else reply('refused');
              }),
            ),
          );
        });
      case 'activate':
        return Effect.gen(function* () {
          yield* harness.startProvider(launchTarget);
          const history = yield* trackedHistory(input);
          yield* harness.awaitClose(input);
          const snapshot = committedHarnessSnapshot(harness.registry, launchTarget);
          if (isUsablePhase(snapshot.phase) && sessionReopenMode(snapshot, sessionId) === 'unsupported') {
            reply('refused', { reopenUnsupported: true });
            return;
          }
          if (importing.has(sessionKey(input)) || admitActivation?.() !== true) {
            reply('refused');
            return;
          }
          yield* harness.revive(input);
          const result = yield* harness.activate(input, history);
          if (history?.archived === true) {
            const current = committedHarnessSnapshot(harness.registry, launchTarget).sessionHistory.find(
              entry => entry.sessionId === sessionId,
            );
            if (current !== undefined && current.archived !== true) yield* archiveTracking(input, false);
          }
          if (result._tag !== 'Activated' && result._tag !== 'AlreadyActive') {
            reply('refused');
            return;
          }
          reply('ok', { session: input });
        });
      case 'setBoundWorkspaceFile':
        return Effect.sync(() => {
          const bound = origin.bound.get(sessionKey(input));
          const { workspaceFile } = command.input;
          if (
            bound === undefined ||
            bound.materializing ||
            (workspaceFile !== undefined && !validWorkspacePaths(workspaceFile))
          ) {
            reply('refused');
            return;
          }
          updateHarnessSnapshot(harness.registry, launchTarget, current =>
            setSessionWorkspaceFile(current, sessionId, workspaceFile),
          );
          reply('ok');
        });
      case 'releaseBound':
        return Effect.suspend(() => {
          const key = sessionKey(input);
          if (origin.bound.get(key)?.materializing === true || !origin.bound.delete(key)) {
            return Effect.sync(() => {
              reply('refused');
            });
          }
          origin.attached.delete(key);
          return harness.releaseTree(input).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                reply('ok');
              }),
            ),
          );
        });
      case 'deleteSession':
        return harness
          .delete(input, members =>
            removeTracking(input).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  closeAttachments(members);
                  subagents.forget(input);
                  for (const ref of members) {
                    const key = sessionKey(ref);
                    handoffs.delete(key);
                    origins.delete(key);
                    resolvedInteractions.delete(key);
                    composer.deleteImages(ref);
                    for (const window of windows.values()) {
                      for (const receipt of window.firstSends.values()) {
                        if (receipt.sessionKey === key) receipt.deleted = true;
                      }
                    }
                  }
                  refreshWatched();
                }),
              ),
            ),
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                reply('ok');
              }),
            ),
            Effect.catch(error =>
              error instanceof SessionCloseBlocked
                ? Effect.sync(() => {
                    reply('refused');
                  })
                : Effect.fail(error),
            ),
          );
      case 'snooze':
        return snooze(input).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              reply('ok');
            }),
          ),
        );
      case 'unarchiveSession':
        return archiveTracking(input, false).pipe(
          Effect.andThen(harness.unarchive(input)),
          Effect.tap(() =>
            Effect.sync(() => {
              reply('ok');
            }),
          ),
        );
      case 'archiveSession':
        return archiveTracking(input, true).pipe(
          Effect.andThen(
            Effect.sync(() => {
              clearSelection(input);
            }),
          ),
          Effect.andThen(harness.archive(input)),
          Effect.tap(() =>
            Effect.sync(() => {
              reply('ok');
            }),
          ),
        );
      case 'renameSession':
        return harness.rename(input, command.input.title).pipe(
          Effect.tap(() => historyWrites.get(launchTarget)!.withPermit(Effect.void)),
          Effect.tap(result =>
            Effect.sync(() => {
              reply(result ? 'ok' : 'refused');
            }),
          ),
        );
      case 'retryPrompt': {
        let accepted = false;
        const hooks = turnHooks(origin);
        return harness
          .promptTurn({
            launchTarget,
            sessionId,
            text: command.input.text,
            canBegin: () => hooks.canDispatch(input),
            onAccepted: Effect.sync(() => {
              accepted = true;
              hooks.accept(input);
              reply('accepted');
            }),
          })
          .pipe(
            Effect.matchEffect({
              onFailure: () =>
                Effect.sync(() => {
                  if (!accepted) reply('failed');
                }),
              onSuccess: () =>
                Effect.sync(() => {
                  if (!accepted) reply('refused');
                }),
            }),
          );
      }
      case 'applyDirectories':
        return Effect.gen(function* () {
          if (command.input.directories.some(path => !isAbsolute(path) || path.includes('\0'))) {
            reply('refused');
            return;
          }
          const entry = yield* trackedHistory(input);
          const directories = yield* harness.applyDirectories(input, command.input.directories, entry);
          if (directories !== undefined) {
            yield* updateTracking(input, payload => {
              const { additionalDirectories: _previous, ...rest } = payload;
              return {
                ...rest,
                ...(directories.length === 0 ? {} : { additionalDirectories: directories }),
                directoriesEdited: true,
              };
            });
          }
          reply('ok', directories === undefined ? undefined : { directoryCount: directories.length });
        });
      case 'reopenRelocated':
        return harness
          .reopenRelocated(input, command.input.cwd, command.input.allowInterruptions, trackedHistory(input))
          .pipe(
            Effect.tap(ok =>
              Effect.sync(() => {
                reply(ok ? 'ok' : 'refused');
              }),
            ),
          );
      case 'setConfig':
        return harness.setConfig(input, command.input.change).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              reply('ok');
            }),
          ),
        );
      case 'answerPermission':
      case 'answerElicitation':
        return Effect.suspend(() => {
          const root = harness.rootOf(input);
          const parent = getPromptSpan(root.launchTarget, root.sessionId);
          return Effect.sync(() => {
            reply(answerInteraction(command));
          }).pipe(
            Effect.withSpan(`hub.session.${command.op}`, {
              attributes: sessionAttributes(launchTarget, sessionId),
              ...(parent === undefined ? { root: true } : { parent }),
            }),
          );
        });
      case 'send':
      case 'steer':
      case 'queue':
        return composer.run(command, reply, turnHooks(origin));
      case 'cancel': {
        const root = harness.rootOf(input);
        const parent = getPromptSpan(root.launchTarget, root.sessionId);
        const descendants = subagents.cancelForeground(input);
        const cancel = Effect.all([composer.run(command, reply, turnHooks(origin)), descendants], {
          concurrency: 'unbounded',
          discard: true,
        });
        if (sessionKey(root) !== sessionKey(input) || parent !== undefined) {
          return cancel.pipe(Effect.withSpan('hub.session.cancel', parent === undefined ? { root: true } : { parent }));
        }
        return cancel.pipe(
          Effect.withSpan(
            'hub.session.cancel',
            command.trace === undefined ? { root: true } : { parent: Tracer.externalSpan(command.trace) },
          ),
        );
      }
      case 'editQueued':
      case 'replaceDraft':
      case 'rewind':
      case 'getImage':
      case 'uploadImage':
        return composer.run(command, reply, turnHooks(origin));
    }
  };

  const handoffInProgress = () => [...windows.values()].some(window => window.handoffRunning !== undefined);
  fork(
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      for (const launchTarget of ALL_AGENT_LAUNCH_TARGETS) {
        const snapshot = committedHarnessSnapshot(harness.registry, launchTarget);
        const candidates = selectIdleSessions({
          handoffInProgress: handoffInProgress(),
          now,
          selectedSessionId: undefined,
          snapshot,
          thresholdMs: IDLE_THRESHOLD_MS,
        });
        for (const sessionId of candidates) {
          const target = { launchTarget, sessionId };
          yield* snooze(target, () => {
            // An earlier close can yield while this Session starts work or a window selects it.
            const latest = harness.registry.get(backendHarnessSnapshotAtom(launchTarget));
            const entry = latest.sessionHistory.find(row => row.sessionId === sessionId);
            return (
              isIdleSession(
                {
                  handoffInProgress: handoffInProgress(),
                  selectedSessionId: selectedInConnectedWindow(target) ? sessionId : undefined,
                  sessionId,
                  snapshot: latest,
                },
                entry?.updatedAt,
                clock.currentTimeMillisUnsafe(),
                IDLE_THRESHOLD_MS,
              ) && latest.sessions[sessionId]?.pendingCloses === undefined
            );
          }).pipe(Effect.ignoreCause({ log: true }));
        }
      }
    }).pipe(
      Effect.delay(options.idleSweepInterval ?? Duration.millis(IDLE_SWEEP_INTERVAL_MS)),
      Effect.repeat(Schedule.forever),
      Effect.asVoid,
    ),
  );

  return {
    persistAcceptedConfig,
    refreshArchivedProjects,
    refreshHistory,
    restampWorkspace: ({ from, to, launchTarget, projectId, sessionIds }) => {
      const target = ALL_AGENT_LAUNCH_TARGETS.find(candidate => candidate === launchTarget);
      if (target === undefined) return;
      const matching = new Set(sessionIds);
      updateHarnessSnapshot(harness.registry, target, current => {
        const live = sessionIds.reduce(
          (snapshot, id) =>
            snapshot.sessions[id]?.workspaceFile === from ? setSessionWorkspaceFile(snapshot, id, to) : snapshot,
          current,
        );
        return replaceSessionHistory(
          live,
          current.sessionHistory.map(row =>
            row.projectId === projectId && row.workspaceFile === from && matching.has(row.sessionId)
              ? { ...row, workspaceFile: to }
              : row,
          ),
        );
      });
    },
    turnEndAttention: (ref, stopReason) => {
      attention(origins.get(sessionKey(ref)), { ...ref, kind: 'turn-ended', stopReason });
    },
    pendingAttention: (ref, kind) => {
      attention(origins.get(sessionKey(harness.rootOf(ref))), { ...ref, kind });
    },
    toolCall: (caller, tool, args) => {
      if (tool !== 'submit_handoff') return subagents.call(caller, tool, args);
      return Effect.sync(
        ():
          | { isError: true; result: typeof SubmitHandoffFailure.Type }
          | { isError: false; result: typeof SubmitHandoffSuccess.Type } => {
          const decoded = Schema.decodeUnknownOption(SubmitHandoffArgs)(args);
          if (decoded._tag === 'None') {
            return {
              isError: true,
              result: { message: 'Submit a valid Handoff document.', reason: 'invalid_arguments' },
            };
          }
          const pending = handoffs.get(sessionKey(caller));
          const source = harness.registry.get(backendHarnessSnapshotAtom(caller.launchTarget)).sessions[
            caller.sessionId
          ];
          if (
            pending?.acceptsDocument !== true ||
            source?.pendingClientRequest !== 'prompt' ||
            source.promptCancelRequested === true
          ) {
            return { isError: true, result: { message: 'No Handoff was requested.', reason: 'not_requested' } };
          }
          if (pending.document !== undefined) {
            return {
              isError: true,
              result: { message: 'A document was already submitted.', reason: 'already_submitted' },
            };
          }
          pending.document = renderHandoffDocument(decoded.value);
          return { isError: false, result: { message: HANDOFF_RECEIVED_TEXT } };
        },
      );
    },
    connect: ({ appSessionId, close, send, sendSettings, windowId }) =>
      Effect.gen(function* () {
        const socket: Socket = {
          feeds: new Set(),
          send,
          sender: makeFeedSender(limits, send),
        };
        sockets.add(socket);
        const known = windows.has(windowId);
        const window = windowOf(windowId);
        window.current = socket;
        if (window.appSessionId !== undefined && window.appSessionId !== appSessionId) {
          releaseStaleBound(window);
          // A fresh app inherits an offer that never reached a socket. A sent offer may have been dismissed.
          if (window.handoffCompletion?.sent === true) window.handoffCompletion = undefined;
        }
        window.appSessionId = appSessionId;
        sendHandoffCompletion(window);
        notifyAttachmentChange();
        const { expiry } = window;
        window.expiry = undefined;
        if (expiry !== undefined) yield* Fiber.interrupt(expiry);
        if (known) {
          send({
            ...(window.expiredSelection === null ? {} : { reopen: window.expiredSelection }),
            selected: window.selected ?? window.expiredSelection,
            type: 'windowRestored',
          });
        }
        const isCurrent = () => sockets.has(socket) && window.current === socket;
        const unsubscribeSettings =
          sendSettings === undefined
            ? undefined
            : harness.settings.subscribe(snapshot => {
                if (isCurrent()) sendSettings(snapshot);
              });
        const watchdog = fork(
          Effect.suspend(() => (socket.sender.stalled() ? close : Effect.void)).pipe(
            Effect.repeat(Schedule.spaced(Duration.millis(Math.max(10, limits.stallMs / 4)))),
            Effect.asVoid,
          ),
        );

        let upload: { readonly commandId: string; readonly count: number; readonly parts: string[] } | undefined;
        const decodeChunk = (chunk: CommandChunk) => {
          const reject = (status: CommandResult['status']) => {
            send({ commandId: chunk.commandId, status, type: 'commandResult' });
          };
          if (!isCurrent()) {
            reject('stale-socket');
            return;
          }
          if (chunk.index === 0) {
            if (upload !== undefined) {
              reject('refused');
              return;
            }
            upload = { commandId: chunk.commandId, count: chunk.count, parts: [] };
          }
          if (upload === undefined || upload.commandId !== chunk.commandId) {
            reject('invalid');
            return;
          }
          if (upload.count !== chunk.count || upload.parts.length !== chunk.index) {
            upload = undefined;
            reject('invalid');
            return;
          }
          upload.parts.push(chunk.data);
          if (upload.parts.length !== upload.count) return;
          const command = decodeChunkedCommand(upload.parts.join(''));
          upload = undefined;
          if (command._tag === 'None' || command.value.commandId !== chunk.commandId) {
            reject('invalid');
            return;
          }
          return command.value;
        };
        const handle = (message: SyncMessage): void => {
          switch (message.type) {
            case 'subscribe': {
              subscribe(socket, message.feed);
              return;
            }
            case 'unsubscribe': {
              socket.feeds.delete(feedKey(message.feed));
              socket.sender.unsubscribe(message.feed);
              forget(feedKey(message.feed));
              return;
            }
            case 'feedAck': {
              socket.sender.ack(message.seq);
              return;
            }
            case 'commandChunk': {
              const command = decodeChunk(message);
              if (command !== undefined) handle(command);
              return;
            }
            case 'command': {
              const reply: CommandReply = (status, details) => {
                send({
                  ...details,
                  commandId: message.commandId,
                  status,
                  type: 'commandResult',
                });
              };
              if (!isCurrent()) {
                reply('stale-socket');
              } else if (message.op === 'getFirstSendReceipt') {
                const saved = window.firstSends.get(message.input.attemptedCommandId);
                if (saved === undefined || saved.deleted === true) reply('unavailable');
                else {
                  fork(
                    Deferred.await(saved.result).pipe(
                      Effect.tap(result =>
                        Effect.sync(() => {
                          if (saved.deleted === true) reply('unavailable');
                          else {
                            const { status, ...details } = result;
                            reply(status, details);
                          }
                        }),
                      ),
                    ),
                  );
                }
              } else if (message.op === 'firstSend' || message.op === 'bindSession') {
                const { input, commandId, trace } = message;
                const { launchTarget, cwd, additionalDirectories, systemPrompt, workspaceFile } = input;
                const { generation, selectionRevision } = window;
                const firstSend = message.op === 'firstSend' ? window.firstSends.get(commandId) : undefined;
                if (firstSend !== undefined) {
                  fork(
                    Deferred.await(firstSend.result).pipe(
                      Effect.tap(result =>
                        Effect.sync(() => {
                          if (firstSend.deleted === true) reply('refused');
                          else {
                            const { status, ...details } = result;
                            reply(status === 'accepted' ? 'already-accepted' : status, details);
                          }
                        }),
                      ),
                      Effect.asVoid,
                    ),
                  );
                  return;
                }
                if (
                  !validWorkspacePaths(cwd, additionalDirectories, workspaceFile) ||
                  (message.op === 'firstSend' &&
                    message.input.text.trim() === '' &&
                    (message.input.attachments?.length ?? 0) === 0)
                ) {
                  reply('refused');
                  return;
                }
                const boundId = message.op === 'firstSend' ? message.input.boundSessionId : undefined;
                const boundKey = boundId === undefined ? undefined : sessionKey({ launchTarget, sessionId: boundId });
                if (
                  message.op === 'firstSend' &&
                  sendLocked(window, boundId === undefined ? undefined : { launchTarget, sessionId: boundId })
                ) {
                  reply('refused');
                  return;
                }
                const slot =
                  boundKey === undefined ? { materializing: message.op === 'firstSend' } : window.bound.get(boundKey);
                if (slot === undefined || (boundKey !== undefined && slot.materializing)) {
                  reply('refused');
                  return;
                }
                if (boundKey !== undefined) slot.materializing = true;
                // Each Window owns one Virtual draft. Reserve its Bound slot before starting ACP work.
                const reservation = { launchTarget, materializing: message.op === 'firstSend', socket, started: false };
                if (boundId === undefined) {
                  if (
                    window.binding?.materializing === true ||
                    window.binding?.socket === socket ||
                    [...window.bound.values()].some(bound => bound.materializing)
                  ) {
                    reply('refused');
                    return;
                  }
                  // A new request without an id supersedes an idle reservation whose response may have been lost.
                  releaseStaleBound(window);
                  window.binding = reservation;
                }
                const receipt: FirstSendReceipt = {
                  result: Deferred.makeUnsafe(),
                };
                if (message.op === 'firstSend') window.firstSends.set(commandId, receipt);
                const answer = (status: CommandResult['status'], session?: SessionKey, draftVersion?: number) => {
                  const details = {
                    ...(session === undefined ? {} : { session }),
                    ...(draftVersion === undefined ? {} : { draftVersion }),
                  };
                  const settled = Deferred.doneUnsafe(receipt.result, Effect.succeed({ status, ...details }));
                  if (!settled) return;
                  slot.materializing = false;
                  if (
                    status !== 'accepted' &&
                    status !== 'image-failed' &&
                    window.firstSends.get(commandId) === receipt
                  ) {
                    window.firstSends.delete(commandId);
                  }
                  reply(status, details);
                };
                let retryable: SessionKey | undefined;
                markActive(window);
                fork(
                  Effect.gen(function* () {
                    yield* harness.startProvider(launchTarget);
                    if (
                      window.generation !== generation ||
                      (boundKey === undefined ? window.binding !== reservation : window.bound.get(boundKey) !== slot)
                    ) {
                      answer('refused');
                      return;
                    }
                    reservation.started = true;
                    const sessionId =
                      boundId ??
                      (yield* harness.createSession(
                        launchTarget,
                        cwd,
                        {
                          additionalDirectories,
                          ...(systemPrompt === undefined ? {} : { systemPrompt }),
                          ...(workspaceFile === undefined ? {} : { workspaceFile }),
                        },
                        true,
                      ));
                    const ref = { launchTarget, sessionId };
                    const key = sessionKey(ref);
                    receipt.sessionKey = key;
                    if (
                      window.generation !== generation ||
                      (boundKey === undefined && window.binding !== reservation)
                    ) {
                      if (!isHeld(ref)) yield* harness.releaseTree(ref);
                      answer('refused');
                      return;
                    }
                    window.attached.set(key, ref);
                    window.bound.set(key, slot);
                    if (message.op === 'bindSession') {
                      answer('ok', ref);
                      return;
                    }
                    const { attachments, config, inlineImages, projectId, text } = message.input;
                    const session = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId];
                    if (
                      session?.status !== 'active' ||
                      session.cwd !== cwd ||
                      session.systemPrompt?.name !== systemPrompt?.name ||
                      session.systemPrompt?.text !== systemPrompt?.text ||
                      !sameDirectories(session.additionalDirectories, additionalDirectories)
                    ) {
                      answer('refused');
                      return;
                    }
                    updateHarnessSnapshot(harness.registry, launchTarget, current =>
                      setSessionWorkspaceFile(current, sessionId, workspaceFile),
                    );
                    const stillBound = () => window.generation === generation && window.bound.get(key) === slot;
                    retryable = ref;
                    const applied = yield* harness.configureNewSession(ref, config ?? {}, stillBound);
                    if (applied.stoppedEarly && applied.stage === 'explicit') {
                      answer('refused', stillBound() ? ref : undefined);
                      return;
                    }
                    const live = committedHarnessSnapshot(harness.registry, launchTarget).sessions[sessionId];
                    if (!stillBound() || live?.status !== 'active') {
                      answer('refused');
                      return;
                    }
                    const version = composer.initializeDraft(ref, text, attachments ?? [], inlineImages ?? []);
                    if (version === undefined) {
                      answer('image-failed', ref);
                      return;
                    }
                    const materialized = yield* historyWrites.get(launchTarget)!.withPermit(
                      Effect.gen(function* () {
                        if (!stillBound()) return false;
                        const tracked = yield* track({
                          launchTarget,
                          membership:
                            projectId === undefined ? { _tag: 'projectless' } : { _tag: 'project', projectId },
                          origin: 'created',
                          record: {
                            cwd,
                            sessionId,
                            ...normalizeSessionDirectories(live),
                            ...(live.systemPrompt === undefined ? {} : { systemPrompt: live.systemPrompt }),
                          },
                        });
                        const updatedAt = DateTime.formatIso(yield* DateTime.now);
                        if (!stillBound()) {
                          if (tracked.created) {
                            yield* withStore(store =>
                              store.deleteTrackedSession({ ...ref, revision: tracked.session.revision }),
                            ).pipe(Effect.ignore);
                          }
                          return false;
                        }
                        window.bound.delete(key);
                        harness.materialize(ref, updatedAt, tracked.session.projectId ?? undefined);
                        return true;
                      }),
                    );
                    if (!materialized) {
                      answer('refused');
                      return;
                    }
                    if (window.binding === reservation) window.binding = undefined;
                    yield* runCommand(
                      { commandId, input: { ...ref, version }, op: 'send', type: 'command' },
                      window,
                      status => {
                        const showSession = status === 'accepted' || status === 'image-failed';
                        if (showSession && window.selectionRevision === selectionRevision && isHeld(ref)) {
                          if (window.current === undefined && window.generation !== generation) {
                            // A peer held it through expiry. Remember where to reopen without renewing this attachment.
                            window.expiredSelection = ref;
                          } else {
                            select(window, ref);
                          }
                        }
                        answer(status, showSession ? ref : undefined, status === 'image-failed' ? version : undefined);
                      },
                    );
                  }).pipe(
                    Effect.catchCause(() =>
                      Effect.sync(() => {
                        const retryRef =
                          retryable !== undefined && window.bound.get(sessionKey(retryable)) === slot
                            ? retryable
                            : undefined;
                        answer('failed', retryRef);
                      }),
                    ),
                    Effect.ensuring(
                      Effect.sync(() => {
                        if (window.binding === reservation) window.binding = undefined;
                      }),
                    ),
                    Effect.withSpan(`hub.session.${message.op}`, {
                      ...(trace === undefined ? { root: true } : { parent: Tracer.externalSpan(trace) }),
                    }),
                  ),
                );
              } else if (message.op === 'listImportSessions') {
                const { cwd, cursor, launchTarget } = message.input;
                if (!isAbsolute(cwd)) {
                  reply('refused');
                  return;
                }
                markActive(window);
                fork(
                  harness.startProvider(launchTarget).pipe(
                    Effect.andThen(harness.listImports(launchTarget, cwd, cursor)),
                    Effect.matchCause({
                      onFailure: () => {
                        reply('failed');
                      },
                      onSuccess: importPage => {
                        const sessions = importPage.sessions.filter(
                          session =>
                            !subagents.wasSpawned({
                              launchTarget: message.input.launchTarget,
                              sessionId: session.sessionId,
                            }),
                        );
                        send({
                          commandId: message.commandId,
                          importPage: { _meta: importPage._meta, nextCursor: importPage.nextCursor, sessions },
                          status: 'ok',
                          type: 'commandResult',
                        });
                      },
                    }),
                    Effect.withSpan('hub.session.listImportSessions', {
                      ...(message.trace === undefined
                        ? { root: true }
                        : { parent: Tracer.externalSpan(message.trace) }),
                    }),
                  ),
                );
              } else if (message.op === 'getRpcLog') {
                send({
                  commandId: message.commandId,
                  rpcLog: rpcLogPage(harness, message.input),
                  status: 'ok',
                  type: 'commandResult',
                });
              } else if (message.op === 'checkProviderUpdate') {
                fork(
                  harness.checkProviderUpdate(message.input.launchTarget).pipe(
                    Effect.match({
                      onFailure: () => {
                        reply('failed');
                      },
                      onSuccess: distribution => {
                        send({ commandId: message.commandId, distribution, status: 'ok', type: 'commandResult' });
                      },
                    }),
                    Effect.withSpan('hub.provider.checkProviderUpdate', {
                      ...(message.trace === undefined
                        ? { root: true }
                        : { parent: Tracer.externalSpan(message.trace) }),
                    }),
                  ),
                );
              } else if (isProviderCommand(message)) {
                markActive(window);
                fork(
                  harness
                    .providerJob(
                      message.input.launchTarget,
                      message.op,
                      selectedInConnectedWindow,
                      isHeld,
                      closed => {
                        closeAttachments([closed]);
                        subagents.forget(closed);
                      },
                      trackedHistory,
                      isCurrent,
                    )
                    .pipe(
                      Effect.matchCause({
                        onFailure: () => {
                          reply('failed');
                        },
                        onSuccess: status => {
                          reply(status ?? 'ok');
                        },
                      }),
                      Effect.withSpan(`hub.provider.${message.op}`, {
                        ...(message.trace === undefined
                          ? { root: true }
                          : { parent: Tracer.externalSpan(message.trace) }),
                      }),
                    ),
                );
              } else if (
                boundElsewhere(window, message.input) ||
                (!canActOnHistory(message) && !attachedTo(window, message.input))
              ) {
                reply('not-attached');
              } else {
                markActive(window);
                let admitActivation: (() => boolean) | undefined;
                let activation: AbortController | undefined;
                let trackActivation:
                  | ((work: Effect.Effect<unknown, unknown>) => Effect.Effect<unknown, unknown>)
                  | undefined;
                if (message.op === 'activate') {
                  // Admission belongs to the socket's command order. The load belongs to the attached Session.
                  const { launchTarget, sessionId, keepSelection } = message.input;
                  const ref = { launchTarget, sessionId };
                  const key = sessionKey(ref);
                  const controller = new AbortController();
                  activation = controller;
                  const pending = activations.get(key) ?? new Set<AbortController>();
                  pending.add(controller);
                  window.awaitingActivation.add(controller);
                  activations.set(key, pending);
                  trackActivation = work =>
                    work.pipe(
                      Effect.onInterrupt(() =>
                        Effect.sync(() => {
                          reply('refused');
                        }),
                      ),
                      Effect.ensuring(
                        Effect.sync(() => {
                          pending.delete(controller);
                          window.awaitingActivation.delete(controller);
                          if (pending.size === 0) activations.delete(key);
                        }),
                      ),
                    );
                  const { generation } = window;
                  if (keepSelection !== true) window.selectionRevision += 1;
                  const revision = window.selectionRevision;
                  admitActivation = () => {
                    if (window.generation !== generation) return false;
                    window.awaitingActivation.delete(controller);
                    if (keepSelection !== true && window.selectionRevision === revision) {
                      select(window, ref);
                    } else {
                      window.attached.set(key, ref);
                      if (window.expiredSelection !== null && sessionKey(window.expiredSelection) === key) {
                        window.expiredSelection = null;
                      }
                      notifyAttachmentChange();
                    }
                    return true;
                  };
                }
                const command = runCommand(message, window, reply, admitActivation);
                fork(
                  (trackActivation?.(command) ?? command).pipe(
                    Effect.catch(error =>
                      Effect.sync(() => {
                        if (error instanceof DirectoryEditRefused) {
                          reply('refused', { directoryRefusal: error.reason });
                        } else reply('failed');
                      }),
                    ),
                    Effect.catchCause(() =>
                      Effect.sync(() => {
                        reply('failed');
                      }),
                    ),
                    Effect.asVoid,
                    effect =>
                      message.op === 'answerPermission' || message.op === 'answerElicitation' || message.op === 'cancel'
                        ? effect
                        : effect.pipe(
                            Effect.withSpan(`hub.session.${message.op}`, {
                              ...(message.trace === undefined
                                ? { root: true }
                                : { parent: Tracer.externalSpan(message.trace) }),
                            }),
                          ),
                  ),
                  { signal: activation?.signal },
                );
              }
              return;
            }
            case 'selection': {
              // A replaced socket's late frame must not overwrite what its replacement shows.
              if (
                window.current !== socket ||
                (message.selected !== null && boundElsewhere(window, message.selected))
              ) {
                return;
              }
              window.selectionRevision += 1;
              window.selected = message.selected;
              window.expiredSelection = null;
              markActive(window);
              // Switching chats keeps the earlier attachments.
              if (message.selected !== null) window.attached.set(sessionKey(message.selected), message.selected);
              notifyAttachmentChange();
            }
          }
        };

        return {
          handle,
          patchSettings: Effect.fnUntraced(function* (message: PatchSettingsFrame) {
            const status =
              sendSettings === undefined
                ? 'unavailable'
                : yield* harness.settings.patch(
                    message.resetPreferences === true ? 'resetPreferences' : message.patch,
                    isCurrent,
                  );
            if (status === 'ok' && isCurrent()) markActive(window);
            return { requestId: message.requestId, status, type: 'patchSettingsResult' } as const;
          }),
          disconnect: Effect.gen(function* () {
            unsubscribeSettings?.();
            sockets.delete(socket);
            socket.feeds.forEach(forget);
            yield* Fiber.interrupt(watchdog);
            // A replaced socket has no authority over this Window ID's attachments.
            if (window.current !== socket) return;
            window.current = undefined;
            window.expiry = fork(
              Effect.sleep(grace).pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    expire(window);
                  }),
                ),
              ),
            );
            notifyAttachmentChange();
          }),
        };
      }),
  };
});

export type SessionSync = {
  readonly refreshArchivedProjects: Effect.Effect<void>;
  readonly restampWorkspace: (restamp: WorkspaceRestamp) => void;
  readonly refreshHistory: (targets?: readonly string[]) => Effect.Effect<void>;
  readonly persistAcceptedConfig: (ref: SessionKey, configValues: ConfigOptionValues) => Effect.Effect<void>;
  readonly turnEndAttention: (
    ref: SessionKey,
    stopReason: Extract<AttentionFrame['event'], { kind: 'turn-ended' }>['stopReason'],
  ) => void;
  readonly pendingAttention: (ref: SessionKey, kind: 'elicitation' | 'permission') => void;
  readonly toolCall: (caller: SessionKey, tool: HubToolName, args: unknown) => Effect.Effect<CallResult>;
  readonly connect: (socket: {
    readonly appSessionId?: string;
    readonly close: Effect.Effect<void>;
    readonly send: (
      frame:
        | AttentionFrame
        | CommandResult
        | FeedChunkFrame
        | SelectionChangedFrame
        | { readonly reopen?: SessionKey; readonly selected: SessionKey | null; readonly type: 'windowRestored' },
    ) => void;
    readonly sendSettings?: ((frame: SettingsChangedFrame) => void) | undefined;
    readonly windowId: string;
  }) => Effect.Effect<{
    readonly disconnect: Effect.Effect<void>;
    readonly handle: (message: SyncMessage) => void;
    readonly patchSettings: (message: PatchSettingsFrame) => Effect.Effect<PatchSettingsResult>;
  }>;
};
