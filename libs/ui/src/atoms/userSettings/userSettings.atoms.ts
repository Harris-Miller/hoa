/** User settings selectors and writes over the window’s live Hub document. */
import { defaultSettings, normalizeAlwaysHiddenGlobs, readUserSettings, writeUserSettings } from '@lib/hoa-home';
import type { UserSettings } from '@lib/hoa-home';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import { withHandoffModeOverride } from '@lib/orchestration/harness/handoffMode';
import type { HandoffMode } from '@lib/orchestration/harness/handoffMode';
import type { ModelPickerPrefs } from '@lib/orchestration/harness/modelPickerPrefs';
import { SettingsPatch } from '@lib/orchestration/protocol';
import { Effect, Exit, Predicate, Schema, Semaphore } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';

import {
  chatMarkdownRendererChanged,
  commandVisibilityChanged,
  commandVisibilityReset,
  handoffModeEdited,
  handoffModeReset,
  handoffNestingChanged,
} from '../../analytics/catalog.ts';
import type { CommandVisibilityScope } from '../../analytics/catalog.ts';
import { trackEvent } from '../../analytics/trackEvent.ts';
import type { HostRuntimeBag } from '../../createHostRuntime.ts';
import type { CommandVisibilityPrefs } from '../../host/commandVisibilityPrefs.ts';
import { hubControlAtom } from '../../host/hubControl.ts';
import type { PaintedSlotSetting } from '../../theme/themeId.ts';
import {
  readPaintMatchVscodeTheme,
  readPaintThemeSettings,
  writePaintThemeSettings,
} from '../../theme/themePaintCache.ts';
import type { ThemeId } from '../../theme/themes.ts';
import { resolvePaintedThemeId, resolveThemeSettings } from '../../theme/themeSettings.ts';
import type { ThemeSettings } from '../../theme/themeSettings.ts';
import { hostThemeAtom, osPrefersDarkAtom } from '../theme.atoms.ts';
import {
  appOrchestratedAgentsEnabled,
  appOrchestratedAgentsEnabledAtom,
  chatWidthModeAtom,
  midTurnSendModeAtom,
  nestHandoffTargetsAtom,
  showArchivedAtom,
  showArchivedEnabled,
  unwrapUserSettings,
  userSettingsDocumentAtom,
  withCommandVisibilityPrefs,
  withModelPickerPrefs,
  workstreamsEnabled,
  workstreamsEnabledAtom,
} from './userSettingsDocument.atoms.ts';
import type { ChatMarkdownRenderer, ChatWidth, MidTurnSend } from './userSettingsDocument.atoms.ts';

export { appOrchestratedAgentsEnabled, showArchivedEnabled, unwrapUserSettings, workstreamsEnabled };
export type { ChatMarkdownRenderer, ChatWidth, MidTurnSend };

type AtomRuntime = HostRuntimeBag['atomRuntime'];

/** Disable Settings edits only while load is Initial or waiting. */
export const userSettingsEditsDisabled = <E>(result: AsyncResult.AsyncResult<UserSettings, E>): boolean =>
  AsyncResult.isInitial(result) || result.waiting;

/** Prefer confirming session delete when the Settings field is unset. */
export const confirmSessionDeleteEnabled = (settings: UserSettings): boolean => settings.confirmSessionDelete !== false;

/** Developer mode is off when the Settings field is unset. */
export const developerModeEnabled = (settings: UserSettings): boolean => settings.developerModeEnabled === true;

/** Notifications are on when the Settings field is unset. */
export const notificationsEnabled = (settings: UserSettings): boolean => settings.notificationsEnabled !== false;

/** Keep awake is on when the Settings field is unset. */
export const keepAwakeEnabled = (settings: UserSettings): boolean => settings.keepAwakeEnabled !== false;

/** Match VS Code theme is on when the Settings field is unset. */
export const matchVscodeThemeEnabled = (settings: UserSettings): boolean => settings.matchVscodeTheme !== false;

/** Notification sound is on when the Settings field is unset. */
export const notificationSoundEnabled = (settings: UserSettings): boolean =>
  settings.notificationSoundEnabled !== false;

/** Only notify while the Host window is unfocused when the Settings field is unset. */
export const notifyOnlyWhenUnfocusedEnabled = (settings: UserSettings): boolean =>
  settings.notifyOnlyWhenUnfocused !== false;

