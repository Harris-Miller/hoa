import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { renderHandoffDocument } from '@lib/orchestration/harness/handoffDocument';
import { HANDOFF_RECEIVED_TEXT } from '@lib/orchestration/harness/handoffToolCall';
/**
 * How a Handoff receives its document: the source session's agent calls the hub's `submit_handoff` tool, which lands
 * here as a tool call from that session. Only a call made while the Handoff is waiting counts, so output from earlier
 * turns can never be picked up and nothing is parsed out of the transcript.
 */
import { SubmitHandoffArgs } from '@lib/orchestration/protocol';
import { Deferred, Effect } from 'effect';
import type { Scope } from 'effect';

import { appOrchestratedAgentsEnabledAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { hubToolHandler, toolFailure, toolSuccess } from './hubToolHandler.ts';

const key = (launchTarget: AgentLaunchTarget, sessionId: string) => `${launchTarget}\u0000${sessionId}`;

const pending = new Map<string, Deferred.Deferred<string>>();

/** Wait for `sessionId`'s `submit_handoff` until the Scope closes; the Deferred holds the document. */
export const expectHandoff = (
  launchTarget: AgentLaunchTarget,
  sessionId: string,
): Effect.Effect<Deferred.Deferred<string>, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const deferred = Deferred.makeUnsafe<string>();
      pending.set(key(launchTarget, sessionId), deferred);
      return deferred;
    }),
    deferred =>
      Effect.sync(() => {
        // Only its own: an overlapping Handoff on the same session may have replaced it.
        if (pending.get(key(launchTarget, sessionId)) === deferred) {
          pending.delete(key(launchTarget, sessionId));
        }
      }),
  );

export const submitHandoffHandler = hubToolHandler<'submit_handoff', typeof SubmitHandoffArgs.Type>(
  SubmitHandoffArgs,
  (args, caller, { registry }) =>
    Effect.gen(function* () {
      const waiting = pending.get(key(caller.launchTarget, caller.sessionId));
      if (waiting === undefined) {
        // Checked after the pending Handoff, so one already requested can finish if the setting is switched off.
        if (!registry.get(appOrchestratedAgentsEnabledAtom)) {
          return toolFailure<'submit_handoff'>({
            message: 'Handoff is disabled in Settings.',
            reason: 'not_requested',
          });
        }
        return toolFailure<'submit_handoff'>({
          message: 'No handoff was requested for this session, so nothing was submitted.',
          reason: 'not_requested',
        });
      }
      return (yield* Deferred.succeed(waiting, renderHandoffDocument(args)))
        ? toolSuccess<'submit_handoff'>({ message: HANDOFF_RECEIVED_TEXT })
        : toolFailure<'submit_handoff'>({
            message: 'A handoff document was already submitted.',
            reason: 'already_submitted',
          });
    }),
);
