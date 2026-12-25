import type { ScenarioDefinition } from '../scenario.ts';

/** Holds at gate `hold`: cancel the prompt to stop here, or release the gate to finish the turn. */
export const cancelMidstream: ScenarioDefinition = {
  description: 'Streams a chunk, blocks on gate "hold", then streams a final chunk (cancel or release the gate)',
  make: params => ({
    ...(params.mcp === 'true' ? { agentCapabilities: { mcpCapabilities: { http: true } } } : {}),
    turns: [
      {
        steps: [
          { kind: 'message', messageId: 'cancel-msg-1', text: 'before-gate' },
          { kind: 'gate', name: 'hold' },
          { kind: 'message', messageId: 'cancel-msg-1', text: 'after-gate' },
        ],
      },
    ],
  }),
  name: 'cancel-midstream',
};
