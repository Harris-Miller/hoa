/** Handoff lineage of a session, derived from the unified Session History (glossary: Handoff lineage). */
import { Atom } from 'effect/reactivity';

import type { AgentLaunchTarget } from '../host/agentLaunchTarget.ts';
import { handoffChainOf, handoffLineageOf, handoffSessionKey } from '../host/handoffLineage.ts';
import { unifiedSessionHistoryAtom } from './backendState.atoms.ts';

/** The session's chain and links; `undefined` when it is not in History or has no lineage at all. */
export const handoffLineageAtom = Atom.family((key: string) =>
  Atom.make(get => {
    const history = get(unifiedSessionHistoryAtom);
    const entry = history.find(row => handoffSessionKey(row.launchTarget, row.sessionId) === key);
    if (entry === undefined || (entry.handoffFrom === undefined && entry.handoffTo === undefined)) return undefined;
    return { chain: handoffChainOf(history, entry), entry, lineage: handoffLineageOf(history, entry) };
  }).pipe(Atom.withLabel(`handoffLineage:${key}`)),
);

/** The family key of one session: both its launch target and id. */
export const handoffLineageKey = (launchTarget: AgentLaunchTarget, sessionId: string): string =>
  handoffSessionKey(launchTarget, sessionId);
