import { assert, describe, it } from '@effect/vitest';

import * as telemetryKeys from './telemetryKeys.ts';
import {
  ACP_LAUNCH_TARGET,
  ACP_PARENT_SESSION_ID,
  ACP_SESSION_ID,
  HUB_OUTCOME,
  HUB_TOOL,
  sessionAttributes,
} from './telemetryKeys.ts';

describe('telemetry keys', () => {
  it('every exported key follows one convention: dot-separated lowercase namespaces, snake_case leaves', () => {
    const keys: [string, string][] = [];
    for (const [name, value] of Object.entries(telemetryKeys)) {
      if (typeof value === 'string') {
        keys.push([name, value]);
      }
    }
    assert.isAbove(keys.length, 20);
    assert.isTrue(keys.some(([, key]) => key === HUB_TOOL) && keys.some(([, key]) => key === HUB_OUTCOME));
    for (const [name, key] of keys) {
      assert.match(key, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, name);
    }
  });

  it('sessionAttributes names the launch target, the session and (a Spawned subagent session) its parent', () => {
    assert.deepStrictEqual(sessionAttributes('codex-acp', 's1'), {
      [ACP_LAUNCH_TARGET]: 'codex-acp',
      [ACP_SESSION_ID]: 's1',
    });
    assert.deepStrictEqual(sessionAttributes('codex-acp', 's1', 'p1'), {
      [ACP_LAUNCH_TARGET]: 'codex-acp',
      [ACP_SESSION_ID]: 's1',
      [ACP_PARENT_SESSION_ID]: 'p1',
    });
  });

  it('omits oversized session and parent IDs', () => {
    const oversized = 'x'.repeat(129);
    assert.deepStrictEqual(sessionAttributes('codex-acp', oversized, oversized), {
      [ACP_LAUNCH_TARGET]: 'codex-acp',
    });
  });
});
