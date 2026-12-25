/**
 * Spawned subagent session core (libs/ui ADR 0011): a child the Harness starts on any usable launch target (including the parent's own) for a parent.
 * It is a root Session on its own target (so the Prompt turn machinery works) and a mirror in the parent's target's
 * `subagents`, kept equal to the root entry by a projection fiber for the link's lifetime. Work state is written by the
 * Harness at turn end.
 */
import type { HostServices } from '@lib/context-services';
import { resolveSessionCwd } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget, SessionRef } from '@lib/orchestration/harness/agentLaunchTarget';
import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import { closeOnAgent } from '@lib/orchestration/harness/closeOnAgent';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import { committedHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  addChildMirror,
  addChildRowToRootEntry,
  bindSession,
  dropMirror,
  dropSession,
  markSessionInactive,
  projectChildOnto,
  setMirrorWorkState,
} from '@lib/orchestration/harness/harnessStateTransitions';
import {
  describeError,
  isAcpError,
  RequestErrorDetail,
  requestErrorDetail,
} from '@lib/orchestration/harness/requestError';
import { applySessionConfigValues } from '@lib/orchestration/harness/sessionConfigChange';
import { normalizeSessionDirectories } from '@lib/orchestration/harness/sessionDirectories';
import { createSession } from '@lib/orchestration/harness/sessionRpc';
import { lastAgentMessage } from '@lib/orchestration/harness/sessionUpdateReducer';
import { MAX_SUBAGENT_TEXT_CHARS } from '@lib/orchestration/protocol';
import { ACP_CHILD_SESSION_ID, ACP_PARENT_SESSION_ID, sessionAttributes } from '@lib/orchestration/telemetryKeys';
import { Deferred, Effect, Exit, Schema, Stream } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { recordSessionLinkBestEffort } from '../../host/hubStore.ts';
import { validateSubagentConfig } from '../../host/subagentTargets.ts';
import { backendHarnessSnapshotAtom } from '../backendState.atoms.ts';
import { cancelPromptTurn, sendPromptTurn, sessionIn } from '../promptTurn.ts';
import type { PromptTurnResult } from '../promptTurn.ts';
import { usableSubagentTarget } from '../subagentTargets.atoms.ts';
import {
  allLinks,
  atMaxSpawnDepth,
  attach,
  capReached,
  childRef,
  descendantsOf,
  end,
  linkOf,
  MAX_LIVE_CHILDREN,
  MAX_LIVE_DESCENDANTS,
  MAX_SPAWN_DEPTH,
  parentRef,
  recordFinish,
  reserveSlot,
} from './links.ts';
import type { SpawnedLink, SubagentOutcome } from './links.ts';

type Registry = AtomRegistry.AtomRegistry;

/** The tool's refusal of a spawn, naming the cause for the agent. */
export class SpawnSubagentError extends Schema.TaggedError<SpawnSubagentError>()('SpawnSubagentError', {
  detail: RequestErrorDetail,
  message: Schema.String,
  /** The tool failure's closed `reason` (`caller_turn_ended` is not a spawn refusal). */
  reason: Schema.Literals(['unknown_launch_target', 'invalid_config', 'start_failed']),
}) {}

export type SpawnSubagentInput = {
  /** Replaces the parent's list when set (an empty one clears it); omitted inherits. */
  readonly additionalDirectories?: readonly string[];
  readonly configOptions: ConfigOptionValues;
  /** The child's session cwd; omitted inherits the parent's. */
  readonly cwd?: string;
  /** The mirror's name. */
  readonly description: string;
  /** The child's launch target; may be the parent's own. */
  readonly launchTarget: AgentLaunchTarget;
  readonly parent: SessionRef;
  readonly task: string;
};

export type StartedSubagent = {
  readonly childSessionId: string;
  /** Resolves once, when the child's Prompt turn ends (or the link is torn down). */
  readonly outcome: Deferred.Deferred<SubagentOutcome>;
};

