import type { ScenarioDefinition } from '../scenario.ts';

export const basicStream: ScenarioDefinition = {
  description: 'One turn: thought, a tool call that completes, then three message chunks (stable ids)',
  make: () => ({
    name: 'basic-stream',
    turns: [
      {
        steps: [
          { kind: 'thought', messageId: 'basic-thought-1', text: 'Thinking about it.' },
          { kind: 'toolCall', status: 'in_progress', title: 'Read file', toolCallId: 'basic-tool-1', toolKind: 'read' },
          { kind: 'toolCall', status: 'completed', title: 'Read file', toolCallId: 'basic-tool-1', update: true },
          { kind: 'message', messageId: 'basic-msg-1', text: 'Hello' },
          { kind: 'message', messageId: 'basic-msg-1', text: ', ' },
          { kind: 'message', messageId: 'basic-msg-1', text: 'world.' },
        ],
      },
    ],
  }),
  name: 'basic-stream',
};
