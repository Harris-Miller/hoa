import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigOptionIndex, ConfigOptionValues } from '@lib/orchestration/harness/configProbe';
/**
 * What `list_subagent_targets` tells an agent: per usable launch target, its models and each model's selectable
 * Config options, read from the Config option index. Pure, so the output shape is testable alone.
 */
import type { SubagentTarget } from '@lib/orchestration/protocol';

export type SubagentTargetInput = {
  /** Whether the target's agent accepts the Hub, i.e. the child may use Hub tools itself. */
  readonly canSpawn: boolean;
  readonly index: ConfigOptionIndex;
  readonly label: string;
  readonly launchTarget: AgentLaunchTarget;
};

const describeOption = (option: NormalizedConfigOption): SubagentTarget['models'][number]['options'][number] => ({
  ...(option.currentValue === undefined ? {} : { default: option.currentValue }),
  id: option.id,
  name: option.name,
  values: option.type === 'select' ? option.choices.map(c => c.id) : [true, false],
});

/** The models an agent may be asked for: the default row's `model` choices (else every row), minus refused ones. */
const modelChoices = (index: ConfigOptionIndex) => {
  const modelSelect = index.byModel[index.defaultModelId]?.find(option => option.id === 'model');
  const choices = modelSelect?.type === 'select' ? modelSelect.choices : [];
  const ids = choices.length > 0 ? choices.map(choice => choice.id) : Object.keys(index.byModel);
  return { choices, ids: ids.filter(id => !index.unavailableModelIds.includes(id)) };
};

const describeModels = (index: ConfigOptionIndex) => {
  const { choices, ids } = modelChoices(index);
  return ids.map(id => ({
    default: id === index.defaultModelId,
    id,
    name: choices.find(choice => choice.id === id)?.name ?? id,
    // A model whose row is not loaded yet has no listed options; its `model` value alone is still valid.
    options: (index.byModel[id] ?? []).filter(option => option.id !== 'model').map(describeOption),
  }));
};

/**
 * Why `configOptions` cannot be applied to a child on this target, naming the valid choices, or undefined when they
 * can: `model` (the default when absent) must be an advertised model, every other id and value must exist in that
 * model's row. Checked before any session is created.
 */
export const validateSubagentConfig = (
  index: ConfigOptionIndex,
  configOptions: ConfigOptionValues,
): string | undefined => {
  const { ids } = modelChoices(index);
  const model = configOptions.model ?? index.defaultModelId;
  if (typeof model !== 'string' || !ids.includes(model)) {
    return `Unknown model ${JSON.stringify(model)}. Valid models: ${ids.join(', ')}.`;
  }
  const others = Object.entries(configOptions).filter(([id]) => id !== 'model');
  if (others.length === 0) {
    return undefined;
  }
  const row = index.byModel[model];
  if (row === undefined) {
    return `The options of model ${JSON.stringify(model)} are not loaded yet; pass only "model" for it.`;
  }
  const valid = row.filter(option => option.id !== 'model');
  for (const [id, value] of others) {
    const option = valid.find(candidate => candidate.id === id);
    if (option === undefined) {
      return `Unknown config option ${JSON.stringify(id)} for model ${JSON.stringify(model)}. Valid options: ${valid.map(candidate => candidate.id).join(', ') || '(none)'}.`;
    }
    if (option.type === 'boolean') {
      if (typeof value !== 'boolean') {
        return `Config option ${JSON.stringify(id)} takes true or false.`;
      }
    } else if (typeof value !== 'string' || !option.choices.some(choice => choice.id === value)) {
      return `Invalid value ${JSON.stringify(value)} for config option ${JSON.stringify(id)}. Valid values: ${option.choices.map(choice => choice.id).join(', ')}.`;
    }
  }
  return undefined;
};

/** The structured listing: every usable target in full (no size cap). */
export const describeSubagentTargets = (targets: readonly SubagentTargetInput[]): SubagentTarget[] =>
  targets.map(target => ({
    canSpawn: target.canSpawn,
    label: target.label,
    launchTarget: target.launchTarget,
    models: describeModels(target.index),
  }));
