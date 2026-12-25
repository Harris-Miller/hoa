/** Session lifecycle verbs that need nothing from a window: Rewind, Unarchive, Rename. */
import { acpErrorData, acpErrorMessage, RewindRefusalReason } from '@lib/effect-acp';
import { Effect, Option, Schema } from 'effect';

import { applySessionInfoTitle } from './acpSessionBootstrap.ts';
import type { BackendHarnessSnapshot } from './acpSessionBootstrap.ts';
import { requireAgentCapability } from './agentCapabilities.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { backendHarnessSnapshotAtom, modifyHarnessSnapshot, updateHarnessSnapshot } from './harnessSnapshot.ts';
import { holdsRewind, replaceSessionHistory, setSessionArchived } from './harnessStateTransitions.ts';
import { reportRequestError } from './reportRequestError.ts';
import { isAcpError } from './requestError.ts';
import {
  renameSession as renameOnAgent,
  rewindSession as rewindOnAgent,
  unarchiveSession as unarchiveOnAgent,
} from './sessionRpc.ts';
import { patchSession } from './sessionSnapshot.ts';
import { annotateSessionLogs } from './sessionTelemetry.ts';
import { rewindablePosition, trimTranscriptToCursor } from './sessionUpdateReducer.ts';
import type { SessionTranscript } from './sessionUpdateReducer.ts';
import { logSessionFailure, sessionSpan, usableHarness, usableHarnessOrSkip } from './sessionVerb.ts';
import type { Registry, SessionTarget } from './sessionVerb.ts';
import { hasWorkingSubagent } from './subagent.ts';
/** Whether the harness is usable and declares the AIR archive capability: the only case an archive RPC is sent. */
export const canCallArchive = (registry: Registry, launchTarget: AgentLaunchTarget): boolean =>
  usableHarness(registry, launchTarget)?.agentCapabilities.sessionArchive === true;

export class SessionRewindRunningTurn extends Schema.TaggedError<SessionRewindRunningTurn>()(
  'SessionRewindRunningTurn',
  {},
) {}
/** The Session cannot take an edit right now, though no Turn is running. */
export class SessionRewindUnavailable extends Schema.TaggedError<SessionRewindUnavailable>()(
  'SessionRewindUnavailable',
  { reason: Schema.Literals(['config', 'inactive', 'interaction', 'rewind']) },
) {}
export class SessionRewindCursorUnavailable extends Schema.TaggedError<SessionRewindCursorUnavailable>()(
  'SessionRewindCursorUnavailable',
  { cursorId: Schema.String },
) {}
export class SessionRewindRefused extends Schema.TaggedError<SessionRewindRefused>()('SessionRewindRefused', {
  reason: RewindRefusalReason,
}) {}

const rejectedCursorId = Schema.decodeUnknownOption(Schema.Struct({ cursorId: Schema.String }));

const isInvalidRewindCursor = (error: unknown, sessionId: string, cursorId: string): boolean => {
  if (!isAcpError(error) || error.code !== -32602) return false;
  const data = Option.getOrUndefined(rejectedCursorId(acpErrorData(error)));
  return (
    data?.cursorId === cursorId &&
    acpErrorMessage(error).endsWith(`Cursor ${cursorId} is not a rewind position of session ${sessionId}`)
  );
};

const removeRejectedCursor = (transcript: SessionTranscript, cursorId: string): SessionTranscript => {
  const cursors = new Map(transcript.cursors);
  cursors.delete(cursorId);
  return { ...transcript, cursors };
};