const capText = (text: string): string =>
  text.length <= MAX_SUBAGENT_TEXT_CHARS
    ? text
    : `${text.slice(0, MAX_SUBAGENT_TEXT_CHARS)}\n… [truncated: the message exceeded ${MAX_SUBAGENT_TEXT_CHARS} characters]`;

const parentIsActive = (registry: Registry, parent: SessionRef): boolean => {
  return sessionIn(registry, parent.launchTarget, parent.sessionId)?.status === 'active';
};

/** Copy the child's root entry onto its mirror (no-op while either is missing or they already agree). */
const projectOnce = (registry: Registry, link: SpawnedLink): void => {
  const root = sessionIn(registry, link.childLaunchTarget, link.childSessionId);
  if (root === undefined) {
    return;
  }
  updateHarnessSnapshot(registry, link.mirrorLaunchTarget, current =>
    projectChildOnto(current, link.childSessionId, root),
  );
};

const workStateOf = (outcome: SubagentOutcome, stopReason?: string) =>
  outcome.status === 'failed'
    ? { error: outcome.text, state: 'failed' }
    : { state: outcome.status, ...(stopReason === undefined ? {} : { stopReason }) };

const hasLiveDescendants = (registry: Registry, child: SessionRef): boolean =>
  descendantsOf(registry, child).some(link => !Deferred.isDoneUnsafe(link.outcome));

/** Stamp the mirror's Work state from the link's recorded finish, once. */
const stampMirror = (registry: Registry, link: SpawnedLink, finish: NonNullable<SpawnedLink['finish']>) => {
  recordFinish(registry, childRef(link), {
    ...finish,
    stamped: true,
  });
  updateHarnessSnapshot(registry, link.mirrorLaunchTarget, current =>
    setMirrorWorkState(current, link.childSessionId, workStateOf(finish.outcome, finish.stopReason)),
  );
};

/**
 * Walk up from a link that just settled or ended: an ancestor whose own turn already ended keeps its mirror `running`
 * while it has a live descendant, and gets its finished Work state when the last one is done.
 */
const stampFinishedAncestors = (registry: Registry, link: SpawnedLink) => {
  let current = linkOf(registry, parentRef(link));
  while (current !== undefined) {
    const { finish } = current;
    if (finish !== undefined && !finish.stamped) {
      if (hasLiveDescendants(registry, childRef(current))) {
        return;
      }
      stampMirror(registry, current, finish);
    }
    current = linkOf(registry, parentRef(current));
  }
};

/**
 * Record a link's one outcome (first write wins). The winner also stamps the mirror's Work state, unless the child
 * still has live descendants: those keep it `running` and the last one to settle stamps it. Synchronous, so the fold
 * can call it from Connection lost.
 */
export const settleLink = (registry: Registry, link: SpawnedLink, outcome: SubagentOutcome, stopReason?: string) => {
  // The last streamed chunks land on the mirror before its Work state does.
  projectOnce(registry, link);
  if (Deferred.isDoneUnsafe(link.outcome)) {
    return;
  }
  const child = childRef(link);
  const finish = { outcome, stamped: false, ...(stopReason === undefined ? {} : { stopReason }) };
  recordFinish(registry, child, finish);
  // Work state first: whoever awaits the outcome then reads a finished mirror.
  if (!hasLiveDescendants(registry, child)) {
    stampMirror(registry, link, finish);
  }
  Deferred.doneUnsafe(link.outcome, Effect.succeed(outcome));
  stampFinishedAncestors(registry, link);
};

/**
 * End a link: its projection stops and it leaves the registry. The mirror stays (the transcript stays viewable) unless
 * `dropMirror`, for a child that never ran.
 */
export const endLink = Effect.fnUntraced(function* (
  registry: Registry,
  child: SessionRef,
  options: { readonly dropMirror?: true } = {},
) {
  const link = yield* end(registry, child);
  if (link === undefined) {
    return;
  }
  if (options.dropMirror === true) {
    updateHarnessSnapshot(registry, link.mirrorLaunchTarget, current => dropMirror(current, link.childSessionId));
  }
  // A link that left without settling may have been the last live descendant an ancestor was waiting on.
  stampFinishedAncestors(registry, link);
});

