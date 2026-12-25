import type { ScenarioDefinition } from '../scenario.ts';

export const elicitation: ScenarioDefinition = {
  description: 'Asks a form-mode elicitation, then continues (a cancel action ends the turn cancelled)',
  make: () => ({
    turns: [
      {
        steps: [
          {
            kind: 'elicit',
            message: 'What should I call the project?',
            properties: { name: { _meta: { codex: { isSecret: true } }, title: 'Name', type: 'string' } },
            required: ['name'],
          },
          { kind: 'message', messageId: 'elicit-msg-1', text: 'Thanks.' },
        ],
      },
    ],
  }),
  name: 'elicitation',
};
