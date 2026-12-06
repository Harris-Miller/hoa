import { useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import type { FC } from 'react';

import { resetHandoffModeAtomFn, userSettingsAtom } from '../atoms/boundHarnessAtoms.ts';
import { unwrapUserSettings } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import { HANDOFF_FIXED_SUFFIX } from '../host/handoffDocument.ts';
import {
  effectiveSeedText,
  effectiveSourceGuidance,
  HANDOFF_MODE_DEFINITIONS,
  HANDOFF_MODES,
  withHandoffModeOverride,
} from '../host/handoffMode.ts';
import type { HandoffMode } from '../host/handoffMode.ts';
import { FieldLabel } from './FieldLabel.tsx';

/**
 * A text field over a stored value. Typing a non-blank value commits it at once; clearing the field keeps the blank
 * as an in-progress edit (nothing is stored, so select-all + delete does not snap back to the default) and blur
 * restores the stored value.
 */
const OverrideField: FC<{
  readonly disabled: boolean;
  readonly id: string;
  readonly onCommit: (value: string) => void;
  readonly value: string;
}> = ({ disabled, id, onCommit, value }) => {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  return (
    <TextField
      disabled={disabled}
      fullWidth
      id={id}
      multiline
      onBlur={() => {
        setDraft(undefined);
      }}
      onChange={event => {
        setDraft(event.target.value);
        if (event.target.value.trim() !== '') {
          onCommit(event.target.value);
        }
      }}
      size="small"
      value={draft ?? value}
    />
  );
};

/** Settings → General: per-mode overrides of a Handoff mode's source guidance and default Seed text, with reset. */
export const HandoffModesSettings: FC<{ readonly disabled: boolean }> = ({ disabled }) => {
  const settings = unwrapUserSettings(useAtomValue(userSettingsAtom));
  const setSettings = useAtomSet(userSettingsAtom);
  const resetMode = useAtomSet(resetHandoffModeAtomFn);
  const patch = (mode: HandoffMode, fields: { seedText?: string | undefined; sourceGuidance?: string | undefined }) => {
    setSettings(withHandoffModeOverride(settings, mode, fields));
  };

  return (
    <Stack spacing={2}>
      {HANDOFF_MODES.map(mode => {
        const { label, sourceGuidance } = HANDOFF_MODE_DEFINITIONS[mode];
        const override = settings.handoffModes?.[mode];
        const customized = override?.seedText !== undefined || override?.sourceGuidance !== undefined;
        return (
          <Box component="section" aria-label={`${label} Handoff mode`} key={mode}>
            <Typography variant="subtitle2">{label}</Typography>
            <Stack spacing={1} sx={{ mt: 0.5 }}>
              {sourceGuidance === undefined ? (
                <Typography color="text.secondary" variant="body2">
                  Never prompts the source session.
                </Typography>
              ) : (
                <>
                  <FieldLabel fullWidth htmlFor={`handoff-${mode}-guidance`} label="Source prompt">
                    <OverrideField
                      disabled={disabled}
                      id={`handoff-${mode}-guidance`}
                      onCommit={value => {
                        patch(mode, { sourceGuidance: value });
                      }}
                      value={effectiveSourceGuidance(settings, mode) ?? ''}
                    />
                  </FieldLabel>
                  <FieldLabel fullWidth htmlFor={`handoff-${mode}-fixed`} label="Fixed prompt (read-only)">
                    <TextField
                      fullWidth
                      id={`handoff-${mode}-fixed`}
                      multiline
                      size="small"
                      slotProps={{ input: { readOnly: true } }}
                      value={HANDOFF_FIXED_SUFFIX}
                    />
                  </FieldLabel>
                </>
              )}
              <FieldLabel fullWidth htmlFor={`handoff-${mode}-seed`} label="Default seed text">
                <OverrideField
                  disabled={disabled}
                  id={`handoff-${mode}-seed`}
                  onCommit={value => {
                    patch(mode, { seedText: value });
                  }}
                  value={effectiveSeedText(settings, mode)}
                />
              </FieldLabel>
              <Box>
                <Button
                  disabled={disabled || !customized}
                  onClick={() => {
                    resetMode(mode);
                  }}
                  size="small"
                  sx={{ textTransform: 'none' }}
                >
                  Reset to default
                </Button>
              </Box>
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
};
