/**
 * What the feeds publish: JSON views of the Harness state. Callbacks stay here (Pending interactions travel as ids), Maps
 * become entry arrays, and each view is memoized by its source object so unchanged parts keep identity for diffing.
 */
import type { BackendHarnessSnapshot, SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { ALL_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  backendDesiredStateAtom,
  commandCatalogAtom,
  configOptionIndexAtom,
} from '@lib/orchestration/harness/backendAtoms';
import { backendHarnessSnapshotAtom } from '@lib/orchestration/harness/harnessSnapshot';
import type { PendingElicitation, PendingPermission } from '@lib/orchestration/harness/pendingInteractions';
import type { SessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { rootAncestorId } from '@lib/orchestration/harness/subagent';
import type { SubagentSnapshot } from '@lib/orchestration/harness/subagent';
import type { FeedRef } from '@lib/orchestration/protocol';
import type { Atom, AtomRegistry } from 'effect/reactivity';

const memoize = <A extends object, B>(view: (source: A) => B) => {
  const cache = new WeakMap<A, B>();
  return (source: A): B => {
    let cached = cache.get(source);
    if (cached === undefined) {
      cached = view(source);
      cache.set(source, cached);
    }
    return cached;
  };
};

const entries = memoize((map: ReadonlyMap<unknown, unknown>) => [...map]);

const transcriptView = memoize((transcript: SessionTranscript) => ({
  ...transcript,
  cursors: entries(transcript.cursors),
  messageIndices: entries(transcript.messageIndices),
  toolCallIndices: entries(transcript.toolCallIndices),
}));

/** Ids are per Hub process: a permission request carries none of its own. */
const permissionIds = memoize((_: PendingPermission) => crypto.randomUUID());

const permissionView = memoize((pending: PendingPermission) => ({
  id: permissionIds(pending),
  request: pending.request,
  sessionId: pending.sessionId,
}));

const elicitationView = memoize(({ id, request, sessionId }: PendingElicitation) => ({ id, request, sessionId }));

const holderView = (holder: SessionSnapshot | SubagentSnapshot) => ({
  ...holder,
  pendingElicitation: holder.pendingElicitation && elicitationView(holder.pendingElicitation),
  pendingPermission: holder.pendingPermission && permissionView(holder.pendingPermission),
  transcript: transcriptView(holder.transcript),
  waitingElicitations: holder.waitingElicitations?.map(elicitationView),
  waitingPermissions: holder.waitingPermissions?.map(permissionView),
});

const sessionView = memoize((session: SessionSnapshot) => holderView(session));
const subagentView = memoize((child: SubagentSnapshot) => holderView(child));

const sessionSummary = memoize((session: SessionSnapshot) => ({
  needsInput: session.pendingPermission !== undefined || session.pendingElicitation !== undefined,
  running: session.pendingClientRequest === 'prompt',
  status: session.status,
}));

const sessionSummaries = memoize((sessions: BackendHarnessSnapshot['sessions']) =>
  Object.fromEntries(Object.entries(sessions).map(([id, session]) => [id, sessionSummary(session)])),
);

const summaryView = (registry: AtomRegistry.AtomRegistry) => ({
  providers: Object.fromEntries(
    ALL_AGENT_LAUNCH_TARGETS.map(launchTarget => {
      const snapshot = registry.get(backendHarnessSnapshotAtom(launchTarget));
      return [
        launchTarget,
        {
          agentCapabilities: snapshot.agentCapabilities,
          commandCatalog: registry.get(commandCatalogAtom(launchTarget)),
          configOptionIndex: registry.get(configOptionIndexAtom(launchTarget)),
          desired: registry.get(backendDesiredStateAtom(launchTarget)),
          failure: snapshot.failure,
          phase: snapshot.phase,
          sessionHistory: snapshot.sessionHistory,
          sessions: sessionSummaries(snapshot.sessions),
        },
      ];
    }),
  ),
});

export const feedView = (registry: AtomRegistry.AtomRegistry, feed: FeedRef): unknown => {
  if (feed.kind === 'summary') return summaryView(registry);
  const launchTarget = feed.launchTarget as AgentLaunchTarget;
  if (!ALL_AGENT_LAUNCH_TARGETS.includes(launchTarget)) return { draft: null, session: null, subagents: {} };
  const snapshot = registry.get(backendHarnessSnapshotAtom(launchTarget));
  const session = snapshot.sessions[feed.sessionId];
  return {
    draft: snapshot.drafts?.[feed.sessionId] ?? null,
    session: session === undefined ? null : sessionView(session),
    subagents: Object.fromEntries(
      Object.entries(snapshot.subagents)
        .filter(([id]) => rootAncestorId(snapshot.subagents, id) === feed.sessionId)
        .map(([id, child]) => [id, subagentView(child)]),
    ),
  };
};

/** Every atom the views read: a change to any of them may change a feed. */
export const feedSources: readonly Atom.Atom<unknown>[] = ALL_AGENT_LAUNCH_TARGETS.flatMap(launchTarget => [
  backendHarnessSnapshotAtom(launchTarget),
  backendDesiredStateAtom(launchTarget),
  commandCatalogAtom(launchTarget),
  configOptionIndexAtom(launchTarget),
]);
