import { useAtomSet, useAtomValue } from '@effect/atom-react';
import { HANDOFF_FIXED_SUFFIX } from '@lib/orchestration/harness/handoffDocument';
import {
  effectiveSeedText,
  effectiveSourceGuidance,
  HANDOFF_MODE_DEFINITIONS,
  VISIBLE_HANDOFF_MODES,
  withHandoffModeOverride,
} from '@lib/orchestration/harness/handoffMode';
import type { HandoffMode } from '@lib/orchestration/harness/handoffMode';
import { Fragment, useRef, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Textarea } from '#ui/textarea';

import { editHandoffModeAtomFn, resetHandoffModeAtomFn, userSettingsAtom } from '../atoms/boundHarnessAtoms.ts';
import { unwrapUserSettings } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { SettingsRow } from './SettingsSection.tsx';

/**
 * A text field over a stored value. Typing a non-blank value commits it at once; clearing the field keeps the blank
 * as an in-progress edit (nothing is stored, so select-all + delete does not snap back to the default) and blur
 * restores the stored value.
 */
const OverrideField: FC<{
  readonly ariaLabel: string;
  readonly disabled: boolean;
  readonly id: string;
  readonly onCommit: (value: string) => void;
  /** Called once on blur after at least one commit during the focus. */
  readonly onEdited: () => void;
  readonly value: string;
}> = ({ ariaLabel, disabled, id, onCommit, onEdited, value }) => {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const committed = useRef(false);
  return (
    <Textarea
      aria-label={ariaLabel}
      disabled={disabled}
      id={id}
      onBlur={() => {
        setDraft(undefined);
        if (committed.current) {
          committed.current = false;
          onEdited();
        }
      }}
      onChange={event => {
        setDraft(event.target.value);
        if (event.target.value.trim() !== '') {
          committed.current = true;
          onCommit(event.target.value);
        }
      }}
      value={draft ?? value}
    />
  );
};

/** Settings → Handoffs: per-mode overrides of a Handoff mode's source guidance and default Seed text, with reset. */
export const HandoffModesSettings: FC<{ readonly disabled: boolean }> = ({ disabled }) => {
  const settings = unwrapUserSettings(useAtomValue(userSettingsAtom));
  const setSettings = useAtomSet(userSettingsAtom);
  const resetMode = useAtomSet(resetHandoffModeAtomFn);
  const editedMode = useAtomSet(editHandoffModeAtomFn);
  const patch = (mode: HandoffMode, fields: { seedText?: string | undefined; sourceGuidance?: string | undefined }) => {
    setSettings(withHandoffModeOverride(settings, mode, fields));
  };

  return (
    <>
      <SettingsRow
        title="Handoff modes"
        description="Per-mode source prompt and default seed text for the Handoff modal. The fixed part of the prompt (redaction and delivery instructions) cannot be edited."
      />
      {VISIBLE_HANDOFF_MODES.map(mode => {
        const { label, sourceGuidance } = HANDOFF_MODE_DEFINITIONS[mode];
        const override = settings.handoffModes?.[mode];
        const customized = override?.seedText !== undefined || override?.sourceGuidance !== undefined;
        return (
          <Fragment key={mode}>
            <SettingsRow
              title={label}
              description={
                sourceGuidance === undefined ? 'Never prompts the source session.' : `Handoff mode: ${label}.`
              }
            >
              <Button
                aria-label={`Reset ${label} to default`}
                disabled={disabled || !customized}
                onClick={() => {
                  resetMode(mode);
                }}
                size="sm"
                variant="outline"
              >
                Reset to default
              </Button>
            </SettingsRow>
            {sourceGuidance === undefined ? null : (
              <>
                <SettingsRow
                  title={`${label}: Source prompt`}
                  description="Sent to the source session so it writes the handoff document."
                  below={
                    <OverrideField
                      ariaLabel={`${label} source prompt`}
                      disabled={disabled}
                      id={`handoff-${mode}-guidance`}
                      onCommit={value => {
                        patch(mode, { sourceGuidance: value });
                      }}
                      onEdited={() => {
                        editedMode({ field: 'source_prompt', mode });
                      }}
                      value={effectiveSourceGuidance(settings, mode) ?? ''}
                    />
                  }
                />
                <SettingsRow
                  title={`${label}: Fixed prompt (read-only)`}
                  description="Redaction and delivery instructions added after the source prompt. Cannot be edited."
                  below={
                    <Textarea
                      aria-label={`${label} fixed prompt (read-only)`}
                      id={`handoff-${mode}-fixed`}
                      readOnly
                      value={HANDOFF_FIXED_SUFFIX}
                    />
                  }
                />
              </>
            )}
            <SettingsRow
              title={`${label}: Default seed text`}
              description="Closing instruction of the target's first prompt; the Handoff modal starts with it."
              below={
                <OverrideField
                  ariaLabel={`${label} default seed text`}
                  disabled={disabled}
                  id={`handoff-${mode}-seed`}
                  onCommit={value => {
                    patch(mode, { seedText: value });
                  }}
                  onEdited={() => {
                    editedMode({ field: 'seed_text', mode });
                  }}
                  value={effectiveSeedText(settings, mode)}
                />
              }
            />
          </Fragment>
        );
      })}
    </>
  );
};
