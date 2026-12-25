/**
 * **Handoff lineage** derived from History rows: the links each session records (`handoffFrom` / `handoffTo`, see
 * `historyEntry.ts`) resolved against the sessions in History. A counterpart that is no longer in History resolves to a
 * ref without an `entry`: the UI shows it as unavailable, never throws.
 */
import type { UnifiedHistoryEntry } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { HANDOFF_MODE_DEFINITIONS } from '@lib/orchestration/harness/handoffMode';
import type { HandoffRef } from '@lib/orchestration/harness/historyEntry';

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

/**
 * The targets a "Handed off" marker links: every target anchored to its `submit_handoff` call (a Handoff retry shares
 * the anchor). A record written before anchors existed has none: the most recent marker (`isLast`) then links its
 * latest unanchored target, and a marker never takes a target anchored to another call.
 */
export const markerTargetsOf = (
  to: readonly HandoffLineageRef[],
  markerId: string,
  isLast: boolean,
): readonly HandoffLineageRef[] => {
  const anchored = to.filter(ref => ref.toolCallId !== undefined && handoffMarkerId(ref.toolCallId) === markerId);
  if (anchored.length > 0 || !isLast) return anchored;
  const fallback = to.findLast(ref => ref.toolCallId === undefined);
  return fallback === undefined ? [] : [fallback];
};

/** One session in a {@link HandoffChain}; `entry` is `undefined` when it is not in History. */
export type HandoffChainNode = {
  readonly current: boolean;
  readonly entry: UnifiedHistoryEntry | undefined;
  readonly launchTarget: AgentLaunchTarget;
  readonly sessionId: string;
};

/** Groups shown left to right: each group is one session, or the sibling targets of one source. */
export type HandoffChain = readonly (readonly HandoffChainNode[])[];

/**
 * The fork-aware chain around `entry`: its ancestors (root first, each one session), then at every level the sibling targets of
 * the previous session with the path node among them, then `entry`'s own targets. A session already in the chain is never repeated, so a
 * corrupt cycle ends the walk. Empty when `entry` has no lineage.
 */
export const handoffChainOf = (entries: readonly UnifiedHistoryEntry[], entry: UnifiedHistoryEntry): HandoffChain => {
  const index = indexOf(entries);
  const node = (ref: HandoffRef, current = false): HandoffChainNode => ({
    current,
    entry: index.get(keyOf(ref.launchTarget, ref.sessionId)),
    launchTarget: ref.launchTarget,
    sessionId: ref.sessionId,
  });
  const self = node({ launchTarget: entry.launchTarget, mode: 'continue', sessionId: entry.sessionId }, true);
  const selfKey = keyOf(self.launchTarget, self.sessionId);
  const seen = new Set<SessionKey>([selfKey]);
  const unseen = (refs: readonly HandoffRef[]): HandoffRef[] =>
    refs.filter(ref => {
      const key = keyOf(ref.launchTarget, ref.sessionId);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

  // Path from the root to `entry`; a session already on it ends the walk (corrupt cycle).
  const path: HandoffChainNode[] = [self];
  let cursor: UnifiedHistoryEntry | undefined = entry;
  while (cursor?.handoffFrom !== undefined) {
    const [parentRef] = unseen([cursor.handoffFrom]);
    if (parentRef === undefined) break;
    const parent = node(parentRef);
    path.unshift(parent);
    cursor = parent.entry;
  }
  const onPath = new Set(path.map(n => keyOf(n.launchTarget, n.sessionId)));

  // Below the root, each level shows every sibling target of its parent in recorded order, the path node in its place.
  const levels = path.map((pathNode, i): HandoffChainNode[] => {
    const parent = path[i - 1];
    if (parent === undefined) return [pathNode];
    const pathKey = keyOf(pathNode.launchTarget, pathNode.sessionId);
    const shown = new Set<SessionKey>();
    const parentKey = keyOf(parent.launchTarget, parent.sessionId);
    // The source's recorded targets, then any surviving entry that names it as its source: a deleted (or unlinked)
    // source loses its `handoffTo`, but its targets still record `handoffFrom`.
    const recorded = parent.entry?.handoffTo ?? [];
    const derived = entries
      .filter(
        e => e.handoffFrom !== undefined && keyOf(e.handoffFrom.launchTarget, e.handoffFrom.sessionId) === parentKey,
      )
      .map((e): HandoffRef => ({
        launchTarget: e.launchTarget,
        mode: e.handoffFrom?.mode ?? 'continue',
        sessionId: e.sessionId,
      }));
    const siblings = [...recorded, ...derived].flatMap(sibling => {
      const key = keyOf(sibling.launchTarget, sibling.sessionId);
      if (key === pathKey) {
        if (shown.has(key)) return [];
        shown.add(key);
        return [pathNode];
      }
      if (onPath.has(key) || shown.has(key)) return [];
      shown.add(key);
      return [node(sibling)];
    });
    return shown.has(pathKey) ? siblings : [...siblings, pathNode];
  });

  const children = unseen(entry.handoffTo ?? []).map(ref => node(ref));
  const hasLineage = path.length > 1 || children.length > 0;
  return !hasLineage ? [] : [...levels, ...(children.length > 0 ? [children] : [])];
};

/** One row of the nested session list. */
export type NestedHistoryRow = {
  /** Under its Handoff source: the Handoff mode; a root whose source is gone: that it continues from one. */
  readonly caption: string | undefined;
  readonly depth: number;
  readonly entry: UnifiedHistoryEntry;
};

/**
 * `entries` in list order, each Handoff target moved to sit right under its source (children in the source's recorded
 * order) one level deeper. A target whose source is not in `entries` stays at the root; its caption says the source is
 * unavailable only when it is also missing from `allEntries` (the full History), not merely from this list. Every entry
 * appears exactly once; cycle-safe.
 */
export const nestHandoffTargets = (
  entries: readonly UnifiedHistoryEntry[],
  allEntries: readonly UnifiedHistoryEntry[],
): readonly NestedHistoryRow[] => {
  const index = indexOf(entries);
  const known = indexOf(allEntries);
  // The nearest visible ancestor: archived sources between a target and it are skipped, so hiding a parent promotes
  // its children instead of detaching them. A source that is merely filtered out (not archived) still detaches.
  const sourceOf = (entry: UnifiedHistoryEntry): UnifiedHistoryEntry | undefined => {
    const visited = new Set<SessionKey>([keyOf(entry.launchTarget, entry.sessionId)]);
    let from = entry.handoffFrom;
    while (from !== undefined) {
      const key = keyOf(from.launchTarget, from.sessionId);
      if (visited.has(key)) return undefined;
      visited.add(key);
      const visible = index.get(key);
      if (visible !== undefined) return visible;
      const hidden = known.get(key);
      if (hidden?.archived !== true) return undefined;
      from = hidden.handoffFrom;
    }
    return undefined;
  };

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
    const kids = [...(children.get(key) ?? [])].toSorted((a, b) => position(entry, a) - position(entry, b));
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
