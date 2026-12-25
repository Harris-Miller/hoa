import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot, initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { BackendHarnessSnapshot, SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { NO_AGENT_CAPABILITIES } from '@lib/orchestration/harness/agentCapabilities';
import { initialSpawnedSubagentSnapshot, withSubagentWorkState, WORK_STATE } from '@lib/orchestration/harness/subagent';

import { canApplySessionDirectoriesLive, sessionDirectoriesBusyReason } from './sessionDirectoriesLive.ts';

const snapshot = (): BackendHarnessSnapshot => ({
  ...initialBackendHarnessSnapshot(),
  agentCapabilities: { ...NO_AGENT_CAPABILITIES, sessionAdditionalDirectories: true, sessionLoad: true },
});
const session = (patch: Partial<SessionSnapshot> = {}): SessionSnapshot => ({
  ...initialSessionSnapshot('s1', 'active'),
  ...patch,
});

describe('sessionDirectoriesBusyReason', () => {
  it('is defined when busy even if the Agent cannot reload (record-only edit would desync)', () => {
    const plain = { ...snapshot(), agentCapabilities: NO_AGENT_CAPABILITIES };
    assert.isDefined(sessionDirectoriesBusyReason(plain, session({ pendingClientRequest: 'prompt' })));
    assert.isUndefined(sessionDirectoriesBusyReason(plain, session()));
    assert.isUndefined(
      sessionDirectoriesBusyReason(plain, session({ status: 'inactive', pendingClientRequest: 'prompt' })),
    );
  });
});

describe('canApplySessionDirectoriesLive', () => {
  it('is true for an idle active session', () => {
    assert.isTrue(canApplySessionDirectoriesLive(snapshot(), session()));
  });
  it('is false while a prompt, config change or pending interaction is in flight', () => {
    assert.isFalse(canApplySessionDirectoriesLive(snapshot(), session({ pendingClientRequest: 'prompt' })));
    assert.isFalse(canApplySessionDirectoriesLive(snapshot(), session({ pendingClientRequest: 'config' })));
    assert.isDefined(sessionDirectoriesBusyReason(snapshot(), session({ pendingClientRequest: 'prompt' })));
  });
  it('is false while a subagent is working', () => {
    const child = withSubagentWorkState(initialSpawnedSubagentSnapshot('c1', 's1', 'codex-acp'), {
      state: WORK_STATE.running,
    });
    assert.isFalse(canApplySessionDirectoriesLive({ ...snapshot(), subagents: { c1: child } }, session()));
  });
  it('is false for an inactive session and an Agent without the capability', () => {
    assert.isFalse(canApplySessionDirectoriesLive(snapshot(), session({ status: 'inactive' })));
    const plain = { ...snapshot(), agentCapabilities: NO_AGENT_CAPABILITIES };
    assert.isFalse(canApplySessionDirectoriesLive(plain, session()));
  });
});
