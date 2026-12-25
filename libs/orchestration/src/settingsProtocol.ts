import {
  CommandVisibilitySchema,
  HandoffModeOverrideSchema,
  KnownUserSettingsSchema,
  ModelListSchema,
} from '@lib/hoa-home';
import { Schema } from 'effect';

const { fields } = KnownUserSettingsSchema;
const edit = <S extends Schema.Constraint>(schema: S) => Schema.optionalKey(Schema.NullOr(schema));
const entries = <S extends Schema.Constraint>(schema: S) => Schema.Record(Schema.String, Schema.NullOr(schema));
const mode = HandoffModeOverrideSchema.fields;
const modePatch = Schema.Struct({
  seedText: edit(mode.seedText.schema),
  sourceGuidance: edit(mode.sourceGuidance.schema),
});

/**
 * Omitted leaves are unchanged, null removes a leaf or map entry, and arrays replace the whole value.
 * Provider enablement uses Provider commands so the writer and runtime share the per-Provider lock.
 */
export const SettingsPatch = Schema.Struct({
  alwaysHiddenGlobs: edit(fields.alwaysHiddenGlobs.schema),
  appOrchestratedAgentsEnabled: edit(fields.appOrchestratedAgentsEnabled.schema),
  chatMarkdownRenderer: edit(fields.chatMarkdownRenderer.schema),
  chatWidth: edit(fields.chatWidth.schema),
  commandOverrides: Schema.optionalKey(entries(entries(CommandVisibilitySchema))),
  confirmSessionDelete: edit(fields.confirmSessionDelete.schema),
  darkTheme: edit(fields.darkTheme.schema),
  developerModeEnabled: edit(fields.developerModeEnabled.schema),
  handoffModes: Schema.optionalKey(
    Schema.Struct({
      continue: Schema.optionalKey(modePatch),
      fresh_start: Schema.optionalKey(modePatch),
      implement_plan: Schema.optionalKey(modePatch),
      second_opinion: Schema.optionalKey(modePatch),
    }),
  ),
  hiddenCommands: edit(fields.hiddenCommands.schema),
  hiddenModels: Schema.optionalKey(entries(ModelListSchema)),
  keepAwakeEnabled: edit(fields.keepAwakeEnabled.schema),
  lightTheme: edit(fields.lightTheme.schema),
  matchVscodeTheme: edit(fields.matchVscodeTheme.schema),
  midTurnSend: edit(fields.midTurnSend.schema),
  modelOrder: Schema.optionalKey(entries(ModelListSchema)),
  nestHandoffTargets: edit(fields.nestHandoffTargets.schema),
  notificationSoundEnabled: edit(fields.notificationSoundEnabled.schema),
  notificationsEnabled: edit(fields.notificationsEnabled.schema),
  notifyOnlyWhenUnfocused: edit(fields.notifyOnlyWhenUnfocused.schema),
  paintedSlot: edit(fields.paintedSlot.schema),
  showArchived: edit(fields.showArchived.schema),
  showProvidersOnStartup: edit(fields.showProvidersOnStartup.schema),
  skippedExtensionVersion: edit(fields.skippedExtensionVersion.schema),
  theme: Schema.optionalKey(Schema.Null),
  workstreamsEnabled: edit(fields.workstreamsEnabled.schema),
});
export type SettingsPatch = typeof SettingsPatch.Type;

export const PatchSettingsEnvelope = Schema.Struct({
  requestId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  type: Schema.Literal('patchSettings'),
});

export const PatchSettingsFrame = Schema.Struct({
  ...PatchSettingsEnvelope.fields,
  patch: SettingsPatch,
  resetPreferences: Schema.optionalKey(Schema.Boolean),
});
export type PatchSettingsFrame = typeof PatchSettingsFrame.Type;

export const SettingsChangedFrame = Schema.Struct({
  revision: Schema.Int,
  settings: KnownUserSettingsSchema,
  type: Schema.Literal('settingsChanged'),
});
export type SettingsChangedFrame = typeof SettingsChangedFrame.Type;

export const SettingsChunkFrame = Schema.Struct({
  count: Schema.Int,
  data: Schema.String,
  index: Schema.Int,
  revision: Schema.Int,
  type: Schema.Literal('settingsChunk'),
});
export type SettingsChunkFrame = typeof SettingsChunkFrame.Type;

export const PatchSettingsResult = Schema.Struct({
  requestId: Schema.String,
  status: Schema.Literals(['ok', 'invalid', 'unavailable', 'stale-socket', 'save-failed']),
  type: Schema.Literal('patchSettingsResult'),
});
export type PatchSettingsResult = typeof PatchSettingsResult.Type;
