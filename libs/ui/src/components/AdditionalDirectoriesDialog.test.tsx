import { join } from 'node:path';

// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, vi } from 'vitest';

import { AdditionalDirectoriesDialog } from './AdditionalDirectoriesDialog.tsx';
import { DirectoryPickerContext } from './DirectoryPickerContext.tsx';

afterEach(cleanup);

const directoryA = join('x', 'a');
const directoryB = join('x', 'b');

/** Opens the dialog from a trigger the way the Composer strip does: mounted only while open. */
const Harness = ({
  onResetError,
  onSave,
  resetTo,
}: {
  readonly onResetError?: (error: unknown) => void;
  readonly onSave?: (directories: readonly string[]) => void;
  readonly resetTo?: () => Promise<readonly string[]>;
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        Edit directories
      </button>
      {open ? (
        <AdditionalDirectoriesDialog
          description="Describe"
          initial={[directoryA, directoryB]}
          onClose={() => {
            setOpen(false);
          }}
          {...(onResetError === undefined ? {} : { onResetError })}
          onSave={onSave ?? (() => undefined)}
          {...(resetTo === undefined ? {} : { resetTo })}
          title="Additional directories"
        />
      ) : null}
    </>
  );
};

const FakePicker = ({ onClose, onSelect }: { onClose: () => void; onSelect: (directory: string) => void }) => (
  <div role="dialog" aria-label="Picker">
    <button
      onClick={() => {
        onSelect(join('x', 'c'));
        onClose();
      }}
      type="button"
    >
      Choose c
    </button>
    <button onClick={onClose} type="button">
      Cancel picker
    </button>
  </div>
);
const renderFakePicker = (props: { onClose: () => void; onSelect: (directory: string) => void }) => (
  <FakePicker {...props} />
);

describe('AdditionalDirectoriesDialog', () => {
  it('Escape closes it without saving and focus returns to the trigger', async () => {
    const onSave = vi.fn();
    render(<Harness onSave={onSave} />);
    const trigger = screen.getByRole('button', { name: 'Edit directories' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => {
      assert.isNull(screen.queryByRole('dialog'));
    });
    assert.strictEqual(onSave.mock.calls.length, 0);
    assert.strictEqual(document.activeElement, trigger);
  });

  it('constrains the dialog to the viewport and scrolls its content', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit directories' }));
    const dialog = await screen.findByRole('dialog');
    assert.include(dialog.className, 'max-h-[calc(100svh-2rem)]');
    assert.include(dialog.className, 'overflow-y-auto');
    assert.include(dialog.className, 'min-h-0');
  });

  it('saves the edited list', async () => {
    const onSave = vi.fn();
    render(<Harness onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit directories' }));
    fireEvent.click(await screen.findByRole('button', { name: `Remove ${directoryA}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    assert.deepStrictEqual(onSave.mock.calls[0], [[directoryB]]);
    await waitFor(() => {
      assert.isNull(screen.queryByRole('dialog'));
    });
  });

  it('Reset puts back the defaults, and a failed reset reports the error and keeps the list', async () => {
    const error = new Error('no defaults');
    const onResetError = vi.fn();
    render(<Harness onResetError={onResetError} resetTo={() => Promise.reject(error)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit directories' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reset to Project defaults' }));
    await waitFor(() => {
      assert.deepStrictEqual(onResetError.mock.calls[0], [error]);
    });
    assert.isNotNull(screen.getByRole('button', { name: `Remove ${directoryA}` }));
    assert.isFalse(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled'));
  });

  describe('nested host picker', () => {
    const openPicker = async () => {
      render(
        <DirectoryPickerContext.Provider value={renderFakePicker}>
          <Harness />
        </DirectoryPickerContext.Provider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Edit directories' }));
      fireEvent.click(await screen.findByRole('button', { name: `Remove ${directoryA}` }));
      const add = screen.getByRole('button', { name: 'Add directory…' });
      add.focus();
      fireEvent.click(add);
      await screen.findByRole('button', { name: 'Cancel picker' });
    };

    it('cancelling the picker keeps the edited list and focuses Add directory', async () => {
      await openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel picker' }));
      const add = await screen.findByRole('button', { name: 'Add directory…' });
      await waitFor(() => {
        assert.strictEqual(document.activeElement, add);
      });
      assert.isNull(screen.queryByRole('button', { name: `Remove ${directoryA}` }));
      assert.isNotNull(screen.getByRole('button', { name: `Remove ${directoryB}` }));
    });

    it('selecting a directory adds it and focuses Add directory', async () => {
      await openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Choose c' }));
      const add = await screen.findByRole('button', { name: 'Add directory…' });
      await waitFor(() => {
        assert.strictEqual(document.activeElement, add);
      });
      assert.isNotNull(screen.getByRole('button', { name: `Remove ${join('x', 'c')}` }));
    });
  });
});
