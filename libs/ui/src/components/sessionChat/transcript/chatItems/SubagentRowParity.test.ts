import { assert, it } from '@effect/vitest';
import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { harness, session, subagent } from '@lib/orchestration/harness/harnessSnapshot.testing';
import type { SubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { AtomRegistry } from 'effect/reactivity';

import { CLAUDE } from '../../../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { subagentModelEffortLabel } from './subagentModelEffort.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const {
  configOptionIndexAtom,
  selectedAtom,
  selectedSubagentConfigurationAtom,
  selectedSubagentLaunchTargetAtom,
  selectedSubagentNameAtom,
} = await import('../../../../atoms/backendState.atoms.ts');

const live: NormalizedConfigOption[] = [
  { choices: [{ id: 'opus', name: 'Opus' }], currentValue: 'opus', id: 'model', name: 'Model', type: 'select' },
  { choices: [{ id: 'high', name: 'High' }], currentValue: 'high', id: 'effort', name: 'Effort', type: 'select' },
];

it('a live and a Restored spawned child resolve to the same Model/Effort label and launch target', () => {
  const registry = AtomRegistry.make();
  const base = subagent('c1', 's1', { name: 'Worker', state: { state: 'completed' } });
  const liveChild: SubagentSnapshot = { ...base, kind: 'spawned', launchTarget: CLAUDE };
  const restoredChild: SubagentSnapshot = {
    ...liveChild,
    restored: { config: { effort: 'high', model: 'opus' } },
    sessionId: 'c2',
  };
  const nativeChild = subagent('c3', 's1');
  updateHarnessSnapshot(registry, CLAUDE, () =>
    harness([session('s1'), { ...session('c1'), configuration: live }], [liveChild, restoredChild, nativeChild]),
  );
  registry.set(configOptionIndexAtom(CLAUDE), {
    byModel: { opus: live.map(option => ({ ...option, currentValue: undefined })) },
    defaultModelId: 'opus',
    unavailableModelIds: [],
  });
  registry.set(selectedAtom, { _tag: 'Session', sessionId: 's1' });

  const liveConfiguration = registry.get(selectedSubagentConfigurationAtom('c1'));
  const restoredConfiguration = registry.get(selectedSubagentConfigurationAtom('c2'));
  assert.isDefined(liveConfiguration);
  assert.isDefined(restoredConfiguration);
  const liveLabel = subagentModelEffortLabel(CLAUDE, liveConfiguration);
  assert.strictEqual(liveLabel, 'Opus · High');
  assert.strictEqual(subagentModelEffortLabel(CLAUDE, restoredConfiguration), liveLabel);

  assert.strictEqual(registry.get(selectedSubagentLaunchTargetAtom('c1')), CLAUDE);
  assert.strictEqual(registry.get(selectedSubagentLaunchTargetAtom('c2')), CLAUDE);

  // A native child has no own name or configuration; the row falls back to the parent's launch target.
  assert.strictEqual(registry.get(selectedSubagentLaunchTargetAtom('c3')), CLAUDE);
  assert.isUndefined(registry.get(selectedSubagentNameAtom('c3')));
  assert.isUndefined(registry.get(selectedSubagentConfigurationAtom('c3')));
});
