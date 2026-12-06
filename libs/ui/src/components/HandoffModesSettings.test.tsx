// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { mockHostLayer } from '../atoms/mockHostLayer.testing.ts';
import { unwrapUserSettings, userSettingsDocumentAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { DEFAULT_SEED_TEXT } from '../host/handoffDocument.ts';
import { bindHostRuntime } from '../hostRuntime.ts';
import { theme } from '../theme/themes.ts';

const analytics = makeRecordingAnalytics();
/** Settings persistence needs a writable filesystem; the mock host's is a noop. */
const memoryFs = layerNoop({
  exists: () => Effect.succeed(true),
  makeDirectory: () => Effect.void,
  readFileString: () => Effect.succeed('{}'),
  writeFileString: () => Effect.void,
});
bindHostRuntime(createHostRuntime(Layer.mergeAll(mockHostLayer, memoryFs, analytics.layer)));
const { HandoffModesSettings } = await import('./HandoffModesSettings.tsx');

afterEach(cleanup);

/** Mounts, lets the initial disk load land, then seeds the document (the load would overwrite an earlier seed). */
const mount = Effect.fnUntraced(function* (settings: Record<string, unknown>, disabled?: boolean) {
  const registry = AtomRegistry.make();
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <HandoffModesSettings disabled={disabled === true} />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
  yield* Effect.sleep('20 millis');
  registry.set(userSettingsDocumentAtom, AsyncResult.success(settings));
  yield* Effect.sleep('20 millis');
  const stored = () => unwrapUserSettings(registry.get(userSettingsDocumentAtom)).handoffModes;
  return { registry, stored };
});

const seedField = () => screen.getAllByLabelText<HTMLTextAreaElement>('Continue default seed text')[0];

describe('HandoffModesSettings', () => {
  it.live('lets a field be cleared without snapping back to the default, then restores on blur', () =>
    Effect.gen(function* () {
      const { stored } = yield* mount({ handoffModes: { continue: { seedText: 'Mine.' } } });
      assert.strictEqual(seedField().value, 'Mine.');
      fireEvent.change(seedField(), { target: { value: '' } });
      assert.strictEqual(seedField().value, '');
      fireEvent.change(seedField(), { target: { value: 'New seed' } });
      assert.strictEqual(seedField().value, 'New seed');
      assert.strictEqual(stored()?.continue?.seedText, 'New seed');
      fireEvent.change(seedField(), { target: { value: '  ' } });
      assert.strictEqual(seedField().value, '  ');
      assert.strictEqual(stored()?.continue?.seedText, 'New seed');
      fireEvent.blur(seedField());
      assert.strictEqual(seedField().value, 'New seed');
    }),
  );

  it.live('Reset to default drops the override and records the closed mode only', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      const { stored } = yield* mount({ handoffModes: { continue: { seedText: 'Mine.' } }, showArchived: true });
      fireEvent.click(screen.getByRole('button', { name: 'Reset Continue to default' }));
      yield* Effect.sleep('50 millis');
      assert.isUndefined(stored());
      assert.strictEqual(seedField().value, DEFAULT_SEED_TEXT);
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'handoff_mode_reset', properties: { mode: 'continue' } },
      ]);
    }),
  );

  it.live('records one edit event per focus on blur, with the mode and field only, never the text', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      yield* mount({});
      fireEvent.change(seedField(), { target: { value: 'secret seed a' } });
      fireEvent.change(seedField(), { target: { value: 'secret seed ab' } });
      yield* Effect.sleep('50 millis');
      assert.deepStrictEqual(analytics.events, []);
      fireEvent.blur(seedField());
      yield* Effect.sleep('50 millis');
      fireEvent.blur(seedField());
      yield* Effect.sleep('50 millis');
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'handoff_mode_edited', properties: { field: 'seed_text', mode: 'continue' } },
      ]);
      analytics.events.length = 0;
      const [prompt] = screen.getAllByLabelText<HTMLTextAreaElement>('Continue source prompt');
      fireEvent.change(prompt, { target: { value: 'secret guidance' } });
      fireEvent.blur(prompt);
      yield* Effect.sleep('50 millis');
      assert.deepStrictEqual(summarize(analytics.events), [
        { name: 'handoff_mode_edited', properties: { field: 'source_prompt', mode: 'continue' } },
      ]);
    }),
  );

  it.live('disables the editable inputs but keeps the modes visible, and the fixed prompt stays read-only', () =>
    Effect.gen(function* () {
      yield* mount({}, true);
      assert.isNull(screen.queryByText('Implement plan'));
      assert.isTrue(screen.getByLabelText<HTMLTextAreaElement>('Continue default seed text').disabled);
      assert.isTrue(screen.getByLabelText<HTMLTextAreaElement>('Continue source prompt').disabled);
      const fixed = screen.getByLabelText<HTMLTextAreaElement>('Continue fixed prompt (read-only)');
      assert.isTrue(fixed.readOnly);
    }),
  );
});
