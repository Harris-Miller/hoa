import type { ScenarioDefinition } from '../scenario.ts';

export const loadHistory: ScenarioDefinition = {
  description: 'A pre-existing session whose history `session/load` replays, then one follow-up turn',
  make: () => ({
    name: 'load-history',
    sessions: {
      'history-session-1': {
        history: [
          { messageId: 'hist-user-1', role: 'user', text: 'What is 2+2?' },
          { messageId: 'hist-agent-1', role: 'agent', text: 'Four.' },
        ],
      },
    },
    turns: [{ steps: [{ kind: 'message', messageId: 'hist-agent-2', text: 'Anything else?' }] }],
  }),
  name: 'load-history',
};
