// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installContextMenu } from './contextMenu.ts';

vi.mock('@lib/ui', () => ({ writeTextToClipboard: vi.fn(), textCopied: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@lib/ui/host-runtime', () => ({ hostRunPromise: vi.fn() }));

const popup = vi.fn((_request: unknown, _current: () => boolean) => Promise.resolve());
let dispose: () => void = () => undefined;
afterEach(() => {
  dispose();
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
  popup.mockClear();
});

const start = (production = true) => {
  const controller = installContextMenu(production, popup);
  ({ dispose } = controller);
  return controller;
};
const click = (target: Element, x = 10, y = 10) => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y });
  target.dispatchEvent(event);
  return event;
};

describe('desktop context menu', () => {
  it('leaves development and component-owned menus alone', () => {
    const target = document.createElement('div');
    document.body.append(target);
    start(false);
    expect(click(target).defaultPrevented).toBe(false);
    dispose();
    start();
    target.addEventListener('contextmenu', event => {
      event.preventDefault();
    });
    expect(click(target).defaultPrevented).toBe(true);
    expect(popup).not.toHaveBeenCalled();
  });
  it('suppresses blank content and opens an edit menu for empty and read-only inputs', () => {
    start();
    const target = document.createElement('div');
    const input = document.createElement('input');
    document.body.append(target, input);
    expect(click(target).defaultPrevented).toBe(true);
    expect(popup).not.toHaveBeenCalled();
    click(input);
    expect(popup).toHaveBeenCalledWith({ kind: 'edit', position: { x: 10, y: 10 } }, expect.any(Function));
    input.readOnly = true;
    click(input);
    expect(popup).toHaveBeenCalledTimes(2);
    input.type = 'checkbox';
    click(input);
    expect(popup).toHaveBeenCalledTimes(2);
  });
  it('copies a snapshot only when the click hits selected text', () => {
    start();
    const target = document.createElement('div');
    target.innerHTML = '<a>selected</a><span>other</span>';
    document.body.append(target);
    const range = document.createRange();
    range.selectNodeContents(target.firstChild!);
    const createRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, 'createRange').mockImplementation(() => {
      const result = createRange();
      result.getClientRects = () => [{ left: 5, right: 25, top: 5, bottom: 15 } as DOMRect] as unknown as DOMRectList;
      return result;
    });
    const selection = window.getSelection()!;
    selection.addRange(range);
    click(target, 50, 50);
    expect(popup).not.toHaveBeenCalled();
    click(target.firstElementChild!);
    expect(popup).toHaveBeenCalledWith(
      { kind: 'copy', position: { x: 10, y: 10 }, text: 'selected' },
      expect.any(Function),
    );
    selection.removeAllRanges();
    expect(popup.mock.calls[0]?.[0]).toMatchObject({ text: 'selected' });
    spy.mockRestore();
  });
  it('uses focused bounds for keyboard invocation and cancels pending requests', () => {
    const controller = start();
    const input = document.createElement('input');
    document.body.append(input);
    input.getBoundingClientRect = () => ({ left: 12, bottom: 34 }) as DOMRect;
    click(input, 0, 0);
    expect(popup).toHaveBeenCalledWith({ kind: 'edit', position: { x: 12, y: 34 } }, expect.any(Function));
    const [firstCall] = popup.mock.calls;
    const [, current] = firstCall;
    expect(current()).toBe(true);
    controller.cancel();
    expect(current()).toBe(false);
  });
  it('keeps password fields in the edit menu without reading their contents', () => {
    start();
    const input = document.createElement('input');
    input.type = 'password';
    input.value = 'secret';
    document.body.append(input);
    click(input);
    expect(popup.mock.calls[0]?.[0]).toEqual({ kind: 'edit', position: { x: 10, y: 10 } });
  });
});
