/**
 * **Handoff lineage** derived from History rows: the links each session records (`handoffFrom` / `handoffTo`, see
 * `historyEntry.ts`) resolved against the sessions in History. A counterpart that is no longer in History resolves to a
 * ref without an `entry`: the UI shows it as unavailable, never throws.
 */
import { Hash } from 'effect';

import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import type { HandoffRef } from './historyEntry.ts';

/** Which way a lineage link points: to the source (`from`) or to a Handoff target (`to`). */
export type HandoffLinkDirection = 'from' | 'to';
/** Where a lineage link is shown. */
export type HandoffLinkSurface = 'block' | 'chain' | 'marker';

/** A link to a counterpart session; `entry` is `undefined` when it is not in History (deleted or untracked). */
export type HandoffLineageRef = HandoffRef & { readonly entry: UnifiedHistoryEntry | undefined };

export type HandoffLineage = {
  readonly from: HandoffLineageRef | undefined;
  readonly to: readonly HandoffLineageRef[];
};

export type HandoffChainLink = {
  readonly current: boolean;
  /** `undefined`: the session is not in History (unavailable). */
  readonly entry: UnifiedHistoryEntry | undefined;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
};

export type HandoffChain = {
  /** Ancestors, the session itself, then its descendants along the most recent target of each. */
  readonly links: readonly HandoffChainLink[];
  /** Further Handoff targets of the session itself beyond the most recent one the chain follows. */
  readonly more: number;
};

type SessionKey = string;
const keyOf = (launchTarget: AgentLaunchTarget, sessionId: string): SessionKey => `${launchTarget}\u0000${sessionId}`;

/** Identifies one session by launch target and id: a session id alone is only unique per launch target. */
export const handoffSessionKey = keyOf;

/** Ties a Handoff target to the "Handed off" marker of the document that created it (the document is never stored). */
export const handoffDocumentKey = (document: string): string => String(Hash.string(document));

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

/**
 * The whole lineage line of `entry`: its ancestors via `handoffFrom`, itself, then its descendants following the most
 * recent `handoffTo` (the last) of each. Cycle-safe; an unavailable session ends its side of the chain as the last (muted) link.
 */
export const handoffChainOf = (entries: readonly UnifiedHistoryEntry[], entry: UnifiedHistoryEntry): HandoffChain => {
  const index = indexOf(entries);
  const seen = new Set<SessionKey>([keyOf(entry.launchTarget, entry.sessionId)]);
  const link = (ref: HandoffRef, found: UnifiedHistoryEntry | undefined): HandoffChainLink => ({
    current: false,
    entry: found,
    launchTarget: ref.launchTarget,
    sessionId: ref.sessionId,
  });

  const ancestors: HandoffChainLink[] = [];
  for (let ref = entry.handoffFrom; ref !== undefined;) {
    const key = keyOf(ref.launchTarget, ref.sessionId);
    if (seen.has(key)) break;
    seen.add(key);
    const found = index.get(key);
    ancestors.unshift(link(ref, found));
    ref = found?.handoffFrom;
  }

  const descendants: HandoffChainLink[] = [];
  for (let ref = entry.handoffTo?.at(-1); ref !== undefined;) {
    const key = keyOf(ref.launchTarget, ref.sessionId);
    if (seen.has(key)) break;
    seen.add(key);
    const found = index.get(key);
    descendants.push(link(ref, found));
    ref = found?.handoffTo?.at(-1);
  }

  return {
    links: [
      ...ancestors,
      { current: true, entry, launchTarget: entry.launchTarget, sessionId: entry.sessionId },
      ...descendants,
    ],
    more: Math.max(0, (entry.handoffTo?.length ?? 0) - 1),
  };
};
