import { useAtomSet, useAtomValue } from '@effect/atom-react';
import {
  AgentLaunchTargetIcon,
  agentLaunchTargetLabel,
  composerAtom,
  enabledLaunchTargetsAtom,
  launchTargetAvailabilityAtom,
  pickerProjectsAtom,
  projectDisplayAtom,
  projectsLoadedAtom,
  selectVirtualProjectAtomFn,
  setVirtualLaunchTargetAtomFn,
  virtualSessionAtom,
} from '@lib/ui';
import type { AgentLaunchTarget, Project } from '@lib/ui';
import { FolderOpen } from 'lucide-react';
import type { FC } from 'react';

const selectableClass = (selected: boolean) =>
  `border transition-colors hover:not-disabled:border-primary disabled:opacity-60 ${
    selected ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card text-card-foreground'
  }`;

const ProjectPill: FC<{
  readonly disabled: boolean;
  readonly onPick: (projectId: string) => void;
  readonly project: Project;
  readonly selected: boolean;
}> = ({ disabled, onPick, project, selected }) => {
  const { caption, error } = useAtomValue(projectDisplayAtom(project.id));
  const label = project.name;
  return (
    <button
      aria-pressed={selected}
      className={`${selectableClass(selected)} inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 disabled:cursor-default`}
      disabled={disabled || error !== undefined || project.archivedAt !== null}
      onClick={() => {
        onPick(project.id);
      }}
      title={project.archivedAt !== null ? 'Unarchive this Project to start a session' : error}
      type="button"
    >
      <FolderOpen aria-hidden className="size-3.5" />
      <span className="text-sm">{label}</span>
      {caption === undefined ? null : <span className="text-xs text-muted-foreground">{caption}</span>}
    </button>
  );
};

export type NewSessionLauncherViewProps = {
  /** The picked Project's id (the Virtual draft's). */
  readonly projectId: string | undefined;
  readonly disabled: boolean;
  readonly launchTarget: AgentLaunchTarget | undefined;
  readonly onPickProject: (project: string) => void;
  readonly onPickTarget: (launchTarget: AgentLaunchTarget) => void;
  readonly projects: readonly Project[];
  /** False until projects have loaded; the empty hint is withheld so it cannot flash at startup. */
  readonly projectsLoaded: boolean;
  readonly targets: readonly AgentLaunchTarget[];
  /** Targets the composer can launch (usable); others are disabled. Defaults to all `targets`. */
  readonly usableTargets?: readonly AgentLaunchTarget[];
  readonly unavailableReasons?: Readonly<Partial<Record<AgentLaunchTarget, string>>>;
};

/** Presentational part, kept prop-driven so it renders without atoms. */
export const NewSessionLauncherView: FC<NewSessionLauncherViewProps> = ({
  disabled,
  launchTarget,
  onPickProject,
  onPickTarget,
  projectId,
  projects,
  projectsLoaded,
  usableTargets,
  targets,
  unavailableReasons,
}) => (
  <div className="flex flex-col items-center gap-6 px-4 pt-[12vh] text-center">
    <div>
      <h1 className="m-0 text-3xl font-medium">What are we building?</h1>
      <p className="mt-1 mb-0 text-muted-foreground">Pick an agent and a project, then describe the work below.</p>
    </div>
    <div aria-label="Agent" className="flex flex-wrap justify-center gap-3" role="group">
      {targets.map(target => (
        <button
          aria-pressed={launchTarget === target}
          className={`${selectableClass(launchTarget === target)} flex min-w-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg px-4 py-3.5 disabled:cursor-default`}
          disabled={disabled || (usableTargets !== undefined && !usableTargets.includes(target))}
          key={target}
          onClick={() => {
            onPickTarget(target);
          }}
          type="button"
        >
          <AgentLaunchTargetIcon launchTarget={target} size={32} />
          <span className="text-sm">{agentLaunchTargetLabel(target)}</span>
          {usableTargets !== undefined &&
          !usableTargets.includes(target) &&
          unavailableReasons?.[target] !== undefined ? (
            <span className="max-w-28 text-xs text-muted-foreground">{unavailableReasons[target]}</span>
          ) : null}
        </button>
      ))}
    </div>
    {projects.length === 0 ? (
      projectsLoaded ? (
        <p className="m-0 text-sm text-muted-foreground">No projects yet. Use “Choose Project” above the prompt.</p>
      ) : null
    ) : (
      <div
        aria-label="Project"
        className="flex max-h-40 max-w-140 flex-wrap justify-center gap-2 overflow-auto"
        role="group"
      >
        {projects.map(project => (
          <ProjectPill
            disabled={disabled}
            key={project.id}
            onPick={onPickProject}
            project={project}
            selected={projectId === project.id}
          />
        ))}
      </div>
    )}
  </div>
);

export const NewSessionLauncher: FC<{ readonly onClientError: (error: unknown) => void }> = ({ onClientError }) => {
  const virtual = useAtomValue(virtualSessionAtom);
  const targets = useAtomValue(enabledLaunchTargetsAtom);
  const projects = useAtomValue(pickerProjectsAtom);
  const projectsLoaded = useAtomValue(projectsLoadedAtom);
  const { locked } = useAtomValue(composerAtom);
  const { reasons, usable } = useAtomValue(launchTargetAvailabilityAtom);
  const setLaunchTarget = useAtomSet(setVirtualLaunchTargetAtomFn, { mode: 'promise' });
  const selectProject = useAtomSet(selectVirtualProjectAtomFn, { mode: 'promise' });

  return (
    <NewSessionLauncherView
      disabled={locked || virtual == null}
      launchTarget={virtual?.launchTarget}
      onPickProject={project => {
        if (project === virtual?.projectId) return;
        selectProject(project).catch(onClientError);
      }}
      onPickTarget={target => {
        if (target === virtual?.launchTarget) return;
        setLaunchTarget(target).catch(onClientError);
      }}
      projectId={virtual?.projectId}
      projects={projects}
      projectsLoaded={projectsLoaded}
      usableTargets={usable}
      targets={targets}
      unavailableReasons={reasons}
    />
  );
};
