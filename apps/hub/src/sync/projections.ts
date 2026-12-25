/**
 * What the feeds publish: JSON views of the Harness state. Callbacks stay here (Pending interactions travel as ids), Maps
 * become entry arrays, and each view is memoized by its source object so unchanged parts keep identity for diffing.
 */
import type {
  BackendHarnessSnapshot,
  SessionSnapshot,
  SharedComposerDraft,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { ALL_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  backendDesiredStateAtom,
  commandCatalogAtom,
  configOptionIndexAtom,
} from '@lib/orchestration/harness/backendAtoms';
import { backendHarnessSnapshotAtom } from '@lib/orchestration/harness/harnessSnapshot';
import { hasPendingInteraction } from '@lib/orchestration/harness/pendingInteractions';
import type { PendingElicitation, PendingPermission } from '@lib/orchestration/harness/pendingInteractions';
import type { SessionTranscript } from '@lib/orchestration/harness/sessionUpdateReducer';
import { rootAncestorId, sessionHasLiveWork, subagentRollUp } from '@lib/orchestration/harness/subagent';
import type { SubagentSnapshot } from '@lib/orchestration/harness/subagent';
import type {
  FeedHolder,
  FeedRef,
  ProviderRequirements,
  SessionFeedState,
  SummaryFeedState,
} from '@lib/orchestration/protocol';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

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
  items: transcript.items.map(item =>
    item.kind === 'user_message' && item.images !== undefined
      ? {
          ...item,
          images: item.images.map(image => {
            if (image.uri?.startsWith('file:') !== true) return image;
            const { previewDataUrl: _preview, ...reference } = image;
            return reference;
          }),
        }
      : item,
  ),
  messageIndices: entries(transcript.messageIndices),
  toolCallIndices: entries(transcript.toolCallIndices),
}));

/** Ids are per Hub process: a permission request carries none of its own. */
export const permissionView = memoize((pending: PendingPermission) => ({
  id: crypto.randomUUID(),
  request: pending.request,
  sessionId: pending.sessionId,
}));

const elicitationView = memoize(({ id, request, sessionId }: PendingElicitation) => ({ id, request, sessionId }));

const holderViewOf = memoize((holder: SessionSnapshot | SubagentSnapshot) => ({
  ...holder,
  pendingElicitation: holder.pendingElicitation && elicitationView(holder.pendingElicitation),
  pendingPermission: holder.pendingPermission && permissionView(holder.pendingPermission),
  transcript: transcriptView(holder.transcript),
  waitingElicitations: holder.waitingElicitations?.map(elicitationView),
  waitingPermissions: holder.waitingPermissions?.map(permissionView),
}));

const holderView = holderViewOf as <H extends SessionSnapshot | SubagentSnapshot>(holder: H) => FeedHolder<H>;

/** By snapshot, not by Session: a row also reflects its Subagent sessions. */
const sessionSummaries = memoize((snapshot: BackendHarnessSnapshot) =>
  Object.fromEntries(
    Object.entries(snapshot.sessions).map(([id, session]) => {
      const running = sessionHasLiveWork(snapshot, session);
      return [
        id,
        {
          ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
          needsInput: hasPendingInteraction(session) || subagentRollUp(snapshot.subagents, id).needsInput,
          relocationBusy: session.pendingClientRequest !== undefined || running,
          running,
          status: session.status,
        },
      ];
    }),
  ),
);

export const providerRequirementsAtom = Atom.family((_target: AgentLaunchTarget) =>
  Atom.make<ProviderRequirements>({ job: { _tag: 'Idle' }, latest: { _tag: 'Idle' } }).pipe(Atom.keepAlive),
);

const summaryView = (registry: AtomRegistry.AtomRegistry): SummaryFeedState => ({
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
          requirements: registry.get(providerRequirementsAtom(launchTarget)),
          sessionHistory: snapshot.sessionHistory,
          sessions: sessionSummaries(snapshot),
        },
      ];
    }),
  ) as SummaryFeedState['providers'],
});

const draftView = memoize(({ accepted: _accepted, ...draft }: SharedComposerDraft) => draft);

const sendReceipts = memoize((accepted: NonNullable<SharedComposerDraft['accepted']>) =>
  [...accepted].map(([draftVersion, receipt]) => ({ ...receipt, draftVersion })),
);

export const feedView = (
  registry: AtomRegistry.AtomRegistry,
  feed: FeedRef,
  handoff: Pick<SessionFeedState, 'handoffReady' | 'handoffDocument' | 'handoffLocksSend'>,
): SessionFeedState | SummaryFeedState => {
  if (feed.kind === 'summary') return summaryView(registry);
  const snapshot = registry.get(backendHarnessSnapshotAtom(feed.launchTarget));
  const session = snapshot.sessions[feed.sessionId];
  const draft = snapshot.drafts?.[feed.sessionId];
  return {
    ...(draft?.accepted === undefined ? {} : { acceptedSends: sendReceipts(draft.accepted) }),
    draft: draft === undefined ? null : draftView(draft),
    ...handoff,
    session: session === undefined ? null : holderView(session),
    subagents: Object.fromEntries(
      Object.entries(snapshot.subagents)
        .filter(([id]) => rootAncestorId(snapshot.subagents, id) === feed.sessionId)
        .map(([id, child]) => [id, holderView(child)]),
    ),
  };
};

/** Every atom the views read: a change to any of them may change a feed. */
export const feedSources: readonly Atom.Atom<unknown>[] = ALL_AGENT_LAUNCH_TARGETS.flatMap(launchTarget => [
  backendHarnessSnapshotAtom(launchTarget),
  backendDesiredStateAtom(launchTarget),
  commandCatalogAtom(launchTarget),
  configOptionIndexAtom(launchTarget),
  providerRequirementsAtom(launchTarget),
]);
