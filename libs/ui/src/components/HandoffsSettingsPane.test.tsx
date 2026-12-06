// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { theme } from '../theme/themes.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { nestHandoffTargetsAtom, userSettingsDocumentAtom } = await import(
  '../atoms/userSettings/userSettingsDocument.atoms.ts'
);
const { HandoffsSettingsPane } = await import('./HandoffsSettingsPane.tsx');

afterEach(cleanup);

it.effect('the Nest Handoff targets switch starts on and turns the setting off', () =>
  Effect.sync(() => {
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
    assert.isTrue((toggle as HTMLInputElement).checked);
    assert.isTrue(registry.get(nestHandoffTargetsAtom));
    fireEvent.click(toggle);
    assert.isFalse(registry.get(nestHandoffTargetsAtom));
  }),
);
