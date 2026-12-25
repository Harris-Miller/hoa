import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { ALL_AGENT_LAUNCH_TARGETS } from '@lib/orchestration/harness/agentLaunchTarget';
import {
  backendDesiredStateAtom,
  commandCatalogAtom,
  configOptionIndexAtom,
} from '@lib/orchestration/harness/backendAtoms';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { rootAncestorId } from '@lib/orchestration/harness/subagent';
import type { SubagentSnapshot } from '@lib/orchestration/harness/subagent';
import type { FeedHolder, FeedRef, SessionFeedState, SummaryFeedState } from '@lib/orchestration/protocol';
import type { AtomRegistry } from 'effect/reactivity';

import { hubFeedsAtom } from '../host/hubControl.ts';
import { providerJobAtom } from './backendState.atoms.ts';
import { reconcileDraftEdit } from './sharedComposer.ts';

const ignoreReply = () => undefined;

/** Adapt a transport projection for existing selectors. Only the Hub can resolve an interaction. */
const holder = <H extends SessionSnapshot | SubagentSnapshot>(wire: FeedHolder<H>): H => {
  const { transcript, pendingPermission, pendingElicitation, waitingPermissions, waitingElicitations, ...data } = wire;
  return {
    ...data,
    ...(pendingPermission === undefined ? {} : { pendingPermission: { ...pendingPermission, resolve: ignoreReply } }),
    ...(pendingElicitation === undefined
      ? {}
      : { pendingElicitation: { ...pendingElicitation, resolve: ignoreReply } }),
    ...(waitingPermissions === undefined
      ? {}
      : { waitingPermissions: waitingPermissions.map(p => ({ ...p, resolve: ignoreReply })) }),
    ...(waitingElicitations === undefined
      ? {}
      : { waitingElicitations: waitingElicitations.map(p => ({ ...p, resolve: ignoreReply })) }),
    transcript: {
      ...transcript,
      cursors: new Map(transcript.cursors),
      messageIndices: new Map(transcript.messageIndices),
      toolCallIndices: new Map(transcript.toolCallIndices),
    },
  } as unknown as H;
};

export const publishHubFeed = (
  registry: AtomRegistry.AtomRegistry,
  ref: FeedRef,
  state: SessionFeedState | SummaryFeedState,
): void => {
  if (ref.kind === 'summary' && 'providers' in state) {
    const feeds = registry.get(hubFeedsAtom);
    for (const launchTarget of ALL_AGENT_LAUNCH_TARGETS) {
      const {
        agentCapabilities,
        commandCatalog,
        configOptionIndex,
        desired,
        failure,
        phase,
        requirements,
        sessions,
        sessionHistory,
      } = state.providers[launchTarget];
      updateHarnessSnapshot(registry, launchTarget, current => {
        const merged = new Map<string, SessionSnapshot>(
          Object.entries(sessions).map(([id, row]) => [
            id,
            {
              ...initialSessionSnapshot(id, row.status),
              ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
              ...(row.running ? { pendingClientRequest: 'prompt' as const } : {}),
            },
          ]),
        );
        for (const { ref: followed, state: snapshot } of feeds.values()) {
          if (
            followed.kind === 'session' &&
            followed.launchTarget === launchTarget &&
            snapshot !== undefined &&
            'session' in snapshot
          ) {
            const complete = current.sessions[followed.sessionId];
            if (snapshot.session !== null && complete !== undefined) merged.set(followed.sessionId, complete);
            else merged.delete(followed.sessionId);
          }
        }
        return {
          ...current,
          agentCapabilities,
          phase,
          sessions: Object.fromEntries(merged),
          sessionHistory,
          ...(failure === undefined ? { failure: undefined } : { failure }),
        };
      });
      if (requirements !== undefined) registry.set(providerJobAtom(launchTarget), requirements.job);
      registry.set(configOptionIndexAtom(launchTarget), configOptionIndex);
      registry.set(commandCatalogAtom(launchTarget), commandCatalog);
      registry.set(backendDesiredStateAtom(launchTarget), desired);
    }
  } else if (ref.kind === 'session' && 'draft' in state) {
    const { launchTarget, sessionId } = ref;
    reconcileDraftEdit(registry, ref, state.draft?.version ?? 0);
    updateHarnessSnapshot(registry, launchTarget, current => {
      const sessions = new Map(Object.entries(current.sessions));
      if (state.session === null) sessions.delete(sessionId);
      else sessions.set(sessionId, holder<SessionSnapshot>(state.session));
      const drafts = new Map(Object.entries(current.drafts ?? {}));
      if (state.draft === null) drafts.delete(sessionId);
      else drafts.set(sessionId, state.draft);
      const subagents = new Map(Object.entries(current.subagents));
      for (const id of subagents.keys()) {
        if (rootAncestorId(current.subagents, id) === sessionId) subagents.delete(id);
      }
      for (const [id, child] of Object.entries(state.subagents)) subagents.set(id, holder<SubagentSnapshot>(child));
      return {
        ...current,
        drafts: Object.fromEntries(drafts),
        sessions: Object.fromEntries(sessions),
        subagents: Object.fromEntries(subagents),
      };
    });
  }
};
