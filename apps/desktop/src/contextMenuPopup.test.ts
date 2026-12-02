// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installContextMenu } from './contextMenu.ts';

const mocks = vi.hoisted(() => ({
  closeItem: vi.fn(() => Promise.resolve()),
  closeMenu: vi.fn(() => Promise.resolve()),
  createItem: vi.fn(),
  createMenu: vi.fn(),
  popup: vi.fn(() => Promise.resolve()),
  run: vi.fn(() => Promise.resolve()),
  write: vi.fn(() => ({ pipe: () => 'effect' })),
}));
vi.mock('@tauri-apps/api/menu', () => ({
  MenuItem: { new: mocks.createItem },
  PredefinedMenuItem: { new: mocks.createItem },
  Menu: { new: mocks.createMenu },
}));
vi.mock('@lib/ui', () => ({ writeTextToClipboard: mocks.write, textCopied: () => ({}), trackEvent: () => undefined }));
vi.mock('@lib/ui/host-runtime', () => ({ hostRunPromise: mocks.run }));

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
  vi.clearAllMocks();
});

describe('native context menu', () => {
  it('copies the captured selection and releases resources after dismissal', async () => {
    let action: () => void = () => undefined;
    mocks.createItem.mockImplementation((options: { action: () => void }) => {
      ({ action } = options);
      return Promise.resolve({ close: mocks.closeItem });
    });
    mocks.createMenu.mockResolvedValue({ popup: mocks.popup, close: mocks.closeMenu });
    const controller = installContextMenu(true);
    const target = document.createElement('a');
    target.textContent = 'selected';
    document.body.append(target);
    const range = document.createRange();
    range.selectNodeContents(target);
    window.getSelection()?.addRange(range);
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(mocks.popup).toHaveBeenCalledOnce();
    });
    window.getSelection()?.removeAllRanges();
    action();
    expect(mocks.write).toHaveBeenCalledWith('selected');
    expect(mocks.run).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(mocks.closeMenu).toHaveBeenCalledOnce();
    });
    expect(mocks.closeItem).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it('releases an item and never opens a cancelled pending menu', async () => {
    let resolveItem: (item: { close: typeof mocks.closeItem }) => void = () => undefined;
    mocks.createItem.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveItem = resolve;
        }),
    );
    const controller = installContextMenu(true);
    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    controller.dispose();
    resolveItem({ close: mocks.closeItem });
    await vi.waitFor(() => {
      expect(mocks.closeItem).toHaveBeenCalled();
    });
    expect(mocks.createMenu).not.toHaveBeenCalled();
  });
});
