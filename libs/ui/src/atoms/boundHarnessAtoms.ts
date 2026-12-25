/**
 * Module-level Atoms bound to {@link bindHostRuntime}'s Host runtime slot.
 * Load only after the app calls bind (desktop: import `./bindHostRuntime.ts` first).
 */
import { atomRuntime, hostRun, hostRunFork, hostRunPromise, hostRunPromiseExit, hostRuntime } from '../hostRuntime.ts';
import { createChatAtoms } from './chat.atoms.ts';
import { createComposerAtoms } from './composer.atoms.ts';
import { createHandoffAtoms } from './handoff.atoms.ts';
import { createHarnessAtoms } from './harness.atoms.ts';
import { createHubAtoms } from './hub.atoms.ts';
import { createIdleSweepAtoms } from './idleSweep.atoms.ts';
import { createImportSessionsAtoms } from './importSessions.atoms.ts';
import { createKeepAwakeAtoms } from './keepAwake.atoms.ts';
import { createNotifierAtoms } from './notifier.atoms.ts';
import { createOpenFileAtoms } from './openFile.atoms.ts';
import { createPinnedSessionsAtoms } from './pinnedSessions.atoms.ts';
import { createProjectsAtoms } from './projects.atoms.ts';
import { createProvidersAtoms } from './providers.atoms.ts';
import { createSessionDirectoriesAtoms } from './sessionDirectories.atoms.ts';
import { createSessionFsListingAtoms } from './sessionFsListing.atoms.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { createSessionMoveAtoms } from './sessionMoves.atoms.ts';
import { createThemeAtoms } from './theme.atoms.ts';
import { createUserSettingsAtoms } from './userSettings/userSettings.atoms.ts';
import { createVirtualSessionAtoms } from './virtualSession.atoms.ts';
import { createVscodeExtensionAtoms } from './vscodeExtension.atoms.ts';
import { createWorkstreamActionAtoms } from './workstreamActions.atoms.ts';

const hostBag = {
  atomRuntime,
  hostRun,
  hostRunFork,
  hostRunPromise,
  hostRunPromiseExit,
  hostRuntime,
};

export const { notifierSupportedAtom } = createNotifierAtoms(atomRuntime);

export const { openFileSupportedAtom } = createOpenFileAtoms(atomRuntime);

export const {
  alwaysHiddenGlobsAtom,
  appOrchestratedAgentsAtom,
  workstreamsSettingAtom,
  nestHandoffTargetsSettingAtom,
  chatWidthAtom,
  setChatMarkdownRendererAtomFn,
  confirmSessionDeleteAtom,
  darkThemeAtom,
  developerModeAtom,
  keepAwakeEnabledAtom,
  lightThemeAtom,
  matchVscodeThemeAtom,
  midTurnSendAtom,
  notificationSoundEnabledAtom,
  notificationsEnabledAtom,
  notifyOnlyWhenUnfocusedAtom,
  paintedSlotAtom,
  persistUserSettingsAtomFn,
  editHandoffModeAtomFn,
  resetHandoffModeAtomFn,
  setNestHandoffTargetsAtomFn,
  setCommandVisibilityPrefsAtomFn,
  setModelPickerPrefsAtom,
  showArchivedSettingAtom,
  themeAtom,
  userSettingsAtom,
} = createUserSettingsAtoms(atomRuntime, 'hub');

export { commandVisibilityPrefsAtom, modelPickerPrefsAtom } from './userSettings/userSettingsDocument.atoms.ts';

export const { effectiveThemeAtom } = createThemeAtoms({ matchVscodeThemeAtom, themeAtom });

export const { installVscodeExtensionAtomFn, skippedExtensionVersionAtom, vscodeExtensionAvailabilityAtom } =
  createVscodeExtensionAtoms(atomRuntime, { userSettingsAtom });

export const { keepAwakeAtom, keepAwakeSupportedAtom } = createKeepAwakeAtoms(atomRuntime, { keepAwakeEnabledAtom });

export const {
  cancelPromptAtomFn,
  cancelSubagentAtomFn,
  respondElicitationAtomFn,
  respondPermissionAtomFn,
  setConfigOptionAtomFn,
  toggleAgentThoughtAtomFn,
} = createChatAtoms(hostBag);

