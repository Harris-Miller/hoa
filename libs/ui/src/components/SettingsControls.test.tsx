// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics } from '../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { theme } from '../theme/themes.ts';

let reads = 0;
const memoryFs = layerNoop({
  exists: () => Effect.succeed(true),
  makeDirectory: () => Effect.void,
  readFileString: () =>
    Effect.sync(() => {
      reads += 1;
      return '{}';
    }),
  writeFileString: () => Effect.void,
});
bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, memoryFs, makeRecordingAnalytics().layer)));
const { currentUserSettings, userSettingsDocumentAtom } =
  await import('../atoms/userSettings/userSettingsDocument.atoms.ts');
const { GeneralSettingsPane } = await import('./GeneralSettingsPane.tsx');
const { AppearanceSettingsPane } = await import('./AppearanceSettingsPane.tsx');

afterEach(cleanup);

it.effect('saves General switch and send mode changes', () =>
  Effect.gen(function* () {
    reads = 0;
    const registry = AtomRegistry.make();
    registry.set(userSettingsDocumentAtom, AsyncResult.success({}));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <GeneralSettingsPane />
        </ThemeProvider>
      </RegistryContext.Provider>,
    );
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isAbove(reads, 0);
      }),
    );
    const toggle = screen.getByRole('switch', { name: 'Developer mode' });
    toggle.focus();
    fireEvent.keyDown(toggle, { key: 'Enter' });
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isTrue(currentUserSettings(registry).developerModeEnabled);
      }),
    );
    const queue = screen.getByRole('button', { name: 'Queue' });
    queue.focus();
    fireEvent.click(queue);
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.strictEqual(currentUserSettings(registry).midTurnSend, 'queue');
      }),
    );
    assert.strictEqual(queue.getAttribute('aria-pressed'), 'true');
  }),
);

it.effect('selects and saves Appearance settings with the keyboard', () =>
  Effect.gen(function* () {
    reads = 0;
    const registry = AtomRegistry.make();
    registry.set(userSettingsDocumentAtom, AsyncResult.success({}));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <AppearanceSettingsPane />
        </ThemeProvider>
      </RegistryContext.Provider>,
    );
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.isAbove(reads, 0);
      }),
    );
    const trigger = screen.getByRole('combobox', { name: 'Chat width' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    yield* Effect.yieldNow;
    const option = screen.getByRole('option', { name: 'Full' });
    option.focus();
    fireEvent.keyDown(option, { key: 'Enter' });
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.strictEqual(currentUserSettings(registry).chatWidth, 'full');
      }),
    );
    assert.include(trigger.textContent, 'Full');
    const light = screen.getByRole('combobox', { name: 'Light theme' });
    light.focus();
    fireEvent.keyDown(light, { key: 'ArrowDown' });
    const latte = screen.getByRole('option', { name: 'Catppuccin Latte' });
    latte.focus();
    fireEvent.keyDown(latte, { key: 'Enter' });
    yield* Effect.promise(() =>
      waitFor(() => {
        assert.strictEqual(currentUserSettings(registry).lightTheme, 'latte');
      }),
    );
    assert.include(light.textContent, 'Catppuccin Latte');
  }),
);
