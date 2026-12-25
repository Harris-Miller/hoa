import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { FC } from 'react';

import { Alert } from '#ui/alert';

import { COMPOSER_CHIP_ROW_CLASS, COMPOSER_SURFACE_CLASS } from './composer/composerChrome.ts';
import { ConfigChipRow } from './configChips/ConfigChipRow.tsx';

const noop = () => undefined;

/** Composer-looking, fully disabled dock for the Subagent view: the child's Config chips and a read-only note. */
export const SubagentDock: FC<{
  readonly configOptions: readonly NormalizedConfigOption[];
  readonly launchTarget: AgentLaunchTarget;
  readonly unavailableModelIds: readonly string[] | undefined;
}> = ({ configOptions, launchTarget, unavailableModelIds }) => (
  <div className={`${COMPOSER_SURFACE_CLASS} m-2`}>
    <Alert role="status" variant="info">
      Subagent session — read-only.
    </Alert>
    <div className={COMPOSER_CHIP_ROW_CLASS}>
      <ConfigChipRow
        agent={{
          disabled: true,
          interactive: false,
          onChange: noop,
          selectableLaunchTargets: [],
          usableLaunchTargets: [],
          value: launchTarget,
        }}
        configDisabled
        configOptions={configOptions}
        onConfigChange={noop}
        unavailableModelIds={unavailableModelIds}
      />
    </div>
  </div>
);
