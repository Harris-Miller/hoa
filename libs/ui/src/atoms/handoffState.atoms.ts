import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
import type { HandoffModeChoice } from '@lib/orchestration/harness/handoffMode';
import type { Redacted } from 'effect';
/**
 * Handoff state kept in memory per source session (glossary: Handoff, Handoff retry): the saved retry after a late
 * failure, and the archive offer after a completed Handoff. Never persisted: a restart drops both. Kept apart from
 * `handoff.atoms.ts` so session deletion and Project untracking can clear it without importing the Handoff flow.
 */
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

/**
 * Locks Send (and the Idle session sweep) while a Handoff runs: set for the source turn and the target's setup, and
 * released once the target's first prompt is sent, so a background Handoff never blocks the other sessions.
 */
export const handoffInProgressAtom = Atom.make(false).pipe(Atom.keepAlive);

/** The one-at-a-time guard: set for the whole of a Handoff or retry, through the target's first turn. */
export const handoffRunningAtom = Atom.make(false).pipe(Atom.keepAlive);

/** Everything the target delivery needs, resolved when the Handoff starts and never changed after. */
export type HandoffDelivery = HandoffModeChoice & {
  /** The target session's Additional directories (target only; sent when the target Agent is capable). */
  readonly additionalDirectories: readonly string[];
  readonly background: boolean;
  readonly configValues: ConfigOptionValues;
  readonly cwd: string;
  readonly directoriesEdited: boolean;
  /** The destination Project the user picked; absent: the target inherits the source's Project and Workstream. */
  readonly projectId?: string;
  /** The source's `submit_handoff` tool call that produced the document: the "Handed off" marker its target links from. */
  readonly markerToolCallId?: string;
  /** The closing instruction of the target's first prompt, as chosen for this Handoff (kept for a retry). */
  readonly seedText: string;
  readonly targetLaunchTarget: AgentLaunchTarget;
  readonly workspaceFile: string | undefined;
};

/** Which step of the target delivery failed. */
export type HandoffFailureStage = 'unavailable' | 'create' | 'configure' | 'prompt' | 'interrupted';

export type HandoffFailure = {
  readonly message: string;
  readonly stage: HandoffFailureStage;
};

/** A failed delivery, saved so the user can retry it with no further source turn. */
export type HandoffPending = {
  readonly delivery: HandoffDelivery;
  readonly document: Redacted.Redacted;
  readonly failure: HandoffFailure;
  /** A retry attempt is running: the notice's Retry is disabled meanwhile. */
  readonly retrying: boolean;
};

/** What the source session shows for one launch target and session id. */
export type HandoffSourceState = {
  /** Offer to archive the source: its Handoff completed. */
  readonly archiveOffer: boolean;
  /** The source's Project, to drop the state when the Project is archived. */
  readonly projectId?: string;
  readonly pending?: HandoffPending;
};

export const handoffSourceKey = (launchTarget: AgentLaunchTarget, sessionId: string): string =>
  `${launchTarget}\u0000${sessionId}`;

/** State by {@link handoffSourceKey}. */
export const handoffSourcesAtom = Atom.make<Readonly<Record<string, HandoffSourceState>>>({}).pipe(Atom.keepAlive);

export const handoffSourceAtom = Atom.family((key: string) =>
  Atom.make(get => {
    const sources = get(handoffSourcesAtom);
    return Object.hasOwn(sources, key) ? sources[key] : undefined;
  }),
);

type Registry = AtomRegistry.AtomRegistry;

const isEmpty = (state: HandoffSourceState): boolean => state.pending === undefined && !state.archiveOffer;

/** Replace one source's state (dropping it once it holds nothing). */
export const updateHandoffSource = (
  registry: Registry,
  key: string,
  update: (current: HandoffSourceState | undefined) => HandoffSourceState | undefined,
): void => {
  registry.update(handoffSourcesAtom, sources => {
    const current = Object.hasOwn(sources, key) ? sources[key] : undefined;
    const next = update(current);
    const { [key]: _dropped, ...rest } = sources;
    return next === undefined || isEmpty(next) ? rest : { ...rest, [key]: next };
  });
};

/** Drop a source's saved retry and archive offer (Dismiss, delete). */
export const clearHandoffSource = (registry: Registry, launchTarget: AgentLaunchTarget, sessionId: string): void => {
  updateHandoffSource(registry, handoffSourceKey(launchTarget, sessionId), () => undefined);
};

/** Drop only the saved retry (a confirmed replace or Dismiss); an archive offer stays. */
export const clearHandoffPending = (registry: Registry, launchTarget: AgentLaunchTarget, sessionId: string): void => {
  updateHandoffSource(registry, handoffSourceKey(launchTarget, sessionId), current =>
    current === undefined ? undefined : { ...current, pending: undefined },
  );
};

/** Drop the archive offer only. */
export const clearArchiveOffer = (registry: Registry, launchTarget: AgentLaunchTarget, sessionId: string): void => {
  updateHandoffSource(registry, handoffSourceKey(launchTarget, sessionId), current =>
    current === undefined ? undefined : { ...current, archiveOffer: false },
  );
};

/** Archive a Project: drop the state of every source session that belonged to it. */
export const clearHandoffSourcesOfProject = (registry: Registry, projectId: string): void => {
  registry.update(handoffSourcesAtom, sources =>
    Object.fromEntries(Object.entries(sources).filter(([, state]) => state.projectId !== projectId)),
  );
};
