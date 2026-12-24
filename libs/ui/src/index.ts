export { projectRelocationInterruptsWorkAtom } from './atoms/sessionMoves.atoms.ts';
export * from './atoms/backendState.atoms.ts';
export * from './atoms/importSessions.atoms.ts';
export * from './atoms/handoffLineage.atoms.ts';
export * from './atoms/listedCwds.atoms.ts';
export * from './atoms/pinnedSessions.atoms.ts';
export * from './atoms/boundHarnessAtoms.ts';
export type { MovePreview, MovingSession, RelocationPreview } from './atoms/sessionMoves.ts';
export { effectiveCwdOf } from './host/reopenCwd.ts';
export { composerAtom } from './atoms/composer.atoms.ts';
export * from './atoms/cwdStrip.atoms.ts';
export * from './atoms/sessionDirectories.atoms.ts';
export * from './atoms/projects.atoms.ts';
export * from './atoms/workstreams.atoms.ts';
export {
  nestHandoffTargetsAtom,
  showArchivedAtom,
  userSettingsLoadedAtom,
  workstreamsEnabledAtom,
} from './atoms/userSettings/userSettingsDocument.atoms.ts';
export { hostThemeAtom } from './atoms/theme.atoms.ts';
export { createChatAtoms } from './atoms/chat.atoms.ts';
export * from './atoms/developerPanelOpen.atoms.ts';
export * from './atoms/navCollapsedSections.atoms.ts';
export { createHandoffAtoms, HandoffError, handoffInProgressAtom } from './atoms/handoff.atoms.ts';
export { handoffRunningAtom } from './atoms/handoffState.atoms.ts';
export { createHarnessAtoms } from './atoms/harness.atoms.ts';
export type { SelectedActiveSession } from './atoms/selectedActiveSession.atoms.ts';
export { selectedActiveSessionAtom } from './atoms/selectedActiveSession.atoms.ts';
export {
  createSessionFsListingAtoms,
  sessionFsListingAtom,
  sessionFsListingKey,
} from './atoms/sessionFsListing.atoms.ts';
export { createSessionLifecycleAtoms } from './atoms/sessionLifecycle.atoms.ts';
export * from './atoms/sessionListScope.atoms.ts';
export {
  confirmSessionDeleteEnabled,
  createUserSettingsAtoms,
  developerModeEnabled,
  matchVscodeThemeEnabled,
  unwrapUserSettings,
  userSettingsEditsDisabled,
} from './atoms/userSettings/userSettings.atoms.ts';
export {
  sessionCwdAtom,
  workspaceDirectoriesAtom,
  workspaceFileAtom,
  workspaceFolderPathsAtom,
} from './atoms/workspaceFolderPaths.atoms.ts';
export { bootWorkspaceFolders, handleWorkspaceFoldersChanged } from './atoms/workspaceFolders.ts';
export type { WorkspaceFolders } from './atoms/workspaceFolders.ts';
export {
  createVirtualSessionAtoms,
  virtualMaterializingAtom,
  virtualSessionAtom,
} from './atoms/virtualSession.atoms.ts';
export type { EnsureVirtualSessionArg, VirtualSession } from './atoms/virtualSession.atoms.ts';
export * from './components/AcpBackendsMount.tsx';
export * from './components/HarnessCacheGate.tsx';
export * from './components/HarnessShell.tsx';
export * from './components/AgentLaunchTargetIcon.tsx';
export * from './components/developerPanel/ToggleDeveloperPanelButton.tsx';
export * from './components/developerPanel/PanelHeader.tsx';
export * from './components/developerPanel/useDeveloperPanelOpen.ts';
export * from './components/FdPrerequisiteGate.tsx';
export * from './components/NodePrerequisiteGate.tsx';
export * from './components/ProviderBootstrapGate.tsx';
export * from './components/IconTooltipButton.tsx';
export * from './components/HubMount.tsx';
export * from './components/KeepAwakeMount.tsx';
export * from './components/PersistUserSettingsToast.tsx';
export * from './components/providers/ProviderUpdateCheckMount.tsx';
export * from './components/providers/ProvidersStartupMount.tsx';
export * from './components/providers/VscodeExtensionUpdateDialog.tsx';
export * from './components/RestoreUserSettingsDefaultsControl.tsx';
export * from './components/sessionChat/SessionChatBody.tsx';
export * from './components/sessionChat/sessionHeader/SessionHeader.tsx';
export * from './components/sessionChat/usage/UsageCard.tsx';