export const {
  attachComposerImagesAtomFn,
  discardUnknownSendAtomFn,
  editComposerAtomFn,
  hydrateSharedComposerAtom,
  restoreUnknownSendAtomFn,
  resendPromptAtomFn,
  submitComposerAtomFn,
  unqueueComposerAtomFn,
} = createComposerAtoms(hostBag);

export const { refreshSessionFsListingAtomFn } = createSessionFsListingAtoms(hostBag, alwaysHiddenGlobsAtom);

const harnessAtoms = createHarnessAtoms(hostBag, { setModelPickerPrefsAtom });

export const { backendHarnessAtom, restartBackendAtomFn, startBackendAtomFn, stopBackendAtomFn } = harnessAtoms;

export const {
  checkLatestAtomFn,
  downloadAtomFn,
  installAtomFn,
  launchTargetAvailabilityAtom,
  providerViewAtom,
  providerViewsAtom,
  recheckAtomFn,
  refreshProviderAtomFn,
  removeAtomFn,
  rescanModelsAtomFn,
  setProviderEnabledAtomFn,
  showProvidersOnStartupAtom,
} = createProvidersAtoms(hostBag, harnessAtoms, { userSettingsAtom });

export const {
  activateSessionAtomFn,
  archiveSessionAtomFn,
  archiveSessionsAtomFn,
  clearSelectedAtomFn,
  deactivateSessionAtomFn,
  deleteSessionAtomFn,
  forkSessionAtomFn,
  forkSessionAtMessageAtomFn,
  editFromHereAtomFn,
  openHandoffLineageLinkAtomFn,
  renameSessionAtomFn,
  archiveProjectAtomFn,
  unarchiveSessionAtomFn,
  unarchiveSessionsAtomFn,
} = createSessionLifecycleAtoms(hostBag);

export const { hubAtom } = createHubAtoms(atomRuntime, true);

export const {
  closeImportAtomFn,
  importLoadMoreAtomFn,
  importRefreshConnectionsAtomFn,
  importRetryTargetAtomFn,
  importSessionAtomFn,
  openImportAtomFn,
} = createImportSessionsAtoms(hostBag);

export const { idleSweepAtom } = createIdleSweepAtoms(atomRuntime);

export const { handoffSessionAtomFn, retryHandoffAtomFn } = createHandoffAtoms(hostBag);

export const { applySessionDirectoriesAtomFn } = createSessionDirectoriesAtoms(hostBag);

export const {
  discardUnknownFirstSendAtomFn,
  ensureVirtualSessionAtomFn,
  patchVirtualSessionAtomFn,
  resetVirtualDirectoriesAtomFn,
  restoreUnknownFirstSendAtomFn,
  maintainHubBindAtom,
  selectVirtualProjectAtomFn,
  setVirtualLaunchTargetAtomFn,
} = createVirtualSessionAtoms(hostBag);

export const { pinSessionAtomFn, unpinSessionAtomFn } = createPinnedSessionsAtoms(hostBag);

export const {
  createProjectAtomFn,
  ensureProjectForPathAtomFn,
  pinProjectAtomFn,
  reloadProjectAtomFn,
  renameProjectAtomFn,
  repickProjectAtomFn,
  setProjectDirectoriesAtomFn,
  unarchiveProjectAtomFn,
  unpinProjectAtomFn,
} = createProjectsAtoms(hostBag);

export const { moveSessionsAtomFn, previewMoveAtomFn, previewRelocationAtomFn, relocateProjectAtomFn } =
  createSessionMoveAtoms(hostBag);

export const {
  adoptSessionAtomFn,
  createWorkstreamAtomFn,
  deleteWorkstreamAtomFn,
  orphanSessionAtomFn,
  projectDefaultAtomFn,
  setWorkstreamArchivedAtomFn,
  setWorkstreamDefaultAtomFn,
  startSessionInWorkstreamAtomFn,
  startSessionInWorkstreamDefaultAtomFn,
  renameWorkstreamAtomFn,
} = createWorkstreamActionAtoms(hostBag);
