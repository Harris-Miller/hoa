import { dirname, join, resolve } from 'node:path';

// @vitest-environment happy-dom
import { it } from '@effect/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import { afterEach, describe, expect, vi } from 'vitest';

const listing = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock('@lib/ui/host-runtime', () => ({
  hostRunPromise: (effect: Effect.Effect<unknown>) => Effect.runPromise(effect),
}));
vi.mock('@lib/ui/fd-listing', () => ({
  listShallowDirectories: (...args: unknown[]) =>
    Effect.promise((): Promise<string[]> => listing.list(...args) as Promise<string[]>),
}));
vi.mock('@lib/ui', () => ({
  alwaysHiddenGlobsAtom: Symbol('globs'),
  pickWorkspaceFile: Effect.succeed(undefined),
}));
const noGlobs = vi.hoisted(() => [] as string[]);
vi.mock('@effect/atom-react', () => ({ useAtomValue: () => noGlobs }));
const homeDir = vi.hoisted(() => ({ value: '' }));
vi.mock('../../acp/sessionDirectoryBrowser.ts', async importOriginal => {
  const nodePath = await import('node:path');
  homeDir.value = nodePath.resolve(nodePath.sep, 'home', 'me');
  return {
    ...(await importOriginal<typeof import('../../acp/sessionDirectoryBrowser.ts')>()),
    joinDirectory: (dir: string, child: string) => Effect.succeed(nodePath.join(dir, child)),
    parentDirectory: (dir: string) => Effect.succeed(nodePath.dirname(dir)),
    resolveHomeDir: () => Effect.succeed(homeDir.value),
  };
});

const { CreateSessionDirectoryPicker } = await import('./CreateSessionDirectoryPicker.tsx');

afterEach(() => {
  cleanup();
  listing.list.mockReset();
});

const open = () => {
  const onClose = vi.fn();
  const onSelect = vi.fn();
  render(<CreateSessionDirectoryPicker confirmLabel="Select" onClose={onClose} onSelectDirectory={onSelect} />);
  return { onClose, onSelect };
};

describe('CreateSessionDirectoryPicker', () => {
  it.effect('lists the home directory, opens a folder with Enter and goes back with Backspace', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha', 'beta']);
      open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      const input = screen.getByLabelText('Directory path');
      expect(document.activeElement).toBe(input);
      fireEvent.keyDown(input, { key: 'Enter' });
      yield* Effect.promise(() =>
        waitFor(() => {
          expect((input as HTMLInputElement).value).toBe('~/alpha/');
        }),
      );
      // Inside a folder the first row is the parent entry.
      yield* Effect.promise(() => screen.findByText('..'));
      fireEvent.keyDown(input, { key: 'Backspace' });
      yield* Effect.promise(() =>
        waitFor(() => {
          expect((input as HTMLInputElement).value).toBe('~/');
        }),
      );
    }),
  );

  it.effect('opening a folder lists its path under home', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha']);
      open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      fireEvent.click(screen.getByRole('option', { name: 'alpha' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(listing.list).toHaveBeenLastCalledWith(join(homeDir.value, 'alpha'), false, []);
        }),
      );
      expect(dirname(join(homeDir.value, 'alpha'))).toBe(resolve(homeDir.value));
    }),
  );

  it.effect('exposes the highlighted row to assistive tech and moves it with the arrow keys', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha', 'beta']);
      open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      const input = screen.getByRole('combobox', { name: 'Directory path' });
      const options = screen.getAllByRole('option');
      expect(screen.getByRole('listbox', { name: 'Directories' })).toBeDefined();
      expect(input.getAttribute('aria-activedescendant')).toBe(options[0]?.id);
      expect(options[0]?.getAttribute('aria-selected')).toBe('true');
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input.getAttribute('aria-activedescendant')).toBe(options[1]?.id);
      expect(options[1]?.getAttribute('aria-selected')).toBe('true');
      expect(options[0]?.getAttribute('aria-selected')).toBe('false');
    }),
  );

  it.effect('Enter and Backspace on a focused button keep their button meaning', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha']);
      open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      const input = screen.getByLabelText<HTMLInputElement>('Directory path');
      const select = screen.getByRole('button', { name: 'Select' });
      listing.list.mockClear();
      fireEvent.keyDown(select, { key: 'Enter' });
      fireEvent.keyDown(select, { key: 'Backspace' });
      expect(listing.list).not.toHaveBeenCalled();
      expect(input.value).toBe('~/');
    }),
  );

  it.effect('the hidden-files shortcut and checkbox reload the listing with hidden entries', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['visible']);
      open();
      yield* Effect.promise(() => screen.findByText('visible'));
      fireEvent.keyDown(screen.getByLabelText('Directory path'), { ctrlKey: true, key: '.' });
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(listing.list).toHaveBeenLastCalledWith(homeDir.value, true, []);
        }),
      );
      fireEvent.click(screen.getByRole('checkbox'));
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(listing.list).toHaveBeenLastCalledWith(homeDir.value, false, []);
        }),
      );
    }),
  );

  it.effect('Escape closes once, and an outside press does not close it', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha']);
      const { onClose } = open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      fireEvent.pointerDown(document.body);
      fireEvent.click(document.body);
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByLabelText('Directory path'), { key: 'Escape' });
      yield* Effect.promise(() =>
        waitFor(() => {
          expect(onClose).toHaveBeenCalledTimes(1);
        }),
      );
    }),
  );

  it.effect('confirm hands the browsed path to the caller and closes', () =>
    Effect.gen(function* () {
      listing.list.mockResolvedValue(['alpha']);
      const { onClose, onSelect } = open();
      yield* Effect.promise(() => screen.findByText('alpha'));
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));
      expect(onSelect).toHaveBeenCalledWith(homeDir.value);
      expect(onClose).toHaveBeenCalledTimes(1);
    }),
  );
});
