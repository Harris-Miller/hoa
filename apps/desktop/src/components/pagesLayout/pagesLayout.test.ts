import { assert, describe, it } from '@effect/vitest';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { Layer } from 'effect';

// Loading @lib/ui needs a bound Host runtime; the helpers read no atoms, so an empty layer is enough.
bindHostRuntime(createHostRuntime(Layer.empty as Parameters<typeof createHostRuntime>[0]));
const { LEFT_PANE_MIN_SIZE, pageOfPathname, parsePagesLayout, shouldPersistSizes } = await import('./pagesLayout.ts');

describe('parsePagesLayout', () => {
  it('defaults to an open panel with no sizes', () => {
    assert.deepStrictEqual(parsePagesLayout({}), { horizontalSizes: undefined, leftPanelOpen: true });
  });

  it('keeps valid sizes and a closed panel', () => {
    assert.deepStrictEqual(parsePagesLayout({ horizontalSizes: [300, 700], leftPanelOpen: false }), {
      horizontalSizes: [300, 700],
      leftPanelOpen: false,
    });
  });

  it('drops sizes of the wrong length or with NaN', () => {
    assert.isUndefined(parsePagesLayout({ horizontalSizes: [1, 2, 3] }).horizontalSizes);
    assert.isUndefined(parsePagesLayout({ horizontalSizes: [1, Number.NaN] }).horizontalSizes);
  });

  it('treats a non-boolean leftPanelOpen as open', () => {
    assert.isTrue(parsePagesLayout({ leftPanelOpen: 'no' }).leftPanelOpen);
  });
});

describe('pageOfPathname', () => {
  it('maps workstreams paths to workstreams', () => {
    assert.strictEqual(pageOfPathname('/workstreams'), 'workstreams');
    assert.strictEqual(pageOfPathname('/workstreams/x'), 'workstreams');
  });

  it('maps everything else to sessions', () => {
    assert.strictEqual(pageOfPathname('/'), 'sessions');
    assert.strictEqual(pageOfPathname('/workstreamsish'), 'sessions');
  });
});

describe('shouldPersistSizes', () => {
  it('persists an open panel at or above the min size', () => {
    assert.isTrue(shouldPersistSizes([LEFT_PANE_MIN_SIZE, 700], true));
  });

  it('skips a collapsed width or a closed panel', () => {
    assert.isFalse(shouldPersistSizes([0, 1000], true));
    assert.isFalse(shouldPersistSizes([300, 700], false));
  });
});