export const rewindSession = Effect.fn('rewindSession')(
  function* (
    registry: Registry,
    arg: SessionTarget & { readonly cursorId: string; readonly owner: string; readonly canDispatch?: () => boolean },
  ) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'rewindSession');
    if (snapshot === undefined) return false;
    if (!holdsRewind(snapshot, arg.sessionId, arg.owner)) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionRewind');
    if (
      snapshot.sessions[arg.sessionId]?.pendingClientRequest === 'prompt' ||
      hasWorkingSubagent(snapshot.subagents, arg.sessionId)
    ) {
      return yield* new SessionRewindRunningTurn({});
    }
    // Never call the agent for a cursor the transcript cannot resolve: the trim would silently do nothing.
    const transcript = snapshot.sessions[arg.sessionId]?.transcript;
    if (transcript === undefined || rewindablePosition(transcript, arg.cursorId) === undefined) {
      return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    }
    const cursor = transcript.cursors.get(arg.cursorId);
    if (cursor === undefined) return yield* new SessionRewindCursorUnavailable({ cursorId: arg.cursorId });
    const result = yield* rewindOnAgent(arg.launchTarget, arg.sessionId, arg.cursorId, arg.canDispatch).pipe(
      Effect.tapError(error =>
        Effect.sync(() => {
          if (!isInvalidRewindCursor(error, arg.sessionId, arg.cursorId)) return;
          updateHarnessSnapshot(registry, arg.launchTarget, current => {
            const session = current.sessions[arg.sessionId];
            if (
              !holdsRewind(current, arg.sessionId, arg.owner) ||
              session?.transcript.cursors.get(arg.cursorId) !== cursor
            ) {
              return current;
            }
            return {
              ...current,
              sessions: patchSession(current.sessions, arg.sessionId, existing => ({
                ...existing,
                transcript: removeRejectedCursor(existing.transcript, arg.cursorId),
              })),
            };
          });
        }),
      ),
      reportRequestError(registry, arg, '_session/rewind'),
    );
    if (result === undefined) return false;
    if (!result.rewound) return yield* new SessionRewindRefused({ reason: result.reason });
    // `false` when the trim was not applied: the caller must not restore the prompt then.
    return modifyHarnessSnapshot<boolean>(registry, arg.launchTarget, current => {
      // A run that lost its request (connection loss, inactivation) must not trim what replaced it.
      if (!holdsRewind(current, arg.sessionId, arg.owner)) return [false, current];
      const session = current.sessions[arg.sessionId];
      // The dispatched cursor: the Agent may retract it before it answers.
      const cursors = new Map(session.transcript.cursors).set(arg.cursorId, cursor);
      const trimmed = trimTranscriptToCursor({ ...session.transcript, cursors }, arg.cursorId);
      if (trimmed.items.length === session.transcript.items.length) return [false, current];
      return [
        true,
        {
          ...current,
          sessions: patchSession(current.sessions, arg.sessionId, existing => ({ ...existing, transcript: trimmed })),
        },
      ];
    });
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('rewindSession', arg)),
);

/** Unarchive: flips the flag back, then `session/unarchive` where declared (a failure is raised; the flag stays). Never opens or selects it. */
export const unarchiveSession = Effect.fn('unarchiveSession')(
  function* (registry: Registry, arg: SessionTarget) {
    yield* sessionSpan(arg);
    yield* Effect.logInfo('Unarchiving session').pipe(annotateSessionLogs(arg.launchTarget, arg.sessionId));
    updateHarnessSnapshot(registry, arg.launchTarget, current => setSessionArchived(current, arg.sessionId, false));
    if (canCallArchive(registry, arg.launchTarget)) {
      yield* unarchiveOnAgent(arg.launchTarget, arg.sessionId);
    }
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('unarchiveSession', arg)),
);

/** Rename: optimistic title patch; on RPC failure restore the previous title only if it is still the optimistic one. */
export const renameSession = Effect.fn('renameSession')(
  function* (registry: Registry, arg: SessionTarget & { readonly title: string; readonly optimistic?: false }) {
    yield* sessionSpan(arg);
    const snapshot = yield* usableHarnessOrSkip(registry, arg.launchTarget, 'renameSession');
    if (snapshot === undefined) {
      return false;
    }
    yield* requireAgentCapability(snapshot.agentCapabilities, arg.launchTarget, 'sessionRename');

    const entryFor = (current: BackendHarnessSnapshot) =>
      current.sessionHistory.find(item => item.sessionId === arg.sessionId);
    const previousTitle = entryFor(snapshot)?.title;
    const setTitle = (title: string | undefined) => {
      updateHarnessSnapshot(registry, arg.launchTarget, current =>
        replaceSessionHistory(current, applySessionInfoTitle(current.sessionHistory, arg.sessionId, title)),
      );
    };

    if (arg.optimistic === false) {
      yield* renameOnAgent(arg.launchTarget, arg.sessionId, arg.title);
      if (entryFor(registry.get(backendHarnessSnapshotAtom(arg.launchTarget)))?.title === previousTitle) {
        setTitle(arg.title);
      }
      return true;
    }

    setTitle(arg.title);
    yield* renameOnAgent(arg.launchTarget, arg.sessionId, arg.title).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (entryFor(registry.get(backendHarnessSnapshotAtom(arg.launchTarget)))?.title === arg.title) {
            setTitle(previousTitle);
          }
        }),
      ),
    );
    return true;
  },
  (effect, _registry, arg) => effect.pipe(logSessionFailure('renameSession', arg)),
);