const outcomeOfTurn = (registry: Registry, link: SpawnedLink, result: PromptTurnResult): SubagentOutcome => {
  if (result._tag === 'Rejected') {
    return { status: 'failed', text: describeError(result.error) };
  }
  if (result.stopReason === 'cancelled') {
    return { status: 'cancelled', text: 'The subagent was cancelled.' };
  }
  if (result.stopReason === 'refusal') {
    return { status: 'failed', text: 'The subagent refused the task.' };
  }
  // The child's last message is read as committed: publish any text still held for its window.
  committedHarnessSnapshot(registry, link.childLaunchTarget);
  const transcript = sessionIn(registry, link.childLaunchTarget, link.childSessionId)?.transcript;
  return {
    status: 'completed',
    text: capText((transcript === undefined ? undefined : lastAgentMessage(transcript)) ?? ''),
  };
};

/** The child's one Prompt turn, to its outcome. Never fails: a turn that cannot run is a `failed` outcome. */
const runChildTurn = Effect.fnUntraced(function* (registry: Registry, link: SpawnedLink, task: string) {
  const exit = yield* Effect.exit(
    sendPromptTurn(registry, {
      launchTarget: link.childLaunchTarget,
      notifyTurnEnd: false,
      sessionId: link.childSessionId,
      text: task,
    }),
  );
  if (Exit.isSuccess(exit)) {
    settleLink(
      registry,
      link,
      outcomeOfTurn(registry, link, exit.value),
      exit.value._tag === 'Ended' ? exit.value.stopReason : undefined,
    );
  } else {
    settleLink(registry, link, { status: 'failed', text: describeError(exit.cause) });
  }
});

/** A spawn that did not get to run: nothing of the child is left (link, mirror, root entry, History row). */
const abandonSpawn = Effect.fnUntraced(function* (registry: Registry, child: SessionRef) {
  yield* endLink(registry, child, { dropMirror: true });
  const { agentCapabilities } = registry.get(backendHarnessSnapshotAtom(child.launchTarget));
  yield* closeOnAgent(agentCapabilities, child.launchTarget, child.sessionId).pipe(Effect.ignore);
  updateHarnessSnapshot(registry, child.launchTarget, current => dropSession(current, child.sessionId));
});

/**
 * Start a Spawned subagent session. Order matters (ADR 0011): validate, create, write the link (so a racing
 * `session/list` row is already hidden), bind the root entry, create the mirror, start the projection, apply config
 * options, then prompt with the task. Everything before the prompt is undone on failure.
 */
