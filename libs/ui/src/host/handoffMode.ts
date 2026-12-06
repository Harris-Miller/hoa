import { HANDOFF_MODES } from '@lib/hoa-home';
import type { UserSettings } from '@lib/hoa-home';

import { DEFAULT_SEED_TEXT, HANDOFF_CONTENT_GUIDANCE } from './handoffDocument.ts';

/** Handoff modes (glossary: Handoff mode): the closed set of kinds of Handoff. */
export type HandoffMode = (typeof HANDOFF_MODES)[number];
export { HANDOFF_MODES };

/** Modes currently offered in the UI. Implement plan remains available internally. */
export const VISIBLE_HANDOFF_MODES = HANDOFF_MODES.filter(mode => mode !== 'implement_plan');

/** Where a mode's built-in default target launch target comes from; `undefined` leaves the picker as it is. */
type DefaultTarget = 'source' | undefined;

type HandoffModeDefinition = {
  readonly defaultTarget: DefaultTarget;
  readonly label: string;
  readonly seedText: string;
  /** The editable part of the source prompt; `undefined` when the mode never prompts the source session. */
  readonly sourceGuidance: string | undefined;
};

export const HANDOFF_MODE_DEFINITIONS: Readonly<Record<HandoffMode, HandoffModeDefinition>> = {
  continue: {
    defaultTarget: undefined,
    label: 'Continue',
    seedText: DEFAULT_SEED_TEXT,
    sourceGuidance: HANDOFF_CONTENT_GUIDANCE,
  },
  fresh_start: {
    defaultTarget: 'source',
    label: 'Fresh start',
    seedText: 'Continue the work described in the handoff, picking up where it left off.',
    sourceGuidance: `Write a handoff document capturing everything needed to carry on this same work in a clean context, with no loss of momentum.

Include the goal, what is done, what is in progress, and the exact next step. Reference specs, plans, issues and files by path or URL instead of copying them.`,
  },
  implement_plan: {
    defaultTarget: undefined,
    label: 'Implement plan',
    // The target's prompt always begins `Implement <plan file>`; the seed is only the closing instruction after it.
    seedText: 'Ask me before starting if anything in the plan is unclear.',
    sourceGuidance: undefined,
  },
  second_opinion: {
    defaultTarget: undefined,
    label: 'Second opinion',
    seedText:
      'Review the work described in the handoff critically and give a second opinion: point out bugs, risks and better alternatives. Do not change anything unless asked.',
    sourceGuidance: `Write a handoff document so an independent reviewer can assess the work so far.

Cover what was asked for, what was changed and why, the files touched, how it was verified, and the parts you are least sure about. Reference specs, plans, issues and diffs by path or URL instead of copying them.`,
  },
};

/**
 * A mode and what that mode needs: only Implement plan carries a plan file. The public shape of a Handoff's mode, so
 * a plan-less Implement plan (or a stray plan file on another mode) is not representable.
 */
export type HandoffModeChoice =
  | { readonly mode: Exclude<HandoffMode, 'implement_plan'>; readonly planFile?: undefined }
  | { readonly mode: 'implement_plan'; readonly planFile: string };

export const isHandoffMode = (value: string): value is HandoffMode =>
  (HANDOFF_MODES as readonly string[]).includes(value);

/** A mode's source guidance as set in User settings, else its built-in default; `undefined` for a mode with no source turn. */
export const effectiveSourceGuidance = (settings: UserSettings, mode: HandoffMode): string | undefined => {
  const builtIn = HANDOFF_MODE_DEFINITIONS[mode].sourceGuidance;
  const override = settings.handoffModes?.[mode]?.sourceGuidance;
  return builtIn === undefined ? undefined : override === undefined || override.trim() === '' ? builtIn : override;
};

/** A mode's default seed text as set in User settings, else its built-in default. */
export const effectiveSeedText = (settings: UserSettings, mode: HandoffMode): string => {
  const override = settings.handoffModes?.[mode]?.seedText;
  return override === undefined || override.trim() === '' ? HANDOFF_MODE_DEFINITIONS[mode].seedText : override;
};

type ModeOverride = NonNullable<NonNullable<UserSettings['handoffModes']>[HandoffMode]>;

/** Settings with one mode's overrides patched (`undefined` resets a field to the built-in default); empty entries drop. */
export const withHandoffModeOverride = (
  settings: UserSettings,
  mode: HandoffMode,
  patch: { readonly seedText?: string | undefined; readonly sourceGuidance?: string | undefined },
): UserSettings => {
  const current = settings.handoffModes?.[mode] ?? {};
  const merged = { ...current, ...patch };
  const next: ModeOverride = {
    ...(merged.seedText === undefined ? {} : { seedText: merged.seedText }),
    ...(merged.sourceGuidance === undefined ? {} : { sourceGuidance: merged.sourceGuidance }),
  };
  const { [mode]: _dropped, ...others } = settings.handoffModes ?? {};
  const handoffModes = Object.keys(next).length === 0 ? others : { ...others, [mode]: next };
  const { handoffModes: _old, ...rest } = settings;
  return Object.keys(handoffModes).length === 0 ? rest : { ...rest, handoffModes };
};
