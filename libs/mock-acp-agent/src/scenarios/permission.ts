import type { ScenarioDefinition } from '../scenario.ts';

export const permission: ScenarioDefinition = {
  description: 'Requests permission for a tool call, then continues (a cancelled outcome ends the turn cancelled)',
  /** `close=true` advertises `session/close`; `close=hang` advertises it and never answers. */
  make: params => ({
    ...(params.close === undefined
      ? {}
      : { agentCapabilities: { sessionCapabilities: { close: {} } }, hangClose: params.close === 'hang' }),
    turns: [
      {
        steps: [
          { kind: 'toolCall', status: 'pending', title: 'Run command', toolCallId: 'perm-tool-1', toolKind: 'execute' },
          {
            kind: 'permission',
            options: [
              { kind: 'allow_once', name: 'Allow once', optionId: 'allow' },
              { kind: 'reject_once', name: 'Reject', optionId: 'reject' },
            ],
            title: 'Run command',
            toolCallId: 'perm-tool-1',
          },
          { kind: 'toolCall', status: 'completed', title: 'Run command', toolCallId: 'perm-tool-1', update: true },
          { kind: 'message', messageId: 'perm-msg-1', text: 'Done.' },
        ],
      },
    ],
  }),
  name: 'permission',
};
