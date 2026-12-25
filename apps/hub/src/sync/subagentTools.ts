import { isAbsolute } from 'node:path';

import { isUsablePhase } from '@lib/orchestration/harness/acpSessionBootstrap';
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
import { buildSubagentReportText } from '@lib/orchestration/harness/subagentResult';
import { describeSubagentTargets, validateSubagentConfig } from '@lib/orchestration/harness/subagentTargets';
import {
  CancelSubagentArgs,
  MAX_SUBAGENT_WAIT_MS,
  sessionKey,
  SpawnSubagentArgs,
  WaitSubagentArgs,
} from '@lib/orchestration/protocol';
import type { HubToolName, SessionKey, SubagentRecord } from '@lib/orchestration/protocol';
import { Deferred, Effect, Option, Schema, Semaphore, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import type { HubHarness } from '../harness.ts';
import { notConnected } from '../state.ts';
import type { CallResult } from '../state.ts';

type Child = {
  readonly done: Deferred.Deferred<SubagentRecord>;
  readonly parent: SessionKey;
  readonly ref: SessionKey;
  readonly root: string;
  record: SubagentRecord;
  collect: boolean;
  cancelRequested: boolean;
  readonly background: boolean;
};

const success = (result: unknown): CallResult => ({ isError: false, result });
const failure = (reason: string, message: string, details: object = {}): CallResult => ({
  isError: true,
  result: { message, reason, ...details },
});

export const makeSubagentTools = (harness: HubHarness, fork: (effect: Effect.Effect<void>) => unknown) => {
  const { registry } = harness;
  const children = new Map<string, Child>();
  const parentLocks = new Map<string, Semaphore.Semaphore>();
  const starting = new Map<string, number>();
  const currentSession = (ref: SessionKey) =>
    committedHarnessSnapshot(registry, ref.launchTarget).sessions[ref.sessionId];
  const direct = (parent: SessionKey) =>
    [...children.values()].filter(child => sessionKey(child.parent) === sessionKey(parent));
  const rootKey = (ref: SessionKey) => sessionKey(harness.rootOf(ref));

  const work = Effect.fnUntraced(function* (child: Child) {
    const { parent, ref } = child;
    const publish = () => {
      const session = currentSession(ref);
      if (session !== undefined) {
        updateHarnessSnapshot(registry, parent.launchTarget, snapshot =>
          projectChildOnto(snapshot, ref.sessionId, session),
        );
      }
    };
    const unsubscribe = registry.subscribe(backendHarnessSnapshotAtom(ref.launchTarget), publish);
    yield* harness
      .promptTurn({ ...ref, canBegin: () => !child.cancelRequested, notifyTurnEnd: false, text: child.record.task })
      .pipe(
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
        Effect.flatMap(outcome => {
          child.record = { ...child.record, ...outcome };
          updateHarnessSnapshot(registry, parent.launchTarget, snapshot =>
            setMirrorWorkState(snapshot, ref.sessionId, { state: outcome.status }),
          );
          return Deferred.succeed(child.done, child.record);
        }),
        Effect.ensuring(Effect.sync(unsubscribe)),
      );
    yield* harness.snooze(ref).pipe(Effect.ignore);
    if (child.collect || children.get(child.record.id) !== child) return;
    const key = sessionKey(parent);
    const lock = parentLocks.get(key) ?? Semaphore.makeUnsafe(1);
    parentLocks.set(key, lock);
    yield* lock.withPermit(
      Effect.gen(function* () {
        const { status } = child.record;
        if (status === 'running') return;
        const text = buildSubagentReportText({ ...child.record, status });
        const reachable = () => currentSession(parent)?.status === 'active' && children.get(child.record.id) === child;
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

  const spawn = Effect.fnUntraced(function* (caller: SessionKey, args: typeof SpawnSubagentArgs.Type) {
    const launchTarget = knownLaunchTarget(args.launchTarget);
    if (launchTarget === undefined) return failure('unknown_launch_target', 'Unknown Provider.');
    const parent = currentSession(caller);
    const cwd = args.cwd ?? parent?.cwd;
    const directories = args.additionalDirectories ?? parent?.additionalDirectories;
    if (parent?.pendingClientRequest !== 'prompt') return failure('caller_turn_ended', 'The parent turn ended.');
    if (cwd === undefined || [cwd, ...(directories ?? [])].some(path => !isAbsolute(path) || path.includes('\0'))) {
      return failure('invalid_path', 'Expected absolute workspace paths.');
    }
    const config = args.configOptions ?? {};
    const root = rootKey(caller);
    const inFlight = starting.get(root) ?? 0;
    let depth = 0;
    let ancestor = caller;
    while (depth < 3) {
      const ancestorKey = sessionKey(ancestor);
      const link = [...children.values()].find(child => sessionKey(child.ref) === ancestorKey);
      if (link === undefined) break;
      depth += 1;
      ancestor = link.parent;
    }
    if (
      depth >= 3 ||
      inFlight + direct(caller).filter(child => child.record.status === 'running').length >= 8 ||
      inFlight +
        [...children.values()].filter(child => child.root === root && child.record.status === 'running').length >=
        24
    ) {
      return failure('start_failed', 'The live subagent limit was reached.');
    }
    starting.set(root, inFlight + 1);
    return yield* Effect.gen(function* () {
      yield* harness.startProvider(launchTarget);
      const index = registry.get(configOptionIndexAtom(launchTarget));
      const invalid =
        index === undefined
          ? Object.keys(config).length === 0
            ? undefined
            : 'The Provider has no Config option index.'
          : validateSubagentConfig(index, config);
      if (invalid !== undefined) return failure('invalid_config', invalid);
      const sessionId = yield* harness.createSession(launchTarget, cwd, {
        additionalDirectories: directories,
        parentSessionId: caller.sessionId,
      });
      const ref = { launchTarget, sessionId };
      if (
        currentSession(caller)?.pendingClientRequest !== 'prompt' ||
        currentSession(caller)?.promptCancelRequested === true
      ) {
        yield* harness.releaseTree(ref);
        return failure('caller_turn_ended', 'The parent turn ended before the child started.');
      }
      harness.linkSubagent(ref, caller);
      const applied = yield* harness.applyConfig(ref, config);
      if (
        applied.stoppedEarly ||
        currentSession(caller)?.pendingClientRequest !== 'prompt' ||
        currentSession(caller)?.promptCancelRequested === true
      ) {
        yield* harness.releaseTree(ref);
        return failure(applied.stoppedEarly ? 'invalid_config' : 'caller_turn_ended', 'The child could not start.');
      }
      const record: SubagentRecord = {
        body: '',
        config: configValuesFromOptions(currentSession(ref)?.configuration ?? []),
        description: args.description,
        id: crypto.randomUUID(),
        launchTarget,
        status: 'running',
        task: args.task.trim(),
      };
      const child: Child = {
        background: args.runInBackground === true,
        cancelRequested: false,
        collect: args.runInBackground !== true,
        done: Deferred.makeUnsafe<SubagentRecord>(),
        parent: caller,
        record,
        ref,
        root,
      };
      children.set(record.id, child);
      updateHarnessSnapshot(registry, caller.launchTarget, snapshot =>
        addChildRowToRootEntry(
          addChildMirror(snapshot, {
            childId: sessionId,
            launchTarget,
            name: record.description,
            parentId: caller.sessionId,
            task: record.task,
          }),
          caller.sessionId,
          sessionId,
        ),
      );
      fork(work(child));
      if (args.runInBackground === true) return success({ subagent: record });
      const outcome = yield* Deferred.await(child.done).pipe(Effect.timeoutOption(MAX_SUBAGENT_WAIT_MS));
      if (Option.isNone(outcome)) {
        child.collect = false;
        return success({ subagent: child.record });
      }
      const settled = outcome.value;
      const resolved =
        settled.status === 'failed'
          ? failure('child_failed', settled.body, { subagent: settled })
          : settled.status === 'cancelled'
            ? failure('child_cancelled', 'The child was cancelled.', { subagent: settled })
            : success({ subagent: settled });
      return resolved;
    }).pipe(
      Effect.catch(() => Effect.succeed(failure('start_failed', 'The child could not start.'))),
      Effect.ensuring(
        Effect.sync(() => {
          const count = starting.get(root) ?? 1;
          if (count === 1) starting.delete(root);
          else starting.set(root, count - 1);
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
        return success({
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
        return Option.isSome(args) ? yield* spawn(caller, args.value) : notConnected('Invalid subagent parameters.');
      }
      case 'cancel_subagent': {
        const args = Schema.decodeUnknownOption(CancelSubagentArgs)(input);
        if (Option.isNone(args)) return notConnected('Invalid cancellation parameters.');
        const { subagentId } = args.value;
        const child = owned(subagentId);
        if (child === undefined) return failure('unknown_subagent', 'Unknown subagent.', { unknownIds: [subagentId] });
        if (child.record.status !== 'running') {
          return success({ message: 'The child already finished.', status: 'already_finished' });
        }
        child.cancelRequested = true;
        yield* harness.cancel(child.ref).pipe(Effect.ignore);
        return success({ message: 'Cancellation requested.', status: 'cancel_requested' });
      }
      case 'wait_subagent': {
        const args = Schema.decodeUnknownOption(WaitSubagentArgs)(input);
        if (Option.isNone(args)) return notConnected('Invalid wait parameters.');
        const { ids, timeoutMs } = args.value;
        const links = ids.map(owned);
        const unknownIds = ids.filter((_, index) => links[index] === undefined);
        if (unknownIds.length > 0) return failure('unknown_subagent', 'Unknown subagent.', { unknownIds });
        const held = links.filter(child => child !== undefined);
        const all = Effect.forEach(held, child => Deferred.await(child.done), { concurrency: 'unbounded' });
        if (timeoutMs === undefined) yield* all;
        else yield* all.pipe(Effect.timeoutOption(Math.max(0, timeoutMs)));
        for (const child of held) {
          if (child.record.status !== 'running') child.collect = true;
        }
        return success({ subagents: held.map(child => child.record) });
      }
    }
  });

  const cancelForeground = (parent: SessionKey): Effect.Effect<void> =>
    Effect.suspend(() => {
      const foreground = direct(parent).filter(child => !child.background && child.record.status === 'running');
      for (const child of foreground) child.cancelRequested = true;
      return Effect.forEach(
        foreground,
        child =>
          Effect.all([harness.cancel(child.ref).pipe(Effect.ignore), cancelForeground(child.ref)], {
            concurrency: 'unbounded',
            discard: true,
          }),
        { concurrency: 'unbounded', discard: true },
      );
    });

  return {
    call,
    cancelForeground,
    forget: (root: SessionKey) => {
      const key = sessionKey(root);
      parentLocks.delete(key);
      for (const [id, child] of children) {
        if (child.root === key || sessionKey(child.ref) === key) children.delete(id);
      }
    },
  };
};