const settingsDiff = (previous: UserSettings, next: UserSettings) => {
  const diff = (before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> => {
    const result = new Map<string, unknown>();
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const old = before[key];
      const value = after[key];
      if (JSON.stringify(old) !== JSON.stringify(value)) {
        const oldRecord = Predicate.isObject(old);
        const newRecord = Predicate.isObject(value);
        result.set(key, oldRecord || newRecord ? diff(oldRecord ? old : {}, newRecord ? value : {}) : (value ?? null));
      }
    }
    return Object.fromEntries(result);
  };
  const changes = diff(previous, next);
  return Schema.decodeUnknownSync(SettingsPatch)(
    Object.fromEntries(Object.entries(changes).filter(([key]) => Object.hasOwn(SettingsPatch.fields, key))),
  );
};

class SettingsSaveFailed extends Schema.TaggedError<SettingsSaveFailed>()('SettingsSaveFailed', {}) {}

type SettingsWrite = UserSettings | [previous: UserSettings, next: UserSettings] | 'resetPreferences';

export const createUserSettingsAtoms = (runtime: AtomRuntime, ownership: 'hub' | 'disk' = 'disk') => {
  const loadUserSettingsAtom = runtime.atom(() => readUserSettings()).pipe(Atom.keepAlive);

  /** Serialize this window’s patches. The Hub owns the settings writer across windows. */
  const persistLock = Semaphore.makeUnsafe(1);

  /** Send a field-level edit derived from the document the control read. Writes in flight finish before the next one. */
  const persistUserSettingsAtomFn = runtime
    .fn(
      (edit: SettingsWrite, get: Atom.FnContext) =>
        persistLock.withPermits(1)(
          Effect.gen(function* () {
            if (ownership === 'hub') {
              const control = get.registry.get(hubControlAtom);
              if (control === undefined) return yield* new SettingsSaveFailed({});
              const previous = Array.isArray(edit)
                ? edit[0]
                : unwrapUserSettings(get.registry.get(userSettingsDocumentAtom));
              const patch =
                edit === 'resetPreferences' ? edit : settingsDiff(previous, Array.isArray(edit) ? edit[1] : edit);
              if (patch !== 'resetPreferences' && Object.keys(patch).length === 0) return;
              const result = yield* control.patchSettings(patch);
              if (result?.status !== 'ok') return yield* new SettingsSaveFailed({});
              return;
            }

            const settings = edit === 'resetPreferences' ? defaultSettings : Array.isArray(edit) ? edit[1] : edit;
            const exit = yield* Effect.exit(writeUserSettings(settings));
            if (Exit.isFailure(exit)) {
              yield* Effect.logError('Failed to persist User settings', exit.cause);
              return yield* Effect.failCause(exit.cause);
            }
          }).pipe(Effect.uninterruptible, Effect.withSpan('persistUserSettingsAtomFn', { root: true })),
        ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive);

  /** Copies each disk read into the User settings document; never depends on the document, so writes stick. */
  const loadIntoDocumentAtom = Atom.make(get => {
    get.set(userSettingsDocumentAtom, get(loadUserSettingsAtom));
  }).pipe(Atom.keepAlive);

  /** Reactive view over the User settings document. Hub snapshots update it after a commit. */
  const userSettingsAtom = Atom.writable(
    get => {
      get.mount(persistUserSettingsAtomFn);
      if (ownership === 'disk') get.mount(loadIntoDocumentAtom);
      return get(userSettingsDocumentAtom);
    },
    (ctx, next: UserSettings) => {
      const previous = unwrapUserSettings(ctx.get(userSettingsDocumentAtom));
      if (ownership === 'disk') ctx.set(userSettingsDocumentAtom, AsyncResult.success(next));
      ctx.set(persistUserSettingsAtomFn, [previous, next]);
    },
    refresh => {
      if (ownership === 'disk') refresh(loadUserSettingsAtom);
    },
  ).pipe(Atom.keepAlive);

  /** Effective confirm-before-delete preference (on when unset). Write patches User settings. */
  const confirmSessionDeleteAtom = Atom.writable(
    get => confirmSessionDeleteEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), confirmSessionDelete: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Developer mode preference (off when unset). Write patches User settings. */
  const developerModeAtom = Atom.writable(
    get => developerModeEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), developerModeEnabled: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Experimental: Handoff (off when unset). Write patches User settings. */
  const appOrchestratedAgentsAtom = Atom.writable(
    get => get(appOrchestratedAgentsEnabledAtom),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, {
        ...unwrapUserSettings(ctx.get(userSettingsAtom)),
        appOrchestratedAgentsEnabled: enabled,
      });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Experimental: Workstreams (off when unset). Write patches User settings. */
  const workstreamsSettingAtom = Atom.writable(
    get => get(workstreamsEnabledAtom),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), workstreamsEnabled: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Nest Handoff targets (on when unset). Write patches User settings. */
  const nestHandoffTargetsSettingAtom = Atom.writable(
    get => get(nestHandoffTargetsAtom),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), nestHandoffTargets: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Show archived (off when unset). Write patches User settings. */
  const showArchivedSettingAtom = Atom.writable(
    get => get(showArchivedAtom),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), showArchived: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Chat width (Comfortable when unset). Write patches User settings. */
  const chatWidthAtom = Atom.writable(
    get => get(chatWidthModeAtom),
    (ctx, width: ChatWidth) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), chatWidth: width });
    },
  ).pipe(Atom.keepAlive);

  /** Effective mid-turn send (Steer when unset). Write patches User settings. */
  const midTurnSendAtom = Atom.writable(
    get => get(midTurnSendModeAtom),
    (ctx, mode: MidTurnSend) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), midTurnSend: mode });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Notifications preference (on when unset). Write patches User settings. */
  const notificationsEnabledAtom = Atom.writable(
    get => notificationsEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), notificationsEnabled: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Keep awake preference (on when unset). Write patches User settings. */
  const keepAwakeEnabledAtom = Atom.writable(
    get => keepAwakeEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), keepAwakeEnabled: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Match VS Code theme preference (on when unset). Write patches User settings. */
  const matchVscodeThemeAtom = Atom.writable(
    get => {
      const settings = get(userSettingsAtom);
      return AsyncResult.isSuccess(settings) ? matchVscodeThemeEnabled(settings.value) : readPaintMatchVscodeTheme();
    },
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, { ...unwrapUserSettings(ctx.get(userSettingsAtom)), matchVscodeTheme: enabled });
    },
  ).pipe(Atom.keepAlive);

  /** Effective Notification sound preference (on when unset). Write patches User settings. */
  const notificationSoundEnabledAtom = Atom.writable(
    get => notificationSoundEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, {
        ...unwrapUserSettings(ctx.get(userSettingsAtom)),
        notificationSoundEnabled: enabled,
      });
    },
  ).pipe(Atom.keepAlive);

  /** Effective only-when-unfocused preference (on when unset). Write patches User settings. */
  const notifyOnlyWhenUnfocusedAtom = Atom.writable(
    get => notifyOnlyWhenUnfocusedEnabled(unwrapUserSettings(get(userSettingsAtom))),
    (ctx, enabled: boolean) => {
      ctx.set(userSettingsAtom, {
        ...unwrapUserSettings(ctx.get(userSettingsAtom)),
        notifyOnlyWhenUnfocused: enabled,
      });
    },
  ).pipe(Atom.keepAlive);

  /** Normalized Always-hidden globs (empty when unset). Write patches User settings. */
  const alwaysHiddenGlobsAtom = Atom.writable(
    get => normalizeAlwaysHiddenGlobs(unwrapUserSettings(get(userSettingsAtom)).alwaysHiddenGlobs),
    (ctx, globs: readonly string[]) => {
      const normalized = normalizeAlwaysHiddenGlobs(globs);
      const current = unwrapUserSettings(ctx.get(userSettingsAtom));
      if (normalized.length === 0) {
        const { alwaysHiddenGlobs: _removed, ...rest } = current;
        ctx.set(userSettingsAtom, rest);
        return;
      }
      ctx.set(userSettingsAtom, { ...current, alwaysHiddenGlobs: [...normalized] });
    },
  ).pipe(Atom.keepAlive);

  /**
   * Replace the Hidden commands (All set + Provider overrides): persist through `persistUserSettingsAtomFn` and record
   * the change (`reset` for a reset, else the resulting state) only once that write succeeded.
   */
  const setCommandVisibilityPrefsAtomFn = runtime
    .fn(
      (
        arg: {
          readonly count: number;
          readonly prefs: CommandVisibilityPrefs;
          readonly scope: CommandVisibilityScope;
          readonly state: 'hidden' | 'inherit' | 'reset' | 'shown';
        },
        get: Atom.FnContext,
      ) =>
        Effect.gen(function* () {
          const previous = unwrapUserSettings(get.registry.get(userSettingsAtom));
          const next = withCommandVisibilityPrefs(previous, arg.prefs);
          if (ownership === 'disk') get.registry.set(userSettingsDocumentAtom, AsyncResult.success(next));
          yield* get.setResult(persistUserSettingsAtomFn, [previous, next]);
        }).pipe(
          trackEvent(
            arg.state === 'reset'
              ? commandVisibilityReset(arg.scope, arg.count)
              : commandVisibilityChanged(arg.scope, arg.state, arg.count),
          ),
          Effect.withSpan('setCommandVisibilityPrefsAtomFn', { root: true }),
        ),
    )
    .pipe(Atom.keepAlive);

  /** Replace one launch target's Hidden models + Model order. Callers pass already-pruned lists. */
  const setModelPickerPrefsAtom = Atom.writable(
    () => undefined,
    (ctx, arg: { readonly launchTarget: AgentLaunchTarget; readonly prefs: ModelPickerPrefs }) => {
      ctx.set(
        userSettingsAtom,
        withModelPickerPrefs(unwrapUserSettings(ctx.get(userSettingsAtom)), arg.launchTarget, arg.prefs),
      );
    },
  ).pipe(Atom.keepAlive);

  /**
   * Reset one Handoff mode's source prompt and default seed text to the built-ins. Persists through
   * `persistUserSettingsAtomFn` (ordered, toasts on failure) and records the reset only once that write succeeded.
   */
  const resetHandoffModeAtomFn = runtime
    .fn((mode: HandoffMode, get: Atom.FnContext) =>
      Effect.gen(function* () {
        const previous = unwrapUserSettings(get.registry.get(userSettingsAtom));
        const next = withHandoffModeOverride(previous, mode, {
          seedText: undefined,
          sourceGuidance: undefined,
        });
        if (ownership === 'disk') get.registry.set(userSettingsDocumentAtom, AsyncResult.success(next));
        yield* get.setResult(persistUserSettingsAtomFn, [previous, next]);
      }).pipe(trackEvent(handoffModeReset(mode)), Effect.withSpan('resetHandoffModeAtomFn', { root: true })),
    )
    .pipe(Atom.keepAlive);

  /**
   * An edited Handoff mode field is done (blur): persist the current User settings through
   * `persistUserSettingsAtomFn` and record the edit once that write succeeded. A newer settings write that supersedes
   * this one records nothing.
   */
  const editHandoffModeAtomFn = runtime
    .fn((arg: { readonly field: 'seed_text' | 'source_prompt'; readonly mode: HandoffMode }, get: Atom.FnContext) =>
      (ownership === 'hub'
        ? AtomRegistry.getResult(get.registry, persistUserSettingsAtomFn, { suspendOnWaiting: true })
        : get.setResult(persistUserSettingsAtomFn, unwrapUserSettings(get.registry.get(userSettingsAtom)))
      ).pipe(
        trackEvent(handoffModeEdited(arg.mode, arg.field)),
        Effect.withSpan('editHandoffModeAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /**
   * Turn Nest Handoff targets on or off: persist through `persistUserSettingsAtomFn` and record the change only once
   * that write succeeded.
   */
  const setNestHandoffTargetsAtomFn = runtime
    .fn((enabled: boolean, get: Atom.FnContext) =>
      Effect.gen(function* () {
        const previous = unwrapUserSettings(get.registry.get(userSettingsAtom));
        const next = { ...previous, nestHandoffTargets: enabled };
        if (ownership === 'disk') get.registry.set(userSettingsDocumentAtom, AsyncResult.success(next));
        yield* get.setResult(persistUserSettingsAtomFn, [previous, next]);
      }).pipe(
        trackEvent(handoffNestingChanged(enabled)),
        Effect.withSpan('setNestHandoffTargetsAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /**
   * Choose the Chat Markdown Renderer: persist through `persistUserSettingsAtomFn` and record the change only once
   * that write succeeded. The document updates first, so the visible transcript switches immediately.
   */
  const setChatMarkdownRendererAtomFn = runtime
    .fn((renderer: ChatMarkdownRenderer, get: Atom.FnContext) =>
      Effect.gen(function* () {
        const previous = unwrapUserSettings(get.registry.get(userSettingsAtom));
        const next = { ...previous, chatMarkdownRenderer: renderer };
        if (ownership === 'disk') get.registry.set(userSettingsDocumentAtom, AsyncResult.success(next));
        yield* get.setResult(persistUserSettingsAtomFn, [previous, next]);
      }).pipe(
        trackEvent(chatMarkdownRendererChanged(renderer)),
        Effect.withSpan('setChatMarkdownRendererAtomFn', { root: true }),
      ),
    )
    .pipe(Atom.keepAlive);

  /** Resolved light palette / dark palette / Painted slot setting: paint cache until settings load, then User settings. */
  const themeSettingsAtom = Atom.make((get): ThemeSettings => {
    const settings = get(userSettingsAtom);
    if (!AsyncResult.isSuccess(settings)) {
      return readPaintThemeSettings();
    }
    const resolved = resolveThemeSettings(settings.value);
    writePaintThemeSettings(resolved, matchVscodeThemeEnabled(settings.value));
    return resolved;
  }).pipe(Atom.keepAlive);

  /** Keep legacy defaults for fields the Hub patch does not change. */
  const writeThemeSettings = (ctx: Atom.WriteContext<unknown>, patch: Partial<ThemeSettings>) => {
    const next = { ...ctx.get(themeSettingsAtom), ...patch };
    const current = unwrapUserSettings(ctx.get(userSettingsAtom));
    writePaintThemeSettings(next, matchVscodeThemeEnabled(current));
    if (ownership === 'hub') {
      ctx.set(userSettingsAtom, { ...current, ...patch });
      return;
    }
    const { theme: _legacy, ...rest } = current;
    ctx.set(userSettingsAtom, { ...rest, ...next });
  };

  /** Light palette. Write patches User settings. */
  const lightThemeAtom = Atom.writable(
    get => get(themeSettingsAtom).lightTheme,
    (ctx, id: ThemeId) => {
      writeThemeSettings(ctx, { lightTheme: id });
    },
  ).pipe(Atom.keepAlive);

  /** Dark palette. Write patches User settings. */
  const darkThemeAtom = Atom.writable(
    get => get(themeSettingsAtom).darkTheme,
    (ctx, id: ThemeId) => {
      writeThemeSettings(ctx, { darkTheme: id });
    },
  ).pipe(Atom.keepAlive);

  /** Painted slot setting (always light / always dark / use system). Write patches User settings. */
  const paintedSlotAtom = Atom.writable(
    get => get(themeSettingsAtom).paintedSlot,
    (ctx, setting: PaintedSlotSetting) => {
      writeThemeSettings(ctx, { paintedSlot: setting });
    },
  ).pipe(Atom.keepAlive);

  /** Painted palette id (read-only): the slot the setting, OS and Host pick, filled by that slot's palette. */
  const themeAtom: Atom.Atom<ThemeId> = Atom.make(get =>
    resolvePaintedThemeId({
      hostMode: get(hostThemeAtom)?.colors.mode,
      osPrefersDark: get(osPrefersDarkAtom),
      settings: get(themeSettingsAtom),
    }),
  ).pipe(Atom.keepAlive);

  return {
    alwaysHiddenGlobsAtom,
    appOrchestratedAgentsAtom,
    workstreamsSettingAtom,
    nestHandoffTargetsSettingAtom,
    setNestHandoffTargetsAtomFn,
    chatWidthAtom,
    setChatMarkdownRendererAtomFn,
    confirmSessionDeleteAtom,
    darkThemeAtom,
    developerModeAtom,
    keepAwakeEnabledAtom,
    lightThemeAtom,
    matchVscodeThemeAtom,
    midTurnSendAtom,
    notificationSoundEnabledAtom,
    notificationsEnabledAtom,
    notifyOnlyWhenUnfocusedAtom,
    paintedSlotAtom,
    persistUserSettingsAtomFn,
    editHandoffModeAtomFn,
    resetHandoffModeAtomFn,
    setCommandVisibilityPrefsAtomFn,
    setModelPickerPrefsAtom,
    showArchivedSettingAtom,
    themeAtom,
    userSettingsAtom,
  };
};
