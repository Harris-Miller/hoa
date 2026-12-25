import { isAbsolute } from 'node:path';

import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import { spawnedChildTelemetry } from '@lib/orchestration/harness/acpTelemetry';
import { supportsMcpHttp } from '@lib/orchestration/harness/agentCapabilities';
import {
  agentLaunchTargetLabel,
  knownLaunchTarget,
  MOUNTED_AGENT_LAUNCH_TARGETS,
} from '@lib/orchestration/harness/agentLaunchTarget';
import { configOptionIndexAtom } from '@lib/orchestration/harness/backendAtoms';
import { configValuesFromOptions } from '@lib/orchestration/harness/configProbe';
import {
  backendHarnessSnapshotAtom,
  committedHarnessSnapshot,
  updateHarnessSnapshot,
} from '@lib/orchestration/harness/harnessSnapshot';
import {
  addChildMirror,
  addChildRowToRootEntry,
  projectChildOnto,
  sessionTurnAction,
  setMirrorWorkState,
} from '@lib/orchestration/harness/harnessStateTransitions';
import { awaitTurnEnd, SharedDraftUnavailable } from '@lib/orchestration/harness/promptTurn';
import { getPromptSpan } from '@lib/orchestration/harness/sessionRpc';
import { MAX_LIVE_CHILDREN, MAX_LIVE_DESCENDANTS, MAX_SPAWN_DEPTH } from '@lib/orchestration/harness/subagent';
import { buildSubagentReportText } from '@lib/orchestration/harness/subagentResult';
import { describeSubagentTargets, validateSubagentConfig } from '@lib/orchestration/harness/subagentTargets';
import {
  CancelSubagentArgs,
  MAX_SUBAGENT_WAIT_MS,
  sessionKey,
  SpawnSubagentArgs,
  WaitSubagentArgs,
} from '@lib/orchestration/protocol';
import type {
  HUB_TOOL_RESULTS,
  HubToolName,
  SessionKey,
  StoreError,
  SubagentRecord,
} from '@lib/orchestration/protocol';
import { sessionAttributes } from '@lib/orchestration/telemetryKeys';
import { Deferred, Effect, Option, Schema, Semaphore, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import type { HubHarness } from '../harness.ts';
import type { makeHubStore } from '../store/hubStore.ts';

type ChildOutcome = {
  readonly body: string;
  readonly status: Exclude<SubagentRecord['status'], 'running'>;
};

type Child = {
  readonly done: Deferred.Deferred<SubagentRecord>;
  readonly parent: SessionKey;
  readonly ref: SessionKey;
  readonly root: SessionKey;
  connectionEnded: boolean;
  record: SubagentRecord;
  collect: boolean;
  cancelRequested: boolean;
  readonly background: boolean;
};

const success = <Name extends HubToolName>(result: (typeof HUB_TOOL_RESULTS)[Name]['success']['Type']) => ({
  isError: false as const,
  result,
});

const failure = <Name extends HubToolName>(result: (typeof HUB_TOOL_RESULTS)[Name]['failure']['Type']) => ({
  isError: true as const,
  result,
});

export const makeSubagentTools = (
  harness: Pick<
    HubHarness,
    | 'applyConfig'
    | 'cancel'
    | 'createSession'
    | 'linkSubagent'
    | 'promptTurn'
    | 'registry'
    | 'releaseTree'
    | 'rootOf'
    | 'snooze'
    | 'startProvider'
    | 'steerDraft'
    | 'treeOf'
  >,
  fork: (effect: Effect.Effect<void>) => unknown,
  withStore: <A>(
    use: (store: ReturnType<typeof makeHubStore>) => Effect.Effect<A, StoreError>,
  ) => Effect.Effect<A, StoreError>,
) => {
  const { registry } = harness;
  const children = new Map<string, Child>();
  const spawned = new Set<string>();
  const parentLocks = new Map<string, Semaphore.Semaphore>();
  const starting = new Set<{ parent: string; root: string }>();
  const currentSession = (ref: SessionKey) =>
    committedHarnessSnapshot(registry, ref.launchTarget).sessions[ref.sessionId];
  const direct = (parent: SessionKey) =>
    [...children.values()].filter(child => sessionKey(child.parent) === sessionKey(parent));
  const stillLinked = (child: Child) => children.get(sessionKey(child.ref)) === child;

  const settle = (child: Child, outcome: ChildOutcome) => {
    if (child.record.status !== 'running') return;
    child.record = { ...child.record, ...outcome };
    updateHarnessSnapshot(registry, child.root.launchTarget, snapshot => {
      const { sessionId } = child.ref;
      const mirror = snapshot.subagents[sessionId];
      const current =
        child.connectionEnded && mirror !== undefined
          ? projectChildOnto(snapshot, sessionId, { transcript: mirror.transcript })
          : snapshot;
      return setMirrorWorkState(current, sessionId, { state: outcome.status });
    });
    Deferred.doneUnsafe(child.done, Effect.succeed(child.record));
  };

  const work = Effect.fnUntraced(function* (child: Child) {
    const { parent, ref, root } = child;
    const attributes = sessionAttributes(ref.launchTarget, ref.sessionId, parent.sessionId);
    const publish = () => {
      if (child.connectionEnded) return;
      const session = currentSession(ref);
      if (session !== undefined) {
        updateHarnessSnapshot(registry, root.launchTarget, snapshot =>
          projectChildOnto(snapshot, ref.sessionId, session),
        );
      }
    };
    const unsubscribe = registry.subscribe(backendHarnessSnapshotAtom(ref.launchTarget), publish);
    yield* harness
      .promptTurn({
        ...ref,
        canBegin: () => !child.cancelRequested && !child.connectionEnded,
        notifyTurnEnd: false,
        text: child.record.task,
      })
      .pipe(
        Effect.annotateSpans(attributes),
        Effect.annotateLogs(attributes),
        Effect.match({
          onFailure: () =>
            child.cancelRequested
              ? { body: '', status: 'cancelled' as const }
              : { body: 'The child prompt failed.', status: 'failed' as const },
          onSuccess: result => {
            if (result._tag === 'Rejected' || result.failure !== undefined) {
              return { body: 'The child prompt failed.', status: 'failed' as const };
            }
            const body =
              currentSession(ref)?.transcript.items.findLast(item => item.kind === 'agent_message')?.text ?? '';
            return result.stopReason === 'cancelled'
              ? { body, status: 'cancelled' as const }
              : body === ''
                ? { body: 'The child ended without a message.', status: 'failed' as const }
                : { body, status: 'completed' as const };
          },
        }),
        Effect.tap(outcome =>
          Effect.sync(() => {
            settle(child, outcome);
          }),
        ),
        Effect.ensuring(Effect.sync(unsubscribe)),
      );
    if (!child.connectionEnded && stillLinked(child)) {
      yield* harness.snooze(ref).pipe(Effect.annotateSpans(attributes), Effect.annotateLogs(attributes), Effect.ignore);
    }
    if (child.collect || !stillLinked(child)) return;
    const key = sessionKey(parent);
    const lock = parentLocks.get(key) ?? Semaphore.makeUnsafe(1);
    parentLocks.set(key, lock);
    yield* lock.withPermit(
      Effect.gen(function* () {
        const { status } = child.record;
        if (status === 'running') return;
        const text = buildSubagentReportText({ ...child.record, status });
        const reachable = () => currentSession(parent)?.status === 'active' && stillLinked(child);
        const canSend = () =>
          reachable() &&
          committedHarnessSnapshot(registry, parent.launchTarget).drafts?.[parent.sessionId]?.queued === undefined;
        let claimed = false;
        const claim = () => {
          if (!reachable() || (child.collect && !claimed)) return false;
          child.collect = true;
          claimed = true;
          return true;
        };
        for (let attempts = 0; attempts < 5 && reachable(); attempts += 1) {
          const snapshot = committedHarnessSnapshot(registry, parent.launchTarget);
          if (snapshot.sessions[parent.sessionId]?.pendingClientRequest === 'prompt') {
            const action = sessionTurnAction(snapshot, parent.sessionId, {
              hasContent: true,
              steeringSupported: snapshot.agentCapabilities.steeringSupported,
            });
            if (action._tag === 'Steer' && canSend()) {
              const result = yield* harness
                .steerDraft(
                  {
                    ...parent,
                    beforeSteer: Effect.suspend(() =>
                      canSend() && claim()
                        ? Effect.void
                        : Effect.fail(new SharedDraftUnavailable({ alreadyAccepted: false })),
                    ),
                    canBegin: canSend,
                    notifyTurnEnd: false,
                    text,
                  },
                  [],
                  new Map(),
                )
                .pipe(Effect.result);
              if (result._tag === 'Success') return;
            }
            yield* awaitTurnEnd(registry, parent.launchTarget, parent.sessionId);
          }
          yield* AtomRegistry.toStream(registry, backendHarnessSnapshotAtom(parent.launchTarget)).pipe(
            Stream.filter(latest => !reachable() || latest.drafts?.[parent.sessionId]?.queued === undefined),
            Stream.runHead,
          );
          if (!claim()) return;
          const dispatched = Deferred.makeUnsafe<boolean>();
          fork(
            harness
              .promptTurn({
                ...parent,
                canBegin: canSend,
                notifyTurnEnd: false,
                onDispatched: Deferred.succeed(dispatched, true),
                text,
              })
              .pipe(Effect.ignore, Effect.ensuring(Deferred.succeed(dispatched, false))),
          );
          if (yield* Deferred.await(dispatched)) return;
          yield* Effect.sleep('250 millis');
        }
      }),
    );
  });

  const spawn = Effect.fn('startSpawnedSubagent')(function* (caller: SessionKey, args: typeof SpawnSubagentArgs.Type) {
    yield* Effect.annotateCurrentSpan(sessionAttributes(caller.launchTarget, caller.sessionId));
    const launchTarget = knownLaunchTarget(args.launchTarget);
    if (launchTarget === undefined) {
      return failure<'spawn_subagent'>({ reason: 'unknown_launch_target', message: 'Unknown Provider.' });
    }
    const parent = currentSession(caller);
    const cwd = args.cwd ?? parent?.cwd;
    const directories = args.additionalDirectories ?? parent?.additionalDirectories;
    if (parent?.pendingClientRequest !== 'prompt') {
      return failure<'spawn_subagent'>({ reason: 'caller_turn_ended', message: 'The parent turn ended.' });
    }
    if (cwd === undefined || [cwd, ...(directories ?? [])].some(path => !isAbsolute(path) || path.includes('\0'))) {
      return failure<'spawn_subagent'>({ reason: 'invalid_path', message: 'Expected absolute workspace paths.' });
    }
    const config = args.configOptions ?? {};
    const root = harness.rootOf(caller);
    const key = sessionKey(root);
    const parentKey = sessionKey(caller);
    const inFlight = [...starting].filter(start => start.root === key);
    let depth = 0;
    let ancestor = caller;
    while (depth < MAX_SPAWN_DEPTH) {
      const link = children.get(sessionKey(ancestor));
      if (link === undefined) break;
      depth += 1;
      ancestor = link.parent;
    }
    if (
      depth >= MAX_SPAWN_DEPTH ||
      inFlight.filter(start => start.parent === parentKey).length +
        direct(caller).filter(child => child.record.status === 'running').length >=
        MAX_LIVE_CHILDREN ||
      inFlight.length +
        [...children.values()].filter(child => sessionKey(child.root) === key && child.record.status === 'running')
          .length >=
        MAX_LIVE_DESCENDANTS
    ) {
      return failure<'spawn_subagent'>({ reason: 'start_failed', message: 'The live subagent limit was reached.' });
    }
    const reservation = { parent: parentKey, root: key };
    starting.add(reservation);
    let unstarted: SessionKey | undefined;
    return yield* Effect.gen(function* () {
      yield* harness.startProvider(launchTarget);
      const index = registry.get(configOptionIndexAtom(launchTarget));
      const invalid =
        index === undefined
          ? Object.keys(config).length === 0
            ? undefined
            : 'The Provider has no Config option index.'
          : validateSubagentConfig(index, config);
      if (invalid !== undefined) return failure<'spawn_subagent'>({ reason: 'invalid_config', message: invalid });
      const sessionId = yield* harness.createSession(launchTarget, cwd, {
        additionalDirectories: directories,
        parentSessionId: caller.sessionId,
      });
      const ref = { launchTarget, sessionId };
      unstarted = ref;
      const refKey = sessionKey(ref);
      spawned.add(refKey);
      yield* Effect.annotateCurrentSpan(spawnedChildTelemetry(sessionId));
      const attributes = sessionAttributes(launchTarget, sessionId, caller.sessionId);
      if (
        currentSession(caller)?.pendingClientRequest !== 'prompt' ||
        currentSession(caller)?.promptCancelRequested === true
      ) {
        return failure<'spawn_subagent'>({
          reason: 'caller_turn_ended',
          message: 'The parent turn ended before the child started.',
        });
      }
      harness.linkSubagent(ref, caller);
      const applied = yield* harness
        .applyConfig(ref, config)
        .pipe(Effect.annotateSpans(attributes), Effect.annotateLogs(attributes));
      if (
        applied.stoppedEarly ||
        currentSession(caller)?.pendingClientRequest !== 'prompt' ||
        currentSession(caller)?.promptCancelRequested === true
      ) {
        return failure<'spawn_subagent'>({
          reason: applied.stoppedEarly ? 'invalid_config' : 'caller_turn_ended',
          message: 'The child could not start.',
        });
      }
      if (currentSession(ref)?.status !== 'active') {
        return failure<'spawn_subagent'>({ reason: 'start_failed', message: 'The child session was disconnected.' });
      }
      const record: SubagentRecord = {
        body: '',
        config: configValuesFromOptions(currentSession(ref)?.configuration ?? []),
        description: args.description,
        id: sessionId,
        launchTarget,
        status: 'running',
        task: args.task.trim(),
      };
      const child: Child = {
        background: args.runInBackground === true,
        cancelRequested: false,
        collect: args.runInBackground !== true,
        connectionEnded: false,
        done: Deferred.makeUnsafe<SubagentRecord>(),
        parent: caller,
        record,
        ref,
        root,
      };
      starting.delete(reservation);
      children.set(refKey, child);
      updateHarnessSnapshot(registry, root.launchTarget, snapshot =>
        addChildMirror(snapshot, {
          childId: sessionId,
          launchTarget,
          name: record.description,
          parentId: caller.sessionId,
          task: record.task,
        }),
      );
      updateHarnessSnapshot(registry, caller.launchTarget, snapshot =>
        addChildRowToRootEntry(snapshot, caller.sessionId, sessionId),
      );
      const span = yield* Effect.currentSpan;
      unstarted = undefined;
      fork(work(child).pipe(Effect.withParentSpan(span)));
      yield* withStore(store => store.recordSessionLink({ from: caller, kind: 'subagent', to: ref })).pipe(
        Effect.catch(() => Effect.logWarning('Could not record Spawned subagent lineage')),
      );
      if (args.runInBackground === true) return success<'spawn_subagent'>({ subagent: record });
      const outcome = yield* Deferred.await(child.done).pipe(Effect.timeoutOption(MAX_SUBAGENT_WAIT_MS));
      if (Option.isNone(outcome)) {
        child.collect = false;
        return success<'spawn_subagent'>({ subagent: child.record });
      }
      const settled = outcome.value;
      const resolved =
        settled.status === 'failed'
          ? failure<'spawn_subagent'>({ reason: 'child_failed', message: settled.body, subagent: settled })
          : settled.status === 'cancelled'
            ? failure<'spawn_subagent'>({
                reason: 'child_cancelled',
                message: 'The child was cancelled.',
                subagent: settled,
              })
            : success<'spawn_subagent'>({ subagent: settled });
      return resolved;
    }).pipe(
      Effect.catch(() =>
        Effect.succeed(failure<'spawn_subagent'>({ reason: 'start_failed', message: 'The child could not start.' })),
      ),
      Effect.ensuring(
        Effect.suspend(() => {
          if (unstarted === undefined) return Effect.void;
          const attributes = sessionAttributes(unstarted.launchTarget, unstarted.sessionId, caller.sessionId);
          return harness.releaseTree(unstarted).pipe(Effect.annotateSpans(attributes), Effect.annotateLogs(attributes));
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          starting.delete(reservation);
        }),
      ),
    );
  });

  const call = Effect.fnUntraced(function* (
    caller: SessionKey,
    tool: Exclude<HubToolName, 'submit_handoff'>,
    input: unknown,
  ) {
    const owned = (id: string) => direct(caller).find(child => child.record.id === id);
    switch (tool) {
      case 'list_subagent_targets':
        return success<'list_subagent_targets'>({
          targets: describeSubagentTargets(
            MOUNTED_AGENT_LAUNCH_TARGETS.flatMap(launchTarget => {
              const snapshot = committedHarnessSnapshot(registry, launchTarget);
              const index = registry.get(configOptionIndexAtom(launchTarget));
              return index === undefined || !isUsablePhase(snapshot.phase)
                ? []
                : [
                    {
                      canSpawn: supportsMcpHttp(snapshot.initializeResult),
                      index,
                      label: agentLaunchTargetLabel(launchTarget),
                      launchTarget,
                    },
                  ];
            }),
          ),
        });
      case 'spawn_subagent': {
        const args = Schema.decodeUnknownOption(SpawnSubagentArgs)(input);
        return Option.isSome(args)
          ? yield* spawn(caller, args.value)
          : failure<'spawn_subagent'>({ reason: 'not_connected', message: 'Invalid subagent parameters.' });
      }
      case 'cancel_subagent': {
        const args = Schema.decodeUnknownOption(CancelSubagentArgs)(input);
        if (Option.isNone(args)) {
          return failure<'cancel_subagent'>({ reason: 'not_connected', message: 'Invalid cancellation parameters.' });
        }
        const { subagentId } = args.value;
        const child = owned(subagentId);
        if (child === undefined) {
          return failure<'cancel_subagent'>({
            reason: 'unknown_subagent',
            message: 'Unknown subagent.',
            unknownIds: [subagentId],
          });
        }
        if (child.record.status !== 'running') {
          return success<'cancel_subagent'>({ message: 'The child already finished.', status: 'already_finished' });
        }
        child.cancelRequested = true;
        const parent = getPromptSpan(child.root.launchTarget, child.root.sessionId);
        yield* harness
          .cancel(child.ref)
          .pipe(
            Effect.withSpan('hub.subagent.cancel', parent === undefined ? { root: true } : { parent }),
            Effect.ignore,
          );
        return success<'cancel_subagent'>({ message: 'Cancellation requested.', status: 'cancel_requested' });
      }
      case 'wait_subagent': {
        const args = Schema.decodeUnknownOption(WaitSubagentArgs)(input);
        if (Option.isNone(args)) {
          return failure<'wait_subagent'>({ reason: 'not_connected', message: 'Invalid wait parameters.' });
        }
        const { ids, timeoutMs } = args.value;
        const links = ids.map(owned);
        const unknownIds = ids.filter((_, index) => links[index] === undefined);
        if (unknownIds.length > 0) {
          return failure<'wait_subagent'>({ reason: 'unknown_subagent', message: 'Unknown subagent.', unknownIds });
        }
        const held = links.filter(child => child !== undefined);
        const all = Effect.forEach(held, child => Deferred.await(child.done), { concurrency: 'unbounded' });
        if (timeoutMs === undefined) yield* all;
        else yield* all.pipe(Effect.timeoutOption(Math.max(0, timeoutMs)));
        for (const child of held) {
          if (child.record.status !== 'running') child.collect = true;
        }
        return success<'wait_subagent'>({ subagents: held.map(child => child.record) });
      }
    }
  });

  const cancelForeground = (parent: SessionKey): Effect.Effect<void> =>
    Effect.suspend(() => {
      const foreground = direct(parent).filter(child => !child.background && child.record.status === 'running');
      for (const child of foreground) child.cancelRequested = true;
      return Effect.forEach(
        foreground,
        child => {
          const attributes = sessionAttributes(child.ref.launchTarget, child.ref.sessionId, parent.sessionId);
          return Effect.all([harness.cancel(child.ref).pipe(Effect.ignore), cancelForeground(child.ref)], {
            concurrency: 'unbounded',
            discard: true,
          }).pipe(Effect.annotateSpans(attributes), Effect.annotateLogs(attributes));
        },
        { concurrency: 'unbounded', discard: true },
      );
    });

  const connectionLost = (launchTarget: SessionKey['launchTarget']) => {
    const releases: Child[] = [];
    const affected = new Set<Child>();
    for (const child of children.values()) {
      if (child.ref.launchTarget === launchTarget) {
        child.connectionEnded = true;
        affected.add(child);
        settle(child, { body: 'The child Provider connection was lost.', status: 'failed' });
      }
    }
    const lostParents = [...children.values()].filter(child => child.parent.launchTarget === launchTarget);
    for (const child of lostParents) {
      if (child.ref.launchTarget !== launchTarget) releases.push(child);
      for (const ref of harness.treeOf(child.ref)) {
        const descendant = children.get(sessionKey(ref));
        if (descendant !== undefined) {
          descendant.collect = true;
          if (!affected.has(descendant)) {
            affected.add(descendant);
            descendant.connectionEnded = true;
            settle(descendant, { body: 'The parent Provider connection was lost.', status: 'cancelled' });
          }
        }
      }
    }
    // A child on the lost Provider is already inactive. Release only the surviving Provider branches.
    for (const child of releases) {
      const { ref, parent } = child;
      const attributes = sessionAttributes(ref.launchTarget, ref.sessionId, parent.sessionId);
      fork(harness.releaseTree(ref).pipe(Effect.annotateSpans(attributes), Effect.annotateLogs(attributes)));
    }
  };

  return {
    call,
    cancelForeground,
    connectionLost,
    wasSpawned: (ref: SessionKey) => spawned.has(sessionKey(ref)),
    forget: (root: SessionKey) => {
      // A restart may forget an untracked child just before the Provider disconnects.
      const below = new Set(harness.treeOf(root).map(sessionKey));
      for (const id of below) {
        parentLocks.delete(id);
        for (const [childKey, child] of children) {
          if (sessionKey(child.parent) === id) below.add(childKey);
        }
        const child = children.get(id);
        if (child !== undefined) {
          child.collect = true;
          settle(child, { body: 'The session ended.', status: 'cancelled' });
          children.delete(id);
        }
      }
    },
  };
};