export const startSpawnedSubagent = Effect.fn('startSpawnedSubagent')(function* (
  registry: Registry,
  input: SpawnSubagentInput,
): Effect.fn.Return<StartedSubagent, SpawnSubagentError, HostServices> {
  const { parent } = input;
  const task = input.task.trim();
  yield* Effect.annotateCurrentSpan(sessionAttributes(input.launchTarget, parent.sessionId));
  const refuse = (message: string, reason: SpawnSubagentError['reason'] = 'start_failed') =>
    new SpawnSubagentError({ message, reason });

  if (task === '') {
    return yield* refuse('The task must not be empty.');
  }
  if (atMaxSpawnDepth(registry, parent)) {
    return yield* refuse(
      `Subagents may nest at most ${MAX_SPAWN_DEPTH} levels deep; you cannot start another subagent from here.`,
    );
  }
  const parentSnapshot = registry.get(backendHarnessSnapshotAtom(parent.launchTarget));
  if (!parentIsActive(registry, parent)) {
    return yield* refuse('The parent session is no longer active.');
  }
  const usable = usableSubagentTarget(registry, input.launchTarget);
  if (usable._tag === 'Unusable') {
    return yield* refuse(
      `${usable.reason}. Choose a listed launch target (see list_subagent_targets).`,
      'unknown_launch_target',
    );
  }
  const invalid = validateSubagentConfig(usable.index, input.configOptions);
  if (invalid !== undefined) {
    return yield* refuse(invalid, 'invalid_config');
  }
  const parentSession = parentSnapshot.sessions[parent.sessionId];
  const parentEntry = parentSnapshot.sessionHistory.find(entry => entry.sessionId === parent.sessionId);
  const cwd = input.cwd ?? resolveSessionCwd(parentSession.cwd, parentEntry?.cwd);
  // Each of cwd and Additional directories is the caller's override, else the parent's (sent only if the child's Agent is capable).
  const directories = normalizeSessionDirectories(
    input.additionalDirectories === undefined ? parentSession : { additionalDirectories: input.additionalDirectories },
  );
  if (cwd === undefined) {
    return yield* refuse('The parent session has no working directory.');
  }

  // The cap check and the slot's reservation are one synchronous step: parallel spawns cannot all pass the check
  // while `createSession` runs. The slot is released as the link is written (it counts from then), or on failure.
  const slot = reserveSlot(registry, parent);
  if (slot === undefined) {
    return yield* refuse(
      capReached(registry, parent) === 'descendants'
        ? `Your session tree already has ${MAX_LIVE_DESCENDANTS} subagents running. Wait for some to finish before starting another.`
        : `You already have ${MAX_LIVE_CHILDREN} subagents running. Wait for one to finish (wait_subagent) before starting another.`,
    );
  }
  const created = yield* createSession(input.launchTarget, cwd, {
    additionalDirectories: directories.additionalDirectories,
    parentSessionId: parent.sessionId,
  }).pipe(
    Effect.onError(() => Effect.sync(slot.release)),
    Effect.mapError(error => {
      const label = agentLaunchTargetLabel(input.launchTarget);
      // An Agent's rejection is its own text: it rides along redacted, never in the message.
      return isAcpError(error)
        ? new SpawnSubagentError({
            detail: requestErrorDetail(error),
            message: `Could not start a session on ${label}: the agent rejected it (code ${error.code})`,
            reason: 'start_failed',
          })
        : refuse(`Could not start a session on ${label}: ${describeError(error)}`);
    }),
  );
  const child = { launchTarget: input.launchTarget, sessionId: created.result.sessionId } as const;
  // The span's `acp.session.id` is the parent's: this id completes the link, so the children of a parent are findable.
  yield* Effect.annotateCurrentSpan(ACP_CHILD_SESSION_ID, child.sessionId);
  const link = slot.register({ child, description: input.description, task });
  // The hub connection can drop mid-setup (interrupting this handler): whatever was written is torn down then too.
  return yield* Effect.gen(function* () {
    if (!parentIsActive(registry, parent)) {
      yield* abandonSpawn(registry, child);
      return yield* refuse('The parent session was closed while the subagent was starting.');
    }

    updateHarnessSnapshot(registry, child.launchTarget, current => bindSession(current, created));
    // The mirror sits in the Selected session's snapshot (where its Subagent view reads); the row goes into the direct
    // parent's own root entry, which the parent's projection carries onto its mirror (ADR 0015).
    updateHarnessSnapshot(registry, link.mirrorLaunchTarget, current =>
      addChildMirror(current, {
        childId: child.sessionId,
        launchTarget: child.launchTarget,
        name: input.description,
        parentId: parent.sessionId,
        task,
      }),
    );
    updateHarnessSnapshot(registry, parent.launchTarget, current =>
      addChildRowToRootEntry(current, parent.sessionId, child.sessionId),
    );
    const projection = yield* AtomRegistry.toStream(registry, backendHarnessSnapshotAtom(child.launchTarget)).pipe(
      Stream.runForEach(() =>
        Effect.sync(() => {
          projectOnce(registry, link);
        }),
      ),
      Effect.forkDetach,
    );
    attach(registry, child, { projection });

    const configured = yield* applySessionConfigValues(registry, child, input.configOptions).pipe(
      Effect.annotateSpans(ACP_PARENT_SESSION_ID, parent.sessionId),
      Effect.annotateLogs(ACP_PARENT_SESSION_ID, parent.sessionId),
    );
    if (configured.stoppedEarly) {
      yield* abandonSpawn(registry, child);
      return yield* refuse('Could not apply the requested config options to the new subagent.');
    }

    yield* recordSessionLinkBestEffort({ from: parent, to: child, kind: 'subagent' });

    // The turn runs in the spawn's trace, but an attribute is what a query can filter on: it ties the child's turn
    // back to the parent session (ids only), also when both run on one launch target and `acp.launch_target` is the same.
    yield* Effect.forkDetach(
      runChildTurn(registry, { ...link, projection }, task).pipe(
        Effect.annotateSpans(ACP_PARENT_SESSION_ID, parent.sessionId),
        Effect.annotateLogs(ACP_PARENT_SESSION_ID, parent.sessionId),
      ),
    );
    return { childSessionId: child.sessionId, outcome: link.outcome };
  }).pipe(
    Effect.onExit(exit =>
      Exit.isSuccess(exit) || linkOf(registry, child) === undefined ? Effect.void : abandonSpawn(registry, child),
    ),
  );
});

