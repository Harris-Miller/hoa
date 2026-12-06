/**
 * **Handoff lineage** derived from History rows: the links each session records (`handoffFrom` / `handoffTo`, see
 * `historyEntry.ts`) resolved against the sessions in History. A counterpart that is no longer in History resolves to a
 * ref without an `entry`: the UI shows it as unavailable, never throws.
 */
import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { HandoffRef } from './historyEntry.ts';

/** Which way a lineage link points: to the source (`from`) or to a Handoff target (`to`). */
export type HandoffLinkDirection = 'from' | 'to';
/** Where a lineage link is shown. */
export type HandoffLinkSurface = 'block' | 'marker';

/** A link to a counterpart session; `entry` is `undefined` when it is not in History (deleted or untracked). */
export type HandoffLineageRef = HandoffRef & { readonly entry: UnifiedHistoryEntry | undefined };

export type HandoffLineage = {
  readonly from: HandoffLineageRef | undefined;
  readonly to: readonly HandoffLineageRef[];
};

type SessionKey = string;
const keyOf = (launchTarget: AgentLaunchTarget, sessionId: string): SessionKey => `${launchTarget}\u0000${sessionId}`;

/** Identifies one session by launch target and id: a session id alone is only unique per launch target. */
export const handoffSessionKey = keyOf;

/** The id of the "Handed off" marker a `submit_handoff` tool call produces: what a source's lineage link names. */
export const handoffMarkerId = (toolCallId: string): string => `handoff:${toolCallId}`;

const indexOf = (entries: readonly UnifiedHistoryEntry[]): ReadonlyMap<SessionKey, UnifiedHistoryEntry> =>
  new Map(entries.map(entry => [keyOf(entry.launchTarget, entry.sessionId), entry]));

const resolve = (index: ReadonlyMap<SessionKey, UnifiedHistoryEntry>, ref: HandoffRef): HandoffLineageRef => ({
  ...ref,
  entry: index.get(keyOf(ref.launchTarget, ref.sessionId)),
});

/** The links `entry` records, each resolved against `entries`. */
export const handoffLineageOf = (
  entries: readonly UnifiedHistoryEntry[],
  entry: UnifiedHistoryEntry,
): HandoffLineage => {
  const index = indexOf(entries);
  return {
    from: entry.handoffFrom === undefined ? undefined : resolve(index, entry.handoffFrom),
    to: (entry.handoffTo ?? []).map(ref => resolve(index, ref)),
  };
};
