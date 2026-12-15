import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
import { useContext, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';
import { Checkbox } from '#ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#ui/dialog';
import { Input } from '#ui/input';
import { Label } from '#ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#ui/select';
import { Textarea } from '#ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '#ui/toggle-group';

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
import { ConfigChipRow } from '../configChips/ConfigChipRow.tsx';

/** Select values that are not a Project path. */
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

  const projectItems = [
    {
      label: `${sourceProject === undefined ? source.cwd : projectLabelWithCaption(sourceProject, projects)} (current)`,
      value: SOURCE_PROJECT,
    },
    ...projects
      .filter(candidate => candidate.id !== sourceProject?.id)
      .map(candidate => ({ label: projectLabelWithCaption(candidate, projects), value: candidate.id })),
    ...(renderDirectoryPicker === undefined ? [] : [{ label: 'Add Project…', value: ADD_PROJECT }]),
  ];

  return (
    <>
      {/* Hidden (not closed) while a nested editor or host picker is up: those are separate modals, and Base UI's
          focus trap would fight them. State lives here, so the form is intact when it returns. */}
      <Dialog
        onOpenChange={next => {
          if (!next) onCancel();
        }}
        open={open && !editingDirectories && !pickingProject}
      >
        <DialogContent className="sm:max-w-xl" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Handoff</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <ToggleGroup
              aria-label="Handoff mode"
              onValueChange={values => {
                const [next] = values;
                if (next !== undefined && isHandoffMode(next)) {
                  onModeChange(next);
                }
              }}
              size="sm"
              value={[mode]}
              variant="outline"
            >
              {VISIBLE_HANDOFF_MODES.map(candidate => (
                <ToggleGroupItem disabled={modeUnavailable(candidate)} key={candidate} value={candidate}>
                  {HANDOFF_MODE_DEFINITIONS[candidate].label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {hubUnavailableReason === undefined ? null : (
              <DialogDescription className="text-xs">
                Modes that ask this session for a handoff document are unavailable: {hubUnavailableReason}
              </DialogDescription>
            )}
            {mode === 'implement_plan' ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="handoff-plan-file">Plan file</Label>
                <Input
                  id="handoff-plan-file"
                  onChange={event => {
                    setPlanFile(event.target.value);
                  }}
                  value={planFile}
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor="handoff-seed-text">Seed text</Label>
              <Textarea
                id="handoff-seed-text"
                onChange={event => {
                  setSeedEdits(current => ({ ...current, [mode]: event.target.value }));
                }}
                rows={3}
                value={seedText}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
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
            </div>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">Project</span>
                <Select
                  items={projectItems}
                  onValueChange={value => {
                    if (value === null) return;
                    if (value === ADD_PROJECT) {
                      setPickingProject(true);
                      return;
                    }
                    setProject(value);
                  }}
                  value={project}
                >
                  <SelectTrigger aria-label="Project" className="min-w-50">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {projectItems.map(item => (
                      <SelectItem
                        disabled={
                          item.value !== SOURCE_PROJECT &&
                          item.value !== ADD_PROJECT &&
                          projects.find(candidate => candidate.id === item.value)?.archivedAt !== null
                        }
                        key={item.value}
                        value={item.value}
                      >
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {directoriesApply ? (
                <div className="flex items-center gap-1">
                  <Button
                    onClick={() => {
                      setEditingDirectories(true);
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {directoriesButtonLabel(shownDirectories.length)}
                  </Button>
                  <span className="text-muted-foreground text-xs">For the new session only</span>
                </div>
              ) : null}
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={background}
                  id="handoff-background"
                  onCheckedChange={checked => {
                    setBackground(checked);
                  }}
                />
                <Label htmlFor="handoff-background">Run in background</Label>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={onCancel} variant="outline">
              Cancel
            </Button>
            <Button
              disabled={!canConfirm}
              onClick={() => {
                if (replacesPendingRetry) {
                  setConfirmingReplace(true);
                  return;
                }
                confirm();
              }}
            >
              Confirm
            </Button>
          </DialogFooter>
          <Dialog
            onOpenChange={next => {
              if (!next) setConfirmingReplace(false);
            }}
            open={confirmingReplace}
          >
            <DialogContent showCloseButton={false}>
              <DialogHeader>
                <DialogTitle>Discard the saved Handoff?</DialogTitle>
                <DialogDescription>
                  This session has a failed Handoff waiting to be retried. Starting a new Handoff discards its saved
                  document.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  onClick={() => {
                    setConfirmingReplace(false);
                  }}
                  variant="outline"
                >
                  Keep it
                </Button>
                <Button
                  onClick={() => {
                    setConfirmingReplace(false);
                    confirm();
                  }}
                  variant="destructive"
                >
                  Discard and start
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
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
    </>
  );
};
