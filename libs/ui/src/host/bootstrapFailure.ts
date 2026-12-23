/**
 * Classify a failed Backend bootstrap `Cause` for the provider views.
 */
import { acpErrorMessage, isAuthRequiredError } from '@lib/effect-acp';
import { Cause, Option, Predicate } from 'effect';

import { isRecord } from '../isRecord.ts';
import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { classifyVendorAuthFailure, notAuthenticatedMessage } from './authMessages.ts';
import type { HarnessFailure } from './harnessFailure.ts';
import { isAcpError } from './requestError.ts';

const formatError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  // ACP wire errors arrive as a plain `AcpError` struct, not an `Error`, with their text redacted.
  if (isAcpError(error)) {
    return acpErrorMessage(error);
  }
  if (isRecord(error) && typeof error.message === 'string') {
    return error.message;
  }
  return JSON.stringify(error);
};

/**
 * Antigravity reports a signed-out CLI as the typed ACP `auth_required` error. When it has no models to offer, `agy`
 * drops the `model` option without saying why, which surfaces as a Config probe failure. Wording is never consulted.
 * Other providers are classified by their error text.
 */
export const classifyBootstrapFailure = (
  launchTarget: AgentLaunchTarget,
  cause: Cause.Cause<unknown>,
): HarnessFailure => {
  if (launchTarget === 'antigravity-acp') {
    const typed = Cause.findErrorOption(cause);
    if (Option.isSome(typed)) {
      if (Predicate.isTagged(typed.value, 'ConfigProbeError')) {
        return {
          _tag: 'Failed',
          message: '`agy` reported no models for your account. Run `agy -p hi` in a terminal to see why, then Recheck',
        };
      }
      return isAcpError(typed.value) && isAuthRequiredError(typed.value)
        ? { _tag: 'NotSignedIn', message: notAuthenticatedMessage('antigravity-acp') }
        : { _tag: 'Failed', message: formatError(typed.value) };
    }
    return { _tag: 'Failed', message: formatError(Cause.squash(cause)) };
  }
  return classifyVendorAuthFailure(launchTarget, formatError(Cause.squash(cause)));
};
