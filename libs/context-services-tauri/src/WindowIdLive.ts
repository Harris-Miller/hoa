import { persistedWindowId, WindowId } from '@lib/context-services';
import { Layer } from 'effect';

const WINDOW_ID_KEY = 'hoa.windowId';

/** Desktop's Window ID lives in `sessionStorage`: it survives a reload and is this window's alone. */
export const WindowIdLive = Layer.sync(WindowId, () =>
  persistedWindowId({
    load: () => sessionStorage.getItem(WINDOW_ID_KEY) ?? undefined,
    save: id => {
      sessionStorage.setItem(WINDOW_ID_KEY, id);
    },
  }),
);
