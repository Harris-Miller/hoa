import type { ScenarioDefinition } from '../scenario.ts';

export const permission: ScenarioDefinition = {
  description: 'Requests permission for a tool call, then continues (a cancelled outcome ends the turn cancelled)',
  /** `close=true` advertises `session/close`; `close=hang` advertises it and never answers. */
  make: params => ({
    ...(params.refusedConfigOption === undefined ? {} : { refusedConfigOption: params.refusedConfigOption }),
    agentCapabilities: {
      ...(params.handoff === 'true' || params.spawn !== undefined ? { mcpCapabilities: { http: true } } : {}),
      sessionCapabilities: {
        ...(params.close === undefined ? {} : { close: {} }),
        ...(params.systemPrompt === 'true' ? { systemPrompt: {} } : {}),
      },
      ...(params.images === 'true' ? { promptCapabilities: { image: true } } : {}),
    },
    ...(params.close === undefined ? {} : { hangClose: params.close === 'hang' }),
    ...(params.config === 'true'
      ? {
          configOptions: [
            {
              ...(params.recommended === 'true'
                ? { _meta: { jetbrains: { air: { version: 1, recommendedValue: 'other-model' } } } }
                : {}),
              category: 'model',
              currentValue: 'mock-model',
              id: 'model',
              name: 'Model',
              options: [
                { name: 'Mock model', value: 'mock-model' },
                { name: 'Other model', value: 'other-model' },
              ],
              type: 'select',
            },
            {
              ...(params.recommended === 'true'
                ? { _meta: { jetbrains: { air: { version: 1, recommendedValue: 'build' } } } }
                : {}),
              category: 'mode',
              currentValue: 'plan',
              id: 'mode',
              name: 'Mode',
              options: [
                { name: 'Plan', value: 'plan' },
                { name: 'Build', value: 'build' },
              ],
              type: 'select',
            },
          ],
        }
      : {}),
    steering: params.steering === 'true',
    turns: [
      {
        steps: [
          ...(params.handoff === 'true'
            ? [
                {
                  args: { currentState: 'Source complete', goal: 'Continue the task', nextSteps: 'Run checks' },
                  kind: 'hubTool' as const,
                  name: 'submit_handoff',
                  reportToolCall: true,
                  whenTextIncludes: 'calling the `submit_handoff`',
                },
              ]
            : []),
          ...(params.spawn !== undefined
            ? [
                {
                  args: {
                    description: 'Check task',
                    launchTarget: 'mock-acp',
                    runInBackground: params.spawn !== 'foreground',
                    task: 'Check the task',
                  },
                  kind: 'hubTool' as const,
                  name: 'spawn_subagent',
                  whenTextIncludes: 'spawn a child',
                },
              ]
            : []),
          ...(params.steering === 'true' ? [{ kind: 'delay' as const, ms: 1_000 }] : []),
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
