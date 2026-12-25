import type { SessionConfiguration } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';

import { chipSuffixParts } from '../../configChips/modelPickerList.ts';
import { partitionComposerConfigOptions } from '../../configChips/partitionComposerConfigOptions.ts';
import { configOptionChoiceLabel } from '../../configChips/sessionConfigOptionSelectViews.ts';

/** The composer chip's text for a child's Config ("Model · Effort"); undefined when it has no model option. */
export const subagentModelEffortLabel = (
  launchTarget: AgentLaunchTarget,
  configuration: SessionConfiguration,
): string | undefined => {
  const { modelEffort } = partitionComposerConfigOptions(configuration);
  if (modelEffort === undefined) return undefined;
  const suffix = chipSuffixParts(launchTarget, modelEffort.options, modelEffort.effort);
  return [configOptionChoiceLabel(modelEffort.model), ...suffix].join(' · ');
};
