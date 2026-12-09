import { Atom } from 'effect/reactivity';

import { inferProject, resolveProject } from '../host/projectResolution.ts';
import { resolveSessionDirectories, sameDirectories } from '../host/sessionDirectories.ts';
import { sessionDirectoriesBusyReason } from '../host/sessionDirectoriesLive.ts';
import {
  backendHarnessSnapshotAtom,
  selectedAtom,
  selectedSessionAtom,
  selectedSessionLaunchTargetAtom,
} from './backendState.atoms.ts';
import { projectsAtom } from './projectsState.atoms.ts';
import { sessionListScopeAtom } from './sessionListScope.atoms.ts';
import { virtualSessionAtom } from './virtualSession.atoms.ts';
import { workspaceFilesAtom } from './workspaceFiles.atoms.ts';
import { workspaceDirectoriesAtom } from './workspaceFolderPaths.atoms.ts';

/**
 * True when the Selected session (or the Virtual draft) has Additional directories its Agent will not receive because
 * the Agent did not advertise `sessionCapabilities.additionalDirectories`: the composer cwd strip hints that only the
 * first folder is used.
 */
export const extraFoldersIgnoredAtom = Atom.make((get): boolean => {
  const selected = get(selectedAtom);
  if (selected === undefined) return false;
  const virtual = selected._tag === 'Virtual' ? get(virtualSessionAtom) : null;
  const launchTarget = virtual === null ? get(selectedSessionLaunchTargetAtom) : virtual.launchTarget;
  const directories =
    virtual === null ? get(selectedSessionAtom)?.additionalDirectories : virtual.additionalDirectories;
  if (launchTarget === undefined || sameDirectories(directories, undefined)) return false;
  return !get(backendHarnessSnapshotAtom(launchTarget)).agentCapabilities.sessionAdditionalDirectories;
}).pipe(Atom.keepAlive);

/**
 * What "Reset" in the Virtual session's directories editor goes back to: on desktop the draft's Project resolved afresh
 * (its Workspace file's folders, or its default Additional directories); in VS Code the Workspace folders and the
 * Workspace cwd Project's defaults.
 */
export const virtualDirectoryDefaultsAtom = Atom.make((get): readonly string[] => {
  const virtual = get(virtualSessionAtom);
  if (virtual?.cwd === undefined) return [];
  if (get(sessionListScopeAtom)._tag !== 'Projects') return get(workspaceDirectoriesAtom).additionalDirectories ?? [];
  const projects = get(projectsAtom);
  const project =
    projects.find(candidate => candidate.id === virtual.projectId) ??
    inferProject(projects, { ...virtual, cwd: virtual.cwd });
  const resolved = project === undefined ? undefined : resolveProject(project, get(workspaceFilesAtom));
  return resolved?._tag === 'Ready' ? resolved.additionalDirectories : [];
}).pipe(Atom.keepAlive);

/**
 * The selected session's directories button, as primitives only: a Subagent's streamed chunks change the snapshot, never
 * these, so the Composer strip does not re-render per chunk. `undefined` count: nothing to show (no History row).
 */
export const selectedSessionDirectoryCountAtom = Atom.make(get => {
  const session = get(selectedSessionAtom);
  const launchTarget = get(selectedSessionLaunchTargetAtom);
  if (session === undefined || launchTarget === undefined) return undefined;
  const entry = get(backendHarnessSnapshotAtom(launchTarget)).sessionHistory.find(
    row => row.sessionId === session.sessionId,
  );
  return entry === undefined
    ? undefined
    : (resolveSessionDirectories(session, entry).additionalDirectories?.length ?? 0);
}).pipe(Atom.keepAlive);

/** Why the selected session's directories cannot be edited right now (a primitive; see {@link selectedSessionDirectoryCountAtom}). */
export const selectedSessionDirectoriesBusyReasonAtom = Atom.make(get => {
  const session = get(selectedSessionAtom);
  const launchTarget = get(selectedSessionLaunchTargetAtom);
  return session === undefined || launchTarget === undefined
    ? undefined
    : sessionDirectoriesBusyReason(get(backendHarnessSnapshotAtom(launchTarget)), session);
}).pipe(Atom.keepAlive);
