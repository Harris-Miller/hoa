import { LogicalPosition } from '@tauri-apps/api/dpi';
import { Menu, MenuItem, PredefinedMenuItem } from '@tauri-apps/api/menu';
import { textCopied, trackEvent, writeTextToClipboard } from '@lib/ui';
import { hostRunPromise } from '@lib/ui/host-runtime';

type Position = { x: number; y: number };
type Request = { kind: 'edit'; position: Position } | { kind: 'copy'; position: Position; text: string };

const showContextMenu = async (request: Request, isCurrent: () => boolean): Promise<void> => {
  const items: (MenuItem | PredefinedMenuItem)[] = [];
  let menu: Menu | undefined;
  try {
    if (request.kind === 'copy') {
      items.push(
        await MenuItem.new({
          text: 'Copy',
          action: () => {
            hostRunPromise(writeTextToClipboard(request.text).pipe(trackEvent(textCopied()))).catch(() => undefined);
          },
        }),
      );
    } else {
      for (const item of ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'SelectAll'] as const) {
        // Preserve references to already-created resources if creation fails.
        // eslint-disable-next-line no-await-in-loop
        items.push(await PredefinedMenuItem.new({ item }));
        if (!isCurrent()) return;
      }
    }
    if (!isCurrent()) return;
    menu = await Menu.new({ items });
    if (!isCurrent()) return;
    await menu.popup(new LogicalPosition(request.position.x, request.position.y));
  } finally {
    await Promise.allSettled([...items.map(item => item.close()), ...(menu ? [menu.close()] : [])]);
  }
};

const selectionContainsPoint = (range: Range, x: number, y: number): boolean => {
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode();
  while (node) {
    if (range.intersectsNode(node)) {
      const textRange = document.createRange();
      textRange.selectNodeContents(node);
      if (range.startContainer === node) textRange.setStart(node, range.startOffset);
      if (range.endContainer === node) textRange.setEnd(node, range.endOffset);
      if (
        Array.from(textRange.getClientRects()).some(
          rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
        )
      ) {
        return true;
      }
    }
    node = walker.nextNode();
  }
  return false;
};

/** Installs the desktop fallback after component-owned context menu handlers. */
export const installContextMenu = (
  production: boolean,
  popup = showContextMenu,
): { cancel: () => void; dispose: () => void } => {
  let generation = 0;
  const cancel = () => {
    generation += 1;
  };
  const onContextMenu = (event: MouseEvent) => {
    cancel();
    if (event.defaultPrevented || !production) return;
    const target =
      event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null;
    event.preventDefault();
    if (!target) return;
    const keyboard = event.clientX === 0 && event.clientY === 0;
    const rect = target.getBoundingClientRect();
    const position = keyboard ? { x: rect.left, y: rect.bottom } : { x: event.clientX, y: event.clientY };
    const input = target.closest('input, textarea');
    const editable = target instanceof HTMLElement && target.isContentEditable;
    const textInput =
      input instanceof HTMLTextAreaElement ||
      (input instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email', 'password'].includes(input.type));
    if ((textInput && !input.disabled) || editable) {
      const control =
        input instanceof HTMLElement ? input : target.closest('[contenteditable]:not([contenteditable="false"])');
      if (!(control instanceof HTMLElement)) return;
      if (!control.contains(document.activeElement)) control.focus({ preventScroll: true });
      const current = generation;
      popup({ kind: 'edit', position }, () => generation === current).catch(() => undefined);
      return;
    }
    if (input instanceof HTMLInputElement && input.type === 'password') return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const selectedAtTarget = keyboard
      ? target !== document.body && target !== document.documentElement && range.intersectsNode(target)
      : selectionContainsPoint(range, event.clientX, event.clientY);
    const text = selection.toString();
    if (!selectedAtTarget || !text) return;
    const current = generation;
    popup({ kind: 'copy', position, text }, () => generation === current).catch(() => undefined);
  };
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('pointerdown', cancel);
  window.addEventListener('popstate', cancel);
  window.addEventListener('pagehide', cancel);
  const dispose = () => {
    cancel();
    window.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('pointerdown', cancel);
    window.removeEventListener('popstate', cancel);
    window.removeEventListener('pagehide', cancel);
  };
  return { cancel, dispose };
};
