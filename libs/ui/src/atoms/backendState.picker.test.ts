import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AcpBootstrapPhase } from '@lib/orchestration/harness/acpSessionBootstrap';
import { configOptionIndexFromProbeResponses } from '@lib/orchestration/harness/configOptionIndex.testing';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { AtomRegistry } from 'effect/reactivity';

import { configOptionIndexAtom, harnessAvailabilityAtom } from './backendState.atoms.ts';
import { enableProviders } from './fakeAgent.testing.ts';

const cachedIndex = configOptionIndexFromProbeResponses('sonnet', {
  sonnet: {
    configOptions: [
      {
        currentValue: 'sonnet',
        id: 'model',
        name: 'Model',
        options: [{ name: 'Sonnet', value: 'sonnet' }],
        type: 'select',
      },
    ],
  },
});

const setup = (phase: AcpBootstrapPhase, withCache: boolean) => {
  const registry = AtomRegistry.make();
  enableProviders(registry, ['claude-agent-acp']);
  updateHarnessSnapshot(registry, 'claude-agent-acp', () => ({ ...initialBackendHarnessSnapshot(), phase }));
  if (withCache) registry.set(configOptionIndexAtom('claude-agent-acp'), cachedIndex);
  return registry;
};

describe('launch target picker gating', () => {
  it('usable + cached index → selectable without waiting for ready', () => {
    const registry = setup('usable', true);
    assert.deepStrictEqual(registry.get(harnessAvailabilityAtom).usable, ['claude-agent-acp']);
    assert.isUndefined(registry.get(harnessAvailabilityAtom).reasons['claude-agent-acp']);
  });

  it('usable + no cache → disabled with Loading models…', () => {
    const registry = setup('usable', false);
    assert.deepStrictEqual(registry.get(harnessAvailabilityAtom).usable, []);
    assert.strictEqual(registry.get(harnessAvailabilityAtom).reasons['claude-agent-acp'], 'Loading models…');
  });

  it('initialized → Starting…', () => {
    const registry = setup('initialized', true);
    assert.deepStrictEqual(registry.get(harnessAvailabilityAtom).usable, []);
    assert.strictEqual(registry.get(harnessAvailabilityAtom).reasons['claude-agent-acp'], 'Starting…');
  });

  it('ready + no index → No configuration available', () => {
    const registry = setup('ready', false);
    assert.strictEqual(registry.get(harnessAvailabilityAtom).reasons['claude-agent-acp'], 'No configuration available');
  });
});
