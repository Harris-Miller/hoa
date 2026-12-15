// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics } from '../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { theme } from '../theme/themes.ts';

const memoryFs = layerNoop({
  exists: () => Effect.succeed(true),
  makeDirectory: () => Effect.void,
  readFileString: () => Effect.succeed('{}'),
  writeFileString: () => Effect.void,
});
bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, memoryFs, makeRecordingAnalytics().layer)));
const { userSettingsDocumentAtom, workstreamsEnabledAtom } =
  await import('../atoms/userSettings/userSettingsDocument.atoms.ts');
const { WorkstreamsSettingsPane } = await import('./WorkstreamsSettingsPane.tsx');

afterEach(cleanup);

it.effect('the Experimental: Workstreams switch starts off and persists the setting when turned on', () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    registry.set(userSettingsDocumentAtom, AsyncResult.success({}));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <WorkstreamsSettingsPane />
        </ThemeProvider>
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
