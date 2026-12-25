import { Schema } from 'effect';

/** Chat width options, narrowest to widest. */
export const CHAT_WIDTHS = ['comfortable', 'wide', 'full'] as const;

/** Chat Markdown Renderers, default first. A union, not a Boolean, so a third renderer needs no schema change. */
export const CHAT_MARKDOWN_RENDERERS = ['default', 'tanstack'] as const;

/** Handoff modes (glossary: Handoff mode), in picker order. */
export const HANDOFF_MODES = ['continue', 'implement_plan', 'second_opinion', 'fresh_start'] as const;

/** One Handoff mode's overrides of its built-in defaults; an absent field keeps the default. */
export const HandoffModeOverrideSchema = Schema.Struct({
  seedText: Schema.optionalKey(Schema.String),
  sourceGuidance: Schema.optionalKey(Schema.String),
});

export const CommandVisibilitySchema = Schema.Literals(['hide', 'show']);
export const ModelListSchema = Schema.Array(Schema.String);

/** The preferences understood by this build. */
export const KnownUserSettingsSchema = Schema.Struct({
  alwaysHiddenGlobs: Schema.optionalKey(Schema.Array(Schema.String)),
  appOrchestratedAgentsEnabled: Schema.optionalKey(Schema.Boolean),
  /** Chat Markdown Renderer for the transcript; `default` (react-markdown) when unset. */
  chatMarkdownRenderer: Schema.optionalKey(Schema.Literals(CHAT_MARKDOWN_RENDERERS)),
  chatWidth: Schema.optionalKey(Schema.Literals(CHAT_WIDTHS)),
  /** Per launch target: bare command name -> explicit `hide` / `show` (glossary: Provider override). */
  commandOverrides: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, CommandVisibilitySchema)),
  ),
  confirmSessionDelete: Schema.optionalKey(Schema.Boolean),
  darkTheme: Schema.optionalKey(Schema.String),
  developerModeEnabled: Schema.optionalKey(Schema.Boolean),
  handoffModes: Schema.optionalKey(
    Schema.Struct({
      continue: Schema.optionalKey(HandoffModeOverrideSchema),
      fresh_start: Schema.optionalKey(HandoffModeOverrideSchema),
      implement_plan: Schema.optionalKey(HandoffModeOverrideSchema),
      second_opinion: Schema.optionalKey(HandoffModeOverrideSchema),
    }),
  ),
  /** Bare names hidden from the Composer menus for every provider (glossary: All). */
  hiddenCommands: Schema.optionalKey(Schema.Array(Schema.String)),
  hiddenModels: Schema.optionalKey(Schema.Record(Schema.String, ModelListSchema)),
  keepAwakeEnabled: Schema.optionalKey(Schema.Boolean),
  lightTheme: Schema.optionalKey(Schema.String),
  matchVscodeTheme: Schema.optionalKey(Schema.Boolean),
  midTurnSend: Schema.optionalKey(Schema.Literals(['steer', 'queue'])),
  modelOrder: Schema.optionalKey(Schema.Record(Schema.String, ModelListSchema)),
  /** Nest Handoff targets under their source in the session list; on when unset. */
  nestHandoffTargets: Schema.optionalKey(Schema.Boolean),
  notificationSoundEnabled: Schema.optionalKey(Schema.Boolean),
  notificationsEnabled: Schema.optionalKey(Schema.Boolean),
  notifyOnlyWhenUnfocused: Schema.optionalKey(Schema.Boolean),
  paintedSlot: Schema.optionalKey(Schema.String),
  providerEnabled: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  skippedExtensionVersion: Schema.optionalKey(Schema.String),
  showArchived: Schema.optionalKey(Schema.Boolean),
  showProvidersOnStartup: Schema.optionalKey(Schema.Boolean),
  /** Legacy single palette id; read-only, replaced by `lightTheme` / `darkTheme` / `paintedSlot`. */
  theme: Schema.optionalKey(Schema.String),
  workstreamsEnabled: Schema.optionalKey(Schema.Boolean),
});

export const UserSettingsSchema = Schema.StructWithRest(KnownUserSettingsSchema, [
  Schema.Record(Schema.String, Schema.Unknown),
]);

export type UserSettings = typeof UserSettingsSchema.Type;

export const defaultSettings: UserSettings = {};

const EMPTY_ALWAYS_HIDDEN_GLOBS: readonly string[] = [];

/** Trim, drop empties, dedupe (first wins). Unset / empty → `[]`. */
export const normalizeAlwaysHiddenGlobs = (globs: readonly string[] | undefined): readonly string[] => {
  if (globs === undefined || globs.length === 0) {
    return EMPTY_ALWAYS_HIDDEN_GLOBS;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of globs) {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out.length === 0 ? EMPTY_ALWAYS_HIDDEN_GLOBS : out;
};

/** JSON string codec for user settings (pretty-printed). */
export const UserSettingsJsonString = Schema.fromJsonString(UserSettingsSchema, { space: 2 });
