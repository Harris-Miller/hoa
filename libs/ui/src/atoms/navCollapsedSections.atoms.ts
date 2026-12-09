import { Atom } from 'effect/reactivity';

/** Persisted collapsed section keys (Project ids + Pinned) of the Sessions page nav rail. Default is expanded. */
export const NAV_COLLAPSED_SECTIONS_STORAGE_KEY = 'hoa-nav-collapsed-sections';

export const readCollapsedNavSections = (): ReadonlySet<string> => {
  try {
    const raw = localStorage.getItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY);
    if (raw === null) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((entry): entry is string => typeof entry === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
};

export const writeCollapsedNavSections = (keys: ReadonlySet<string>): void => {
  try {
    localStorage.setItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // layout preference is best-effort
  }
};

export const collapsedNavSectionsAtom = Atom.writable(
  () => readCollapsedNavSections(),
  (ctx, next: ReadonlySet<string>) => {
    writeCollapsedNavSections(next);
    ctx.setSelf(next);
  },
).pipe(Atom.keepAlive);
