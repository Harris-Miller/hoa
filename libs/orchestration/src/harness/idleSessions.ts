/** Idle session sweep (glossary): which active Sessions of one launch target are idle enough to close. Pure. */
import { DateTime, Option } from 'effect';

import { isRewindPending } from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot, SessionSnapshot } from './acpSessionBootstrap.ts';
import { hasWorkingSubagent, sessionHasLiveWork } from './subagent.ts';

/** How often the sweep runs. */
export const IDLE_SWEEP_INTERVAL_MS = 60_000;

/** Idle threshold (glossary): how far past `updatedAt` a Session must be before the sweep may close it. */
export const IDLE_THRESHOLD_MS = 10 * 60_000;

/**
 * Live work for the sweep: a Prompt turn, pending Rewind, Background follow-up, or a running Spawned subagent mirror. Closing the parent
 * ends spawned children (`endSpawnedChildren`), so they count here; `stateUnconfirmed` subagents (no state) never do.
 */
export const sessionIsBusy = (snapshot: BackendHarnessSnapshot, session: SessionSnapshot): boolean =>
  isRewindPending(session) ||
  sessionHasLiveWork(snapshot, session) ||
  hasWorkingSubagent(snapshot.subagents, session.sessionId, 'spawned');

export type IdleCandidate = {
  readonly handoffInProgress: boolean;
  readonly selectedSessionId: string | undefined;
  readonly sessionId: string;
  readonly snapshot: BackendHarnessSnapshot;
};

/** Live-state part of the idle rule: active, not Selected, no Handoff, not busy. Time since `updatedAt` is separate. */
export const canCloseNow = ({ handoffInProgress, selectedSessionId, sessionId, snapshot }: IdleCandidate): boolean => {
  const session = sessionId in snapshot.sessions ? snapshot.sessions[sessionId] : undefined;
  return (
    session?.status === 'active' &&
    session.sessionId !== selectedSessionId &&
    !handoffInProgress &&
    !sessionIsBusy(snapshot, session)
  );
};

export const isIdleSession = (
  candidate: IdleCandidate,
  updatedAt: string | undefined,
  now: number,
  thresholdMs: number,
): boolean =>
  candidate.snapshot.agentCapabilities.sessionClose &&
  now - (Option.getOrUndefined(DateTime.make(updatedAt ?? ''))?.epochMilliseconds ?? Number.NaN) > thresholdMs &&
  canCloseNow(candidate);

export type SelectIdleSessionsInput = {
  readonly handoffInProgress: boolean;
  readonly now: number;
  readonly selectedSessionId: string | undefined;
  readonly snapshot: BackendHarnessSnapshot;
  readonly thresholdMs: number;
};

/** Ids of the Sessions the sweep should close now on this launch target's snapshot. */
export const selectIdleSessions = ({
  handoffInProgress,
  now,
  selectedSessionId,
  snapshot,
  thresholdMs,
}: SelectIdleSessionsInput): readonly string[] => {
  if (handoffInProgress || !snapshot.agentCapabilities.sessionClose) {
    return [];
  }
  return snapshot.sessionHistory.flatMap(entry => {
    const candidate = { handoffInProgress, selectedSessionId, sessionId: entry.sessionId, snapshot };
    return isIdleSession(candidate, entry.updatedAt, now, thresholdMs) ? [entry.sessionId] : [];
  });
};
