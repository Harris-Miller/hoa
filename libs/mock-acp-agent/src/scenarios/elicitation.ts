import type { ScenarioDefinition } from '../scenario.ts';

export const elicitation: ScenarioDefinition = {
  description: 'Asks a form-mode elicitation, then continues (a cancel action ends the turn cancelled)',
  make: () => ({
    name: 'elicitation',
    turns: [
      {
        steps: [
          {
            kind: 'elicit',
            message: 'What should I call the project?',
            properties: { name: { title: 'Name', type: 'string' } },
          },
          { kind: 'message', messageId: 'elicit-msg-1', text: 'Thanks.' },
        ],
      },
    ],
  }),
  name: 'elicitation',
};
