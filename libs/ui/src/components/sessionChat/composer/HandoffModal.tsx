import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { useContext, useState } from 'react';
import type { FC } from 'react';

import { backendHarnessSnapshotAtom } from '../../../atoms/backendState.atoms.ts';
import { ensureProjectForPathAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import type { HandoffLocation } from '../../../atoms/handoff.atoms.ts';
import { pickerProjectsAtom } from '../../../atoms/projectsState.atoms.ts';
import {
  modelPickerPrefsAtom,
  unwrapUserSettings,
  userSettingsDocumentAtom,
} from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import {
  effectiveVirtualValues,
  hardResetForAgent,
  optionsWithValues,
  rowForModel,
  startingModelId,
} from '../../../host/configOptionIndexUi.ts';
import { preserveConfigValuesOnModelChange } from '../../../host/configProbe.ts';
import type { ConfigOptionIndex, ConfigOptionValues } from '../../../host/configProbe.ts';
import type { HandoffSourceLocation } from '../../../host/handoffLocation.ts';
import {
  effectiveSeedText,
  HANDOFF_MODE_DEFINITIONS,
  isHandoffMode,
  VISIBLE_HANDOFF_MODES,
} from '../../../host/handoffMode.ts';
import type { HandoffMode, HandoffModeChoice } from '../../../host/handoffMode.ts';
import { projectLabelWithCaption } from '../../../host/projectParentCaption.ts';
import { projectOfRecord } from '../../../host/projectResolution.ts';
import type { ConfigValueDiff } from '../../../host/sessionConfiguration.ts';
import { directoriesButtonLabel } from '../../../host/sessionDirectories.ts';
import { AdditionalDirectoriesDialog } from '../../AdditionalDirectoriesDialog.tsx';
import { useDirectoryPicker } from '../../DirectoryPickerContext.tsx';
import { FieldLabel } from '../../FieldLabel.tsx';
import { ConfigChipRow } from '../configChips/ConfigChipRow.tsx';

/** Select values that are not a Project path. */
// Never empty: MUI's Select shows nothing for an empty value.
const SOURCE_PROJECT = '\u0000source-project';
const ADD_PROJECT = '\u0000add-project';

export type HandoffModalConfirm = HandoffModeChoice & {
  readonly background: boolean;
  readonly configValues: ConfigOptionValues;
  readonly location: HandoffLocation;
  /** The closing instruction of the target's first prompt, for this Handoff only. */
  readonly seedText: string;
  readonly targetLaunchTarget: AgentLaunchTarget;
};

const initialLaunchTarget = (
  usableLaunchTargets: readonly AgentLaunchTarget[],
  sourceLaunchTarget: AgentLaunchTarget,
): AgentLaunchTarget | undefined =>
  usableLaunchTargets.includes(sourceLaunchTarget) ? sourceLaunchTarget : usableLaunchTargets[0];

export const HandoffModal: FC<{
  readonly getConfigOptionIndex: (launchTarget: AgentLaunchTarget) => ConfigOptionIndex | undefined;
  /** Why the MCP hub is unavailable: the modes that prompt the source session (all but Implement plan) are disabled. */
  readonly hubUnavailableReason?: string;
  readonly onCancel: () => void;
  readonly onClientError?: (error: unknown) => void;
  readonly onConfirm: (arg: HandoffModalConfirm) => void;
  readonly open: boolean;
  /** The source's latest plan file, prefilled for Implement plan. */
  readonly planFilePath?: string;
  /** The source already has a saved Handoff retry: starting this one discards it, after the user confirms. */
  readonly replacesPendingRetry?: boolean;
  readonly source: HandoffSourceLocation;
  readonly usableLaunchTargets: readonly AgentLaunchTarget[];
  readonly selectableLaunchTargets: readonly AgentLaunchTarget[];
  readonly sourceLaunchTarget: AgentLaunchTarget;
  readonly unavailableReasons?: Readonly<Partial<Record<AgentLaunchTarget, string>>>;
}> = ({
  getConfigOptionIndex,
  hubUnavailableReason,
  onCancel,
  onClientError,
  onConfirm,
  open,
  planFilePath,
  replacesPendingRetry = false,
  source,
  usableLaunchTargets,
  selectableLaunchTargets,
  sourceLaunchTarget,
  unavailableReasons,
}) => {
  const registry = useContext(RegistryContext);
  const [targetLaunchTarget, setTargetLaunchTarget] = useState<AgentLaunchTarget | undefined>(() =>
    initialLaunchTarget(usableLaunchTargets, sourceLaunchTarget),
  );
  const [configValues, setConfigValues] = useState<ConfigOptionValues>(() => {
    const launchTarget = initialLaunchTarget(usableLaunchTargets, sourceLaunchTarget);
    return hardResetForAgent(
      launchTarget === undefined ? undefined : getConfigOptionIndex(launchTarget),
      registry.get(modelPickerPrefsAtom(launchTarget)),
    ).values;
  });

  const settings = unwrapUserSettings(useAtomValue(userSettingsDocumentAtom));
  const modeUnavailable = (candidate: HandoffMode) =>
    hubUnavailableReason !== undefined && HANDOFF_MODE_DEFINITIONS[candidate].sourceGuidance !== undefined;
  const [mode, setMode] = useState<HandoffMode>(
    () => VISIBLE_HANDOFF_MODES.find(candidate => !modeUnavailable(candidate)) ?? 'continue',
  );
  // One-off edits per mode: they apply to this Handoff only, never to the User settings default.
  const [seedEdits, setSeedEdits] = useState<Partial<Record<HandoffMode, string>>>({});
  const seedText = seedEdits[mode] ?? effectiveSeedText(settings, mode);
  const [planFile, setPlanFile] = useState(planFilePath ?? '');

  const onModeChange = (next: HandoffMode) => {
    setMode(next);
    const wanted = HANDOFF_MODE_DEFINITIONS[next].defaultTarget === 'source' ? sourceLaunchTarget : undefined;
    if (wanted !== undefined && wanted !== targetLaunchTarget && usableLaunchTargets.includes(wanted)) {
      setTargetLaunchTarget(wanted);
      setConfigValues(
        hardResetForAgent(getConfigOptionIndex(wanted), registry.get(modelPickerPrefsAtom(wanted))).values,
      );
    }
  };

  const index = targetLaunchTarget === undefined ? undefined : getConfigOptionIndex(targetLaunchTarget);
  const selectedModelId =
    typeof configValues.model === 'string'
      ? configValues.model
      : index && startingModelId(index, registry.get(modelPickerPrefsAtom(targetLaunchTarget)));
  const configOptions = optionsWithValues(rowForModel(index, selectedModelId), configValues);

  const projects = useAtomValue(pickerProjectsAtom);
  const ensureProjectForPath = useAtomSet(ensureProjectForPathAtomFn, { mode: 'promise' });
  const renderDirectoryPicker = useDirectoryPicker();
  const targetCapabilities = useAtomValue(backendHarnessSnapshotAtom(targetLaunchTarget ?? sourceLaunchTarget));
  const sourceProject = projectOfRecord(projects, source);
  const [project, setProject] = useState(SOURCE_PROJECT);
  // The folder a destination was added as: its Project is at the repo root, but the target session keeps this folder.
  const [pickedCwd, setPickedCwd] = useState<{ readonly cwd: string; readonly project: string } | undefined>();
  const [background, setBackground] = useState(false);
  // Target-only directory edits: kept while switching Project or agent, sent only where they apply.
  const [directories, setDirectories] = useState<readonly string[] | undefined>(undefined);
  const [editingDirectories, setEditingDirectories] = useState(false);
  const [pickingProject, setPickingProject] = useState(false);
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const keepsSourceProject = project === SOURCE_PROJECT || project === sourceProject?.id;
  const directoriesApply = keepsSourceProject && targetCapabilities.agentCapabilities.sessionAdditionalDirectories;
  const shownDirectories = directories ?? source.additionalDirectories;

  const canConfirm =
    targetLaunchTarget !== undefined &&
    usableLaunchTargets.includes(targetLaunchTarget) &&
    !modeUnavailable(mode) &&
    // Implement plan's seed is an optional closing line after `Implement <plan file>`; every other mode needs one.
    (mode === 'implement_plan' ? planFile.trim() !== '' : seedText.trim() !== '');

  const onConfigOptionChange = (diff: ConfigValueDiff) => {
    setConfigValues(current => {
      if (diff.type === 'boolean') {
        return { ...current, [diff.configId]: diff.value };
      }
      if (diff.configId !== 'model') {
        return { ...current, [diff.configId]: diff.value };
      }
      const nextRow = rowForModel(index, diff.value);
      return preserveConfigValuesOnModelChange({ ...current, model: diff.value }, nextRow);
    });
  };

  const confirm = () => {
    if (targetLaunchTarget === undefined) {
      return;
    }
    // The seed may predate the Config option index: fill Recommended values at submit, as Virtual does.
    onConfirm({
      background,
      configValues: effectiveVirtualValues(
        getConfigOptionIndex(targetLaunchTarget),
        registry.get(modelPickerPrefsAtom(targetLaunchTarget)),
        configValues,
      ),
      location: keepsSourceProject
        ? {
            _tag: 'SourceProject',
            ...(directoriesApply && directories !== undefined ? { additionalDirectories: directories } : {}),
          }
        : { _tag: 'Project', ...(pickedCwd?.project === project ? { cwd: pickedCwd.cwd } : {}), project },
      ...(mode === 'implement_plan' ? { mode, planFile: planFile.trim() } : { mode }),
      seedText,
      targetLaunchTarget,
    });
  };

  return (
    <Dialog fullWidth maxWidth="sm" onClose={onCancel} open={open}>
      <DialogTitle>Handoff</DialogTitle>
      <DialogContent>
        <ToggleButtonGroup
          aria-label="Handoff mode"
          exclusive
          onChange={(_event, next: string | null) => {
            if (next !== null && isHandoffMode(next)) {
              onModeChange(next);
            }
          }}
          size="small"
          value={mode}
        >
          {VISIBLE_HANDOFF_MODES.map(candidate => (
            <ToggleButton
              disabled={modeUnavailable(candidate)}
              key={candidate}
              sx={{ textTransform: 'none' }}
              value={candidate}
            >
              {HANDOFF_MODE_DEFINITIONS[candidate].label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {hubUnavailableReason === undefined ? null : (
          <DialogContentText sx={{ fontSize: 12, mt: 0.5 }}>
            Modes that ask this session for a handoff document are unavailable: {hubUnavailableReason}
          </DialogContentText>
        )}
        {mode === 'implement_plan' ? (
          <Box sx={{ mt: 1.5 }}>
            <FieldLabel fullWidth htmlFor="handoff-plan-file" label="Plan file">
              <TextField
                fullWidth
                id="handoff-plan-file"
                onChange={event => {
                  setPlanFile(event.target.value);
                }}
                size="small"
                value={planFile}
              />
            </FieldLabel>
          </Box>
        ) : null}
        <Box sx={{ mt: 1.5 }}>
          <FieldLabel fullWidth htmlFor="handoff-seed-text" label="Seed text">
            <TextField
              fullWidth
              id="handoff-seed-text"
              minRows={2}
              multiline
              onChange={event => {
                setSeedEdits(current => ({ ...current, [mode]: event.target.value }));
              }}
              size="small"
              value={seedText}
            />
          </FieldLabel>
        </Box>
        <Box sx={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 2 }}>
          <ConfigChipRow
            agent={{
              disabled: false,
              interactive: true,
              onChange: next => {
                setTargetLaunchTarget(next);
                setConfigValues(
                  hardResetForAgent(getConfigOptionIndex(next), registry.get(modelPickerPrefsAtom(next))).values,
                );
              },
              selectableLaunchTargets,
              unavailableReasons,
              usableLaunchTargets,
              value: targetLaunchTarget,
            }}
            configDisabled={false}
            configOptions={configOptions}
            onConfigChange={onConfigOptionChange}
            unavailableModelIds={index?.unavailableModelIds}
          />
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
          <FieldLabel label="Project">
            <Select
              onChange={event => {
                if (event.target.value === ADD_PROJECT) {
                  setPickingProject(true);
                  return;
                }
                setProject(event.target.value);
              }}
              size="small"
              slotProps={{ input: { 'aria-label': 'Project' } }}
              sx={{ minWidth: 200 }}
              value={project}
            >
              <MenuItem value={SOURCE_PROJECT}>
                {sourceProject === undefined ? source.cwd : projectLabelWithCaption(sourceProject, projects)} (current)
              </MenuItem>
              {projects
                .filter(candidate => candidate.id !== sourceProject?.id)
                .map(candidate => (
                  <MenuItem
                    key={candidate.id}
                    disabled={candidate.archivedAt !== null}
                    sx={{ opacity: candidate.archivedAt === null ? 1 : 0.6 }}
                    value={candidate.id}
                  >
                    {projectLabelWithCaption(candidate, projects)}
                  </MenuItem>
                ))}
              {renderDirectoryPicker === undefined ? null : <MenuItem value={ADD_PROJECT}>Add Project…</MenuItem>}
            </Select>
          </FieldLabel>
          {directoriesApply ? (
            <Box>
              <Button
                onClick={() => {
                  setEditingDirectories(true);
                }}
                size="small"
                sx={{ textTransform: 'none' }}
              >
                {directoriesButtonLabel(shownDirectories.length)}
              </Button>
              <DialogContentText component="span" sx={{ fontSize: 12, ml: 0.5 }}>
                For the new session only
              </DialogContentText>
            </Box>
          ) : null}
          <FormControlLabel
            control={
              <Checkbox
                checked={background}
                onChange={event => {
                  setBackground(event.target.checked);
                }}
              />
            }
            label="Run in background"
          />
        </Box>
        {editingDirectories ? (
          <AdditionalDirectoriesDialog
            description="Directories the agent may use besides the first folder, for the new session only. The Project is not changed."
            initial={shownDirectories}
            onClose={() => {
              setEditingDirectories(false);
            }}
            onSave={next => {
              setDirectories([...next]);
            }}
            title="Additional directories"
          />
        ) : null}
        {pickingProject && renderDirectoryPicker !== undefined
          ? renderDirectoryPicker({
              onClose: () => {
                setPickingProject(false);
              },
              onSelect: directory => {
                setPickingProject(false);
                // A new Project is a normal, immediate Project action: it stays even if this modal is cancelled.
                ensureProjectForPath(directory)
                  .then(created => {
                    if (created.archivedAt !== null) {
                      onClientError?.(new Error('Unarchive this Project before starting a Handoff.'));
                      return;
                    }
                    setPickedCwd({ cwd: directory, project: created.id });
                    setProject(created.id);
                  })
                  .catch(onClientError ?? (() => undefined));
              },
            })
          : null}
        {confirmingReplace ? (
          <Dialog
            onClose={() => {
              setConfirmingReplace(false);
            }}
            open
          >
            <DialogTitle>Discard the saved Handoff?</DialogTitle>
            <DialogContent>
              <DialogContentText>
                This session has a failed Handoff waiting to be retried. Starting a new Handoff discards its saved
                document.
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button
                onClick={() => {
                  setConfirmingReplace(false);
                }}
              >
                Keep it
              </Button>
              <Button
                color="error"
                onClick={() => {
                  setConfirmingReplace(false);
                  confirm();
                }}
              >
                Discard and start
              </Button>
            </DialogActions>
          </Dialog>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          disabled={!canConfirm}
          onClick={() => {
            if (replacesPendingRetry) {
              setConfirmingReplace(true);
              return;
            }
            confirm();
          }}
          variant="contained"
        >
          Confirm
        </Button>
      </DialogActions>
    </Dialog>
  );
};
