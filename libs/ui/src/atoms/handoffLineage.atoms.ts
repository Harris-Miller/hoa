import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
/** Handoff lineage of a session, derived from the unified Session History (glossary: Handoff lineage). */
import { Atom } from 'effect/reactivity';

import { handoffChainOf, handoffLineageOf, handoffSessionKey } from '../host/handoffLineage.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';

/**
 * The session's links; `undefined` when it is not in History or has no lineage at all. A counterpart missing from
 * History (deleted, or its Project no longer tracked) renders as unavailable: either way it cannot be selected.
 */
export const handoffLineageAtom = Atom.family((key: string) =>
  Atom.make(get => {
    const history = get(unifiedSessionHistoryAtom);
    const entry = history.find(row => handoffSessionKey(row.launchTarget, row.sessionId) === key);
    if (entry === undefined || (entry.handoffFrom === undefined && entry.handoffTo === undefined)) return undefined;
    return { entry, lineage: handoffLineageOf(history, entry) };
  }).pipe(Atom.withLabel(`handoffLineage:${key}`)),
);

/** The family key of one session: both its launch target and id. */
export const handoffLineageKey = (launchTarget: AgentLaunchTarget, sessionId: string): string =>
  handoffSessionKey(launchTarget, sessionId);

/** The fork-aware chain around a session (its source, sibling targets and own targets); empty without lineage. */
export const handoffChainAtom = Atom.family((key: string) =>
  Atom.make(get => {
    const history = get(unifiedSessionHistoryAtom);
    const entry = history.find(row => handoffSessionKey(row.launchTarget, row.sessionId) === key);
    return entry === undefined ? [] : handoffChainOf(history, entry);
  }).pipe(Atom.withLabel(`handoffChain:${key}`)),
);
