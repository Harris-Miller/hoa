import type {
  NormalizedConfigOption,
  NormalizedSelectConfigOption,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import { EMPTY_MODEL_PICKER_PREFS } from '@lib/orchestration/harness/modelPickerPrefs';

import { SessionAccessChip } from './SessionAccessChip.tsx';
import { SessionAgentChip } from './SessionAgentChip.tsx';
import { SessionConfigOptionSelect } from './SessionConfigOptionSelect.tsx';
import { SessionModelEffortChip } from './SessionModelEffortChip.tsx';

const meta = { title: 'Prompt Composer/Config chips' };
export default meta;

const noop = () => undefined;

const select = (
  id: string,
  currentValue: string,
  choices: readonly { readonly description?: string; readonly id: string; readonly name: string }[],
  recommendedValue?: string,
): NormalizedSelectConfigOption => ({
  choices,
  currentValue,
  id,
  name: id,
  ...(recommendedValue === undefined ? {} : { recommendedValue }),
  type: 'select',
});

const model = select('model', 'sonnet', [
  { description: 'Balanced for everyday work', id: 'sonnet', name: 'Sonnet' },
  { description: 'Most capable', id: 'opus', name: 'Opus' },
  { description: 'Fastest', id: 'haiku', name: 'Haiku' },
]);
const effort = select(
  'effort',
  'high',
  [
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
  ],
  'high',
);
const mode = select('mode', 'default', [
  { description: 'Ask before editing', id: 'default', name: 'Ask first' },
  { description: 'Apply edits without asking', id: 'acceptEdits', name: 'Auto accept edits' },
]);
const options: readonly NormalizedConfigOption[] = [
  { currentValue: false, id: 'fast', name: 'Fast mode', type: 'boolean' },
];

export const AgentChip = () => (
  <div className="flex gap-2">
    <SessionAgentChip
      disabled={false}
      interactive
      onChange={noop}
      selectableLaunchTargets={['codex-acp', 'claude-agent-acp', 'cursor-acp']}
      unavailableReasons={{ 'cursor-acp': 'Not signed in' }}
      usableLaunchTargets={['codex-acp', 'claude-agent-acp']}
      value="claude-agent-acp"
    />
    <SessionAgentChip
      disabled
      interactive={false}
      onChange={noop}
      selectableLaunchTargets={[]}
      usableLaunchTargets={[]}
      value="codex-acp"
    />
  </div>
);

export const AccessChip = () => (
  <div className="flex gap-2">
    <SessionAccessChip onChange={noop} option={mode} />
    <SessionAccessChip disabled onChange={noop} option={mode} />
  </div>
);

export const SelectChip = () => (
  <SessionConfigOptionSelect disabled={false} onChange={noop} option={mode} unavailableModelIds={undefined} />
);

export const ModelEffortChip = () => (
  <div className="flex gap-2">
    <SessionModelEffortChip
      effort={effort}
      launchTarget="claude-agent-acp"
      model={model}
      onChange={noop}
      options={options}
      prefs={EMPTY_MODEL_PICKER_PREFS}
    />
    <SessionModelEffortChip
      disabled
      effort={effort}
      launchTarget="codex-acp"
      model={model}
      onChange={noop}
      prefs={EMPTY_MODEL_PICKER_PREFS}
      unavailableModelIds={['haiku']}
    />
  </div>
);

export const ModelEffortPickerOpen = () => (
  <div className="h-96">
    <SessionModelEffortChip
      defaultOpen
      effort={effort}
      launchTarget="claude-agent-acp"
      model={model}
      onChange={noop}
      options={options}
      prefs={EMPTY_MODEL_PICKER_PREFS}
      unavailableModelIds={['haiku']}
    />
  </div>
);
