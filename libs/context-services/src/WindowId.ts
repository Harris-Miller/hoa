import { Context } from 'effect';

/** Where a Host keeps its Window ID: storage that outlives a reload but is this window's alone. */
export type WindowIdStore = {
  readonly load: () => string | undefined;
  readonly save: (id: string) => void;
};

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The stored ID, or a new one when nothing usable is stored. Unavailable storage costs only reload survival. */
export const persistedWindowId = (store: WindowIdStore): string => {
  try {
    const saved = store.load();
    if (saved !== undefined && UUID.test(saved)) return saved;
  } catch {
    // Unreadable storage: fall through to a new ID.
  }
  const id = crypto.randomUUID();
  try {
    store.save(id);
  } catch {
    // Unwritable storage: the ID lasts until the next load.
  }
  return id;
};

/**
 * Identifies this window to the Hub across reloads (unlike `appSessionId`, which is new each load), so it gets its
 * attachments back. Each Host provides its own persisted value; the default lasts one page load.
 */
export const WindowId = Context.Reference<string>('@lib/context-services/WindowId', {
  defaultValue: () => crypto.randomUUID(),
});
