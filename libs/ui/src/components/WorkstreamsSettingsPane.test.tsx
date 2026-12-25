// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics } from '../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { installTestHubSettings } from '../host/hubSettings.testing.ts';
import { bindHostRuntime } from '../hostRuntime.ts';

bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, makeRecordingAnalytics().layer)));
const { workstreamsEnabledAtom } = await import('../atoms/userSettings/userSettingsDocument.atoms.ts');
const { WorkstreamsSettingsPane } = await import('./WorkstreamsSettingsPane.tsx');

afterEach(cleanup);

it.effect('the Experimental: Workstreams switch starts off and persists the setting when turned on', () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    installTestHubSettings(registry);
    render(
      <RegistryContext.Provider value={registry}>
        <WorkstreamsSettingsPane />
      </RegistryContext.Provider>,
    );
    const toggle = screen.getByRole('switch', { name: 'Experimental: Workstreams' });
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'false');
    assert.isFalse(registry.get(workstreamsEnabledAtom));
    fireEvent.click(toggle);
    yield* Effect.yieldNow;
    assert.isTrue(registry.get(workstreamsEnabledAtom));
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'true');
  }),
);
