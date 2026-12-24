import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';

import { SubagentDock } from './SubagentDock.tsx';

const meta = { title: 'Session Chat/Subagent dock' };
export default meta;

const configOptions: readonly NormalizedConfigOption[] = [
  {
    choices: [
      { id: 'default', name: 'Ask first' },
      { id: 'acceptEdits', name: 'Auto accept edits' },
    ],
    currentValue: 'default',
    id: 'mode',
    name: 'mode',
    type: 'select',
  },
];

export const Default = () => (
  <SubagentDock configOptions={configOptions} launchTarget="claude-agent-acp" unavailableModelIds={undefined} />
);
