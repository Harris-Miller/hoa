import { projectLabel, projectParentPath, projectPath } from './projectResolution.ts';
import type { Project } from './projectResolution.ts';

/**
 * What distinguishes a Project from the others that share its name (case-insensitive), or `undefined` when its name is
 * unique. Same-name Projects show their cwd or Workspace file's directory; when another same-name Project also sits at that
 * path, the Additional directories tell them apart (the tooltip always carries the full path).
 */
export const projectCaption = (project: Project, projects: readonly Project[]): string | undefined => {
  const name = projectLabel(project).toLowerCase();
  const sameName = projects.filter(other => other.id !== project.id && projectLabel(other).toLowerCase() === name);
  if (sameName.length === 0) return undefined;
  const parent = projectParentPath(projectPath(project));
  const parentClashes = sameName.some(
    other => projectPath(other) !== projectPath(project) && projectParentPath(projectPath(other)) === parent,
  );
  const where = parent.length > 0 && !parentClashes ? parent : projectPath(project);
  const alsoHere = sameName.some(other => projectPath(other) === projectPath(project));
  if (!alsoHere) return where;
  const directories = project.additionalDirectories;
  return directories.length === 0 ? `${where} · no additional directories` : `${where} · + ${directories.join(', ')}`;
};

/** A Project's name for a flat list (menu item, select option, row caption): the name, plus its caption when it needs one. */
export const projectLabelWithCaption = (project: Project, projects: readonly Project[]): string => {
  const caption = projectCaption(project, projects);
  return caption === undefined ? projectLabel(project) : `${projectLabel(project)} — ${caption}`;
};