/** A child ends with its parent: cancelled, its turn cancelled and its session closed (never deleted), the link removed. */
const endChildWork = Effect.fnUntraced(function* (registry: Registry, link: SpawnedLink, why: string) {
  const child = childRef(link);
  // Settled first, so the mirror reads cancelled rather than whatever the cancelled turn reports; a finished child keeps its state.
  settleLink(registry, link, { status: 'cancelled', text: why }, 'cancelled');
  yield* cancelPromptTurn(registry, child).pipe(Effect.ignore);
  const { agentCapabilities } = registry.get(backendHarnessSnapshotAtom(child.launchTarget));
  yield* closeOnAgent(agentCapabilities, child.launchTarget, child.sessionId).pipe(Effect.ignore);
  updateHarnessSnapshot(registry, child.launchTarget, current => markSessionInactive(current, child.sessionId));
  yield* endLink(registry, child);
});

const endChild = (registry: Registry, link: SpawnedLink, why: string) =>
  endChildWork(registry, link, why).pipe(
    Effect.annotateSpans(ACP_PARENT_SESSION_ID, link.parentSessionId),
    Effect.annotateLogs(ACP_PARENT_SESSION_ID, link.parentSessionId),
  );

/** The parent session was closed or deleted: every descendant it started ends with it, deepest first. */
export const endSpawnedChildren = Effect.fnUntraced(function* (registry: Registry, parent: SessionRef) {
  for (const link of descendantsOf(registry, parent)) {
    yield* endChild(registry, link, 'The parent session ended.');
  }
});

/**
 * Where a Spawned subagent session's mirror lives while its link is live: the Selected session's launch target
 * (an Attention event names the child under its direct parent in that snapshot).
 */
export const spawnedMirrorOf = (registry: Registry, child: SessionRef): AgentLaunchTarget | undefined =>
  linkOf(registry, child)?.mirrorLaunchTarget;

/** The parent's launch target lost its Backend connection: its sessions died with it, and so do their descendants. */
const endChildrenOfTarget = Effect.fnUntraced(function* (registry: Registry, launchTarget: AgentLaunchTarget) {
  const seen = new Set<SpawnedLink>();
  for (const link of allLinks(registry)) {
    if (link.parentLaunchTarget === launchTarget) {
      const below = descendantsOf(registry, childRef(link));
      for (const doomed of [...below, link]) {
        if (!seen.has(doomed)) {
          seen.add(doomed);
          yield* endChild(registry, doomed, 'The parent session ended.');
        }
      }
    }
  }
});

/**
 * Connection lost on `launchTarget` (the fold calls this): every child living on it has failed, and every child of a
 * parent living on it ends. Returns the work that ends the children of the lost parents.
 */
export const onLaunchTargetConnectionLost = (registry: Registry, launchTarget: AgentLaunchTarget) => {
  for (const link of allLinks(registry)) {
    if (link.childLaunchTarget === launchTarget) {
      settleLink(registry, link, {
        status: 'failed',
        text: `The connection to ${agentLaunchTargetLabel(launchTarget)} was lost.`,
      });
    }
  }
  return endChildrenOfTarget(registry, launchTarget).pipe(Effect.ignore);
};
