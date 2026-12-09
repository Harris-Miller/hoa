import { afterEach, assert, describe, it } from '@effect/vitest';

import {
  NAV_COLLAPSED_SECTIONS_STORAGE_KEY,
  readCollapsedNavSections,
  writeCollapsedNavSections,
} from './navCollapsedSections.atoms.ts';

const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

afterEach(() => {
  if (originalLocalStorage === undefined) Reflect.deleteProperty(globalThis, 'localStorage');
  else Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
});

const installMemoryLocalStorage = (): void => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      clear: () => {
        store.clear();
      },
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  });
};

const installThrowingLocalStorage = (): void => {
  const fail = (): never => {
    throw new Error('storage unavailable');
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: fail, setItem: fail },
  });
};

describe('readCollapsedNavSections / writeCollapsedNavSections', () => {
  it('defaults to an empty set when unset', () => {
    installMemoryLocalStorage();
    assert.strictEqual(readCollapsedNavSections().size, 0);
  });

  it('round-trips through localStorage', () => {
    installMemoryLocalStorage();
    writeCollapsedNavSections(new Set(['a', 'b']));
    assert.strictEqual(localStorage.getItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY), '["a","b"]');
    assert.deepStrictEqual([...readCollapsedNavSections()], ['a', 'b']);
  });

  it('returns an empty set for corrupt JSON', () => {
    installMemoryLocalStorage();
    localStorage.setItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY, '{nope');
    assert.strictEqual(readCollapsedNavSections().size, 0);
  });

  it('returns an empty set for non-array JSON', () => {
    installMemoryLocalStorage();
    localStorage.setItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY, '{"a":1}');
    assert.strictEqual(readCollapsedNavSections().size, 0);
  });

  it('drops non-string entries', () => {
    installMemoryLocalStorage();
    localStorage.setItem(NAV_COLLAPSED_SECTIONS_STORAGE_KEY, '["a",1,null,"b"]');
    assert.deepStrictEqual([...readCollapsedNavSections()], ['a', 'b']);
  });

  it('survives throwing localStorage', () => {
    installThrowingLocalStorage();
    assert.strictEqual(readCollapsedNavSections().size, 0);
    writeCollapsedNavSections(new Set(['a']));
  });
});
