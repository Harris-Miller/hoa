import { Context } from 'effect';

/** Where a Host keeps its Window ID: storage that outlives a reload but is this window's alone. */
export type WindowIdStore = {
  readonly load: () => string | undefined;
  readonly save: (id: string) => void;
};

export const persistedWindowId = (store: WindowIdStore): string => {
  const saved = store.load();
  if (saved !== undefined) return saved;
  const id = crypto.randomUUID();
  store.save(id);
  return id;
};

const WINDOW_ID_KEY = 'hoa.windowId';

/**
 * Identifies this window to the Hub across reloads (unlike `appSessionId`, which is new each load), so it gets its
 * attachments back. The default is `sessionStorage` (desktop); the VS Code webview provides its own state-backed value.
 */
export const WindowId = Context.Reference<string>('@lib/context-services/WindowId', {
  defaultValue: () =>
    typeof sessionStorage === 'undefined'
      ? crypto.randomUUID()
      : persistedWindowId({
          load: () => sessionStorage.getItem(WINDOW_ID_KEY) ?? undefined,
          save: id => {
            sessionStorage.setItem(WINDOW_ID_KEY, id);
          },
        }),
});
