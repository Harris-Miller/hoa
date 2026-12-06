/**
 * **Handoff lineage** derived from History rows: the links each session records (`handoffFrom` / `handoffTo`, see
 * `historyEntry.ts`) resolved against the sessions in History. A counterpart that is no longer in History resolves to a
 * ref without an `entry`: the UI shows it as unavailable, never throws.
 */
import type { UnifiedHistoryEntry } from './acpSessionBootstrap.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { HANDOFF_MODE_DEFINITIONS } from './handoffMode.ts';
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

/** One row of the nested session list. */
export type NestedHistoryRow = {
  /** Under its Handoff source: the Handoff mode; a root whose source is gone: that it continues from one. */
  readonly caption: string | undefined;
  readonly depth: number;
  readonly entry: UnifiedHistoryEntry;
};

/**
 * `entries` in list order, each Handoff target moved to sit right under its source (children in the source's creation
 * order) one level deeper. A target whose source is not in `entries` stays at the root; its caption says the source is
 * unavailable only when it is also missing from `allEntries` (the full History), not merely from this list.
 * Cycle-safe.
 */
export const nestHandoffTargets = (
  entries: readonly UnifiedHistoryEntry[],
  allEntries: readonly UnifiedHistoryEntry[],
): readonly NestedHistoryRow[] => {
  const index = indexOf(entries);
  const known = indexOf(allEntries);
  const sourceOf = (entry: UnifiedHistoryEntry): UnifiedHistoryEntry | undefined =>
    entry.handoffFrom === undefined
      ? undefined
      : index.get(keyOf(entry.handoffFrom.launchTarget, entry.handoffFrom.sessionId));

  const children = new Map<SessionKey, UnifiedHistoryEntry[]>();
  for (const entry of entries) {
    const source = sourceOf(entry);
    if (source !== undefined && source !== entry) {
      const key = keyOf(source.launchTarget, source.sessionId);
      children.set(key, [...(children.get(key) ?? []), entry]);
    }
  }
  const position = (source: UnifiedHistoryEntry, child: UnifiedHistoryEntry): number => {
    const at = (source.handoffTo ?? []).findIndex(
      ref => ref.launchTarget === child.launchTarget && ref.sessionId === child.sessionId,
    );
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };

  const rows: NestedHistoryRow[] = [];
  const placed = new Set<SessionKey>();
  const place = (entry: UnifiedHistoryEntry, depth: number, caption: string | undefined): void => {
    const key = keyOf(entry.launchTarget, entry.sessionId);
    if (placed.has(key)) return;
    placed.add(key);
    rows.push({ caption, depth, entry });
    const kids = [...(children.get(key) ?? [])].sort((a, b) => position(entry, a) - position(entry, b));
    for (const kid of kids) {
      place(
        kid,
        depth + 1,
        kid.handoffFrom === undefined ? undefined : HANDOFF_MODE_DEFINITIONS[kid.handoffFrom.mode].label,
      );
    }
  };

  const rootCaption = (entry: UnifiedHistoryEntry): string | undefined =>
    entry.handoffFrom !== undefined && !known.has(keyOf(entry.handoffFrom.launchTarget, entry.handoffFrom.sessionId))
      ? 'Continued from an unavailable session'
      : undefined;
  for (const entry of entries) {
    if (sourceOf(entry) === undefined || sourceOf(entry) === entry) place(entry, 0, rootCaption(entry));
  }
  // Only a cycle leaves rows unplaced: surface them at the root rather than losing them.
  for (const entry of entries) place(entry, 0, undefined);
  return rows;
};

/** `nestHandoffTargets` when the setting is on; otherwise `entries` as flat root rows. */
export const handoffRowsOf = (
  entries: readonly UnifiedHistoryEntry[],
  allEntries: readonly UnifiedHistoryEntry[],
  nest: boolean,
): readonly NestedHistoryRow[] =>
  nest ? nestHandoffTargets(entries, allEntries) : entries.map(entry => ({ caption: undefined, depth: 0, entry }));
