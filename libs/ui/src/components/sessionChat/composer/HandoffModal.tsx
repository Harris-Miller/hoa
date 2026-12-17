import { RegistryContext, useAtomSet, useAtomValue } from '@effect/atom-react';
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
import { effectiveSeedText, HANDOFF_MODE_DEFINITIONS, VISIBLE_HANDOFF_MODES } from '../../../host/handoffMode.ts';
import type { HandoffMode, HandoffModeChoice } from '../../../host/handoffMode.ts';
import { projectLabelWithCaption } from '../../../host/projectParentCaption.ts';
import { projectOfRecord } from '../../../host/projectResolution.ts';
import type { ConfigValueDiff } from '../../../host/sessionConfiguration.ts';
import { directoriesButtonLabel } from '../../../host/sessionDirectories.ts';
import { AdditionalDirectoriesDialog } from '../../AdditionalDirectoriesDialog.tsx';
import { useDirectoryPicker } from '../../DirectoryPickerContext.tsx';
import { useNestedModal } from '../../useNestedModal.ts';
import { ConfigChipRow } from '../configChips/ConfigChipRow.tsx';
import { HandoffModalView } from './HandoffModalView.tsx';
import type { HandoffProjectItem } from './HandoffModalView.tsx';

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
  const nested = useNestedModal<'directories' | 'project'>();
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

  const projectItems: readonly HandoffProjectItem[] = [
    {
      label: `${sourceProject === undefined ? source.cwd : projectLabelWithCaption(sourceProject, projects)} (current)`,
      value: SOURCE_PROJECT,
    },
    ...projects
      .filter(candidate => candidate.id !== sourceProject?.id)
      .map(candidate => ({
        archived: candidate.archivedAt !== null,
        label: projectLabelWithCaption(candidate, projects),
        value: candidate.id,
      })),
    ...(renderDirectoryPicker === undefined ? [] : [{ label: 'Add Project…', value: ADD_PROJECT }]),
  ];

  return (
    <>
      {/* Hidden (not closed) while a nested editor or host picker is up: state lives here, so the form is intact when
          it returns, with focus on the control that opened the nested modal. */}
      <HandoffModalView
        background={background}
        canConfirm={canConfirm}
        configRow={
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
        }
        confirmingReplace={confirmingReplace}
        directoriesButtonRef={nested.opener('directories')}
        {...(directoriesApply ? { directoriesLabel: directoriesButtonLabel(shownDirectories.length) } : {})}
        {...(hubUnavailableReason === undefined ? {} : { hubUnavailableReason })}
        initialFocus={nested.initialFocus}
        isModeUnavailable={modeUnavailable}
        mode={mode}
        onBackgroundChange={setBackground}
        onCancel={onCancel}
        onConfirm={() => {
          if (replacesPendingRetry) {
            setConfirmingReplace(true);
            return;
          }
          confirm();
        }}
        onDiscardAndStart={() => {
          setConfirmingReplace(false);
          confirm();
        }}
        onEditDirectories={() => {
          nested.show('directories');
        }}
        onKeepRetry={() => {
          setConfirmingReplace(false);
        }}
        onModeChange={onModeChange}
        onPlanFileChange={setPlanFile}
        onProjectChange={value => {
          if (value === ADD_PROJECT) {
            nested.show('project');
            return;
          }
          setProject(value);
        }}
        onSeedTextChange={text => {
          setSeedEdits(current => ({ ...current, [mode]: text }));
        }}
        open={open && !nested.hidden}
        planFile={planFile}
        project={project}
        projectItems={projectItems}
        projectTriggerRef={nested.opener('project')}
        seedText={seedText}
      />
      {nested.active === 'directories' ? (
        <AdditionalDirectoriesDialog
          description="Directories the agent may use besides the first folder, for the new session only. The Project is not changed."
          initial={shownDirectories}
          onClose={() => {
            nested.hide();
          }}
          onSave={next => {
            setDirectories([...next]);
          }}
          title="Additional directories"
        />
      ) : null}
      {nested.active === 'project' && renderDirectoryPicker !== undefined
        ? renderDirectoryPicker({
            onClose: () => {
              nested.hide();
            },
            onSelect: directory => {
              nested.hide();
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
