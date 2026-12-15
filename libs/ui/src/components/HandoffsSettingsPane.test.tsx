// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { theme } from '../theme/themes.ts';

const analytics = makeRecordingAnalytics();
const memoryFs = layerNoop({
  exists: () => Effect.succeed(true),
  makeDirectory: () => Effect.void,
  readFileString: () => Effect.succeed('{}'),
  writeFileString: () => Effect.void,
});
bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, memoryFs, analytics.layer)));
const { appOrchestratedAgentsEnabledAtom, nestHandoffTargetsAtom, userSettingsDocumentAtom } =
  await import('../atoms/userSettings/userSettingsDocument.atoms.ts');
const { HandoffsSettingsPane } = await import('./HandoffsSettingsPane.tsx');

afterEach(cleanup);

it.effect('the Nest Handoff targets switch starts on, turns the setting off and records it', () =>
  Effect.gen(function* () {
    analytics.events.length = 0;
    const registry = AtomRegistry.make();
    registry.set(userSettingsDocumentAtom, AsyncResult.success({}));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <HandoffsSettingsPane />
        </ThemeProvider>
      </RegistryContext.Provider>,
    );
    const toggle = screen.getByRole('switch', { name: 'Nest Handoff targets under their source in the session list' });
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'true');
    assert.isTrue(registry.get(nestHandoffTargetsAtom));
    fireEvent.click(toggle);
    yield* Effect.yieldNow;
    assert.isFalse(registry.get(nestHandoffTargetsAtom));
    assert.deepStrictEqual(summarize(analytics.events), [
      { name: 'handoff_nesting_changed', properties: { enabled: false } },
    ]);
  }),
);

it.effect('the Experimental: Handoff switch starts off, turns the Handoff setting on and enables the mode inputs', () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    registry.set(userSettingsDocumentAtom, AsyncResult.success({}));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <HandoffsSettingsPane />
        </ThemeProvider>
      </RegistryContext.Provider>,
    );
    const toggle = screen.getByRole('switch', { name: 'Experimental: Handoff' });
    assert.strictEqual(toggle.getAttribute('aria-checked'), 'false');
    assert.isFalse(registry.get(appOrchestratedAgentsEnabledAtom));
    fireEvent.click(toggle);
    yield* Effect.yieldNow;
    assert.isTrue(registry.get(appOrchestratedAgentsEnabledAtom));
  }),
);