export * from './components/sessionHistory/BulkActionBar.tsx';
export * from './components/sessionHistory/BulkSelectToggle.tsx';
export * from './components/sessionHistory/ConfirmBulkSessionDeleteDialog.tsx';
export * from './components/sessionHistory/ConfirmSessionDeleteDialog.tsx';
export * from './components/sessionHistory/NavSection.tsx';
export * from './components/sessionHistory/SessionHistoryRow.tsx';
export * from './components/sessionHistory/ShowArchivedToggle.tsx';
export * from './components/sessionHistory/useBulkSessionSelection.ts';
export * from './components/sessionHistory/useHandoffRows.ts';
export * from './components/sessionHistory/useSessionDeleteRequest.ts';
export * from './components/PageNavRail.tsx';
export * from './components/SettingsCategoryContent.tsx';
export * from './components/ThemeSelect.tsx';
export * from './components/updates/UpdatesIndicator.tsx';
export * from './components/UserSettingsLoadFailureAlert.tsx';
export * from './components/reportClientError.ts';
export * from './components/usePersistedLayout.ts';
export * from './components/UserSettingsMount.tsx';
export * from './createHostRuntime.ts';
export * from '@lib/orchestration/harness/acpLaunchCommand';
export * from '@lib/orchestration/harness/acpSessionBootstrap';
export * from '@lib/orchestration/harness/agentLaunchTarget';
export * from './host/sessionEntryKey.ts';
export * from '@lib/orchestration/harness/backendHarness';
// These take precedence over the `export *`s of the same names.
export { registerBackendConnection, runBackendHarness } from './host/harnessCompat.ts';
export type { BackendConnectionReports, BackendHarnessCallbacks } from './host/harnessCompat.ts';
export * from '@lib/orchestration/harness/clientHandlers';
export * from '@lib/orchestration/harness/configOptionIndexUi';
export * from '@lib/orchestration/harness/configProbe';
export * from './host/directoryBasename.ts';
export * from './host/projectParentCaption.ts';
export { projectFolderOf } from './host/gitRepoRoot.ts';
export * from './host/pickWorkspaceFile.ts';
export * from './host/projectResolution.ts';
export { ProjectUnresolved } from './atoms/workspaceFiles.atoms.ts';
export { workspaceFilesAtom } from './atoms/projectsState.atoms.ts';
export * from '@lib/orchestration/harness/draftToContentBlocks';
export * from './host/fdInstallCommands.ts';
export * from './host/fdListing.ts';
export * from '@lib/orchestration/harness/findExecutableOnPath';
export * from './host/groupAndSortSessionsForNav.ts';
export * from '@lib/orchestration/harness/handoffDocument';
export * from './host/handoffLineage.ts';
export * from '@lib/orchestration/harness/harnessStateTransitions';
export * from '@lib/orchestration/harness/pendingInteractions';
export * from './host/resolveFdBinary.ts';
export * from './host/runFdInstallCommand.ts';
export * from './host/notifyAttention.ts';
export * from './host/sessionListScope.ts';
export * from '@lib/orchestration/harness/sessionMaterialize';
export * from '@lib/orchestration/harness/sessionRpc';
export * from '@lib/orchestration/harness/sessionUpdateReducer';
export * from './host/updatesView.ts';
export * from '@lib/orchestration/harness/vendorCliAuth';
export * from './host/writeTextToClipboard.ts';
export {
  atomRuntime,
  bindHostRuntime,
  hostRun,
  hostRunFork,
  hostRunPromise,
  hostRunPromiseExit,
  hostRuntime,
} from './hostRuntime.ts';
export * from '@lib/orchestration/harness/isRecord';
export * from './settings/settingsCategories.ts';
export * from './theme/AppThemeApplier.tsx';
export * from './theme/themeId.ts';
export * from './theme/themePaintCache.ts';
export * from './theme/themeSettings.ts';
export * from './theme/themes.ts';
export * from './theme/vscodeTheme.ts';
export * from './theme/vscodeThemeDom.ts';
export * from './theme/tokens.ts';
export { defaultSettings } from '@lib/hoa-home';

export { SettingsShell } from './components/SettingsShell.tsx';
export { SettingsSection, SettingsRow } from './components/SettingsSection.tsx';

export * from './components/sessionHistory/useSessionHistorySearch.tsx';
export * from './host/cwdCaption.ts';
export * from './components/AdditionalDirectoriesDialog.tsx';
export * from './components/NewProjectDialogView.tsx';
export * from './components/DirectoryPickerContext.tsx';
export * from './components/sessionChat/composer/SessionDirectoriesButton.tsx';
export * from './components/sessionChat/composer/VirtualDirectoriesButton.tsx';

export const DEVELOPER_PANEL_HEIGHT = 320;

export { devAutoPull } from './host/peerImport.ts';
