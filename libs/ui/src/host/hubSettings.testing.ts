import type { UserSettings } from '@lib/hoa-home';
import { Effect, Predicate } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { currentUserSettings, userSettingsDocumentAtom } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { hubControlAtom } from './hubControl.ts';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && !Array.isArray(value);

const merge = (settings: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
  const result = new Map(Object.entries(settings));
  for (const [key, value] of Object.entries(patch)) {
    const previous = result.get(key);
    if (value === null) result.delete(key);
    else result.set(key, isRecord(value) ? merge(isRecord(previous) ? previous : {}, value) : value);
  }
  return Object.fromEntries(result);
};

/** The settings controls operate on the same document and patch interface as the real window client. */
export const installTestHubSettings = (registry: AtomRegistry.AtomRegistry, initial: UserSettings = {}) => {
  registry.set(userSettingsDocumentAtom, AsyncResult.success(initial));
  registry.set(hubControlAtom, {
    instance: Symbol('Test Hub'),
    command: () => Effect.succeed(undefined),
    select: () => Effect.void,
    subscribe: () => Effect.void,
    unsubscribe: () => Effect.void,
    patchSettings: patch =>
      Effect.sync(() => {
        const settings = patch === 'resetPreferences' ? {} : merge(currentUserSettings(registry), patch);
        registry.set(userSettingsDocumentAtom, AsyncResult.success(settings));
        return { requestId: 'test', status: 'ok', type: 'patchSettingsResult' };
      }),
  });
};
