import type { ScenarioDefinition } from '../scenario.ts';

export const loadHistory: ScenarioDefinition = {
  description:
    'A pre-existing session whose history `session/load` replays, then one follow-up turn. Params: `rewind=true` enables AIR rewind, `refuse=<reason>` makes it refuse',
  make: params => ({
    ...(params.imports === 'true' ? { agentCapabilities: { sessionCapabilities: { fork: {}, list: {} } } } : {}),
    ...(params.rewind === 'true' || params.refuse !== undefined
      ? { rewind: params.refuse === undefined ? {} : { refuse: params.refuse } }
      : {}),
    sessions: {
      'history-session-1': {
        ...(params.replayInfo === 'true'
          ? { replayInfo: { title: 'Replayed title', updatedAt: '2025-03-02T12:00:00Z' } }
          : {}),
        history: [
          {
            messageId: 'hist-user-1',
            role: 'user',
            text:
              params.context === 'true'
                ? 'What is 2+2?\n<context ref="workspace">Generated context</context>'
                : 'What is 2+2?',
          },
          { messageId: 'hist-agent-1', role: 'agent', text: 'Four.' },
        ],
      },
    },
    turns: [{ steps: [{ kind: 'message', messageId: 'hist-agent-2', text: 'Anything else?' }] }],
  }),
  name: 'load-history',
};
