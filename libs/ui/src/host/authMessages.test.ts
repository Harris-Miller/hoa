import { assert, describe, it } from '@effect/vitest';

import { classifyVendorAuthFailure, notAuthenticatedMessage } from './authMessages.ts';

const TEXT_CLASSIFIED_TARGETS = ['claude-agent-acp', 'codex-acp', 'cursor-acp'] as const;

describe('classifyVendorAuthFailure', () => {
  it('classifies known auth failures as NotSignedIn with the instruction text', () => {
    for (const launchTarget of TEXT_CLASSIFIED_TARGETS) {
      for (const message of ['Authentication required', 'not logged in', 'login required']) {
        assert.deepStrictEqual(classifyVendorAuthFailure(launchTarget, message), {
          _tag: 'NotSignedIn',
          message: notAuthenticatedMessage(launchTarget),
        });
      }
    }
  });

  it('keeps ordinary failures Failed even when they mention signing in', () => {
    for (const message of [
      '401 Unauthorized from proxy',
      'invalid api key',
      'Could not log in to the telemetry endpoint',
      'failed to sign in the commit',
    ]) {
      assert.deepStrictEqual(classifyVendorAuthFailure('codex-acp', message), { _tag: 'Failed', message });
    }
  });
});
