// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, render } from '@testing-library/react';
import { AsyncResult } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { PersistUserSettingsToast } from './PersistUserSettingsToast.tsx';

const mocks = vi.hoisted(() => ({ dismiss: vi.fn(), error: vi.fn(), result: undefined as unknown }));

vi.mock('sonner', () => ({ toast: { dismiss: mocks.dismiss, error: mocks.error } }));
vi.mock('@effect/atom-react', () => ({ useAtomValue: () => mocks.result }));
vi.mock('../atoms/boundHarnessAtoms.ts', () => ({ persistUserSettingsAtomFn: {} }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const fail = (message: string) => AsyncResult.fail(new Error(message));

describe('PersistUserSettingsToast', () => {
  it('shows a failure once, does not repeat a dismissed failure, and shows a new one', () => {
    const first = fail('disk full');
    mocks.result = first;
    const view = render(<PersistUserSettingsToast />);
    assert.strictEqual(mocks.error.mock.calls.length, 1);

    // The user dismisses it; a re-render with the same failure stays quiet.
    const [, options] = mocks.error.mock.calls[0] as [string, { onDismiss: () => void }];
    options.onDismiss();
    view.rerender(<PersistUserSettingsToast />);
    assert.strictEqual(mocks.error.mock.calls.length, 1);

    // Recovery clears the toast; the same dismissed failure is still not shown again.
    mocks.result = AsyncResult.success(undefined);
    view.rerender(<PersistUserSettingsToast />);
    assert.isTrue(mocks.dismiss.mock.calls.length > 0);
    mocks.result = first;
    view.rerender(<PersistUserSettingsToast />);
    assert.strictEqual(mocks.error.mock.calls.length, 1);

    // A different failure is shown.
    mocks.result = fail('read-only disk');
    view.rerender(<PersistUserSettingsToast />);
    assert.strictEqual(mocks.error.mock.calls.length, 2);
  });
});
