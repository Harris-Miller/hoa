/**
 * The closed catalog of product Analytics events (root ADR 0004). The only place `makeAnalyticsEvent` is called, so an
 * event's name and properties are fixed here: each builder takes only narrow, non-free-text inputs (a launch target, a
 * count, a closed union) and sets its own allowlisted properties. Names are snake_case, `object_action`, past tense.
 * Never add a prompt, title, path, URL, id or agent text (root ADR 0002).
 */
import { makeAnalyticsEvent } from '@lib/context-services';
import type { PermissionOptionKind } from '@lib/effect-acp';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { HandoffMode } from '@lib/orchestration/harness/handoffMode';

import type { ChatMarkdownRenderer } from '../atoms/userSettings/userSettingsDocument.atoms.ts';
import type { HandoffLinkDirection, HandoffLinkSurface } from '../host/handoffLineage.ts';

const onLaunchTarget = (name: string) => (launchTarget: AgentLaunchTarget) =>
  makeAnalyticsEvent(name, { launch_target: launchTarget });

export const appOpened = () => makeAnalyticsEvent('app_opened');

/** A provider's models were rescanned from Settings > Providers. */
export const modelsRescanned = onLaunchTarget('models_rescanned');

export const sessionCreated = onLaunchTarget('session_created');
export const sessionForked = onLaunchTarget('session_forked');
export const sessionForkedAtMessage = onLaunchTarget('session_forked_at_message');
export const sessionRewoundForEdit = onLaunchTarget('session_rewound_for_edit');
export const sessionArchived = onLaunchTarget('session_archived');
/** A Handoff's target first turn ended successfully (also after a retry). The target launch target and the mode (a closed union). */
export const handoffCompleted = (launchTarget: AgentLaunchTarget, mode: HandoffMode) =>
  makeAnalyticsEvent('handoff_completed', { launch_target: launchTarget, mode });
/** A Handoff mode's User settings overrides were reset to the built-in defaults. The mode only (a closed union). */
export const handoffModeReset = (mode: HandoffMode) => makeAnalyticsEvent('handoff_mode_reset', { mode });
/** A Handoff mode's source prompt or default seed text override was edited and persisted. The mode and field only, never the text. */
export const handoffModeEdited = (mode: HandoffMode, field: 'seed_text' | 'source_prompt') =>
  makeAnalyticsEvent('handoff_mode_edited', { field, mode });
/** The Chat Markdown Renderer was changed and persisted. The renderer now in use (a closed union). */
export const chatMarkdownRendererChanged = (renderer: ChatMarkdownRenderer) =>
  makeAnalyticsEvent('chat_markdown_renderer_changed', { renderer });
/** The Nest Handoff targets setting was changed and persisted. Whether it is now on (a boolean). */
export const handoffNestingChanged = (enabled: boolean) => makeAnalyticsEvent('handoff_nesting_changed', { enabled });
/** A Handoff lineage link was followed: which way (to the source `from` or a target `to`) and from which surface. Closed unions only. */
export const handoffLineageLinkOpened = (direction: HandoffLinkDirection, surface: HandoffLinkSurface) =>
  makeAnalyticsEvent('handoff_lineage_link_opened', { direction, surface });
export const sessionUnarchived = onLaunchTarget('session_unarchived');
export const sessionRenamed = onLaunchTarget('session_renamed');
export const sessionDeleted = onLaunchTarget('session_deleted');

/** The user pulled HOA Dev's history into this app. How much was added only. */
export const devHistoryImported = (counts: {
  readonly projectsAdded: number;
  readonly sessionsAdded: number;
  readonly workstreamsAdded: number;
}) =>
  makeAnalyticsEvent('dev_history_imported', {
    projects_added: counts.projectsAdded,
    sessions_added: counts.sessionsAdded,
    workstreams_added: counts.workstreamsAdded,
  });

/** The user retried HOA Dev's failed legacy branch imports. No properties: file names hold branch names. */
export const legacyImportsRetried = () => makeAnalyticsEvent('legacy_imports_retried');

export type CommandVisibilityScope = 'all' | 'provider';

/** Commands were hidden, shown or set back to inherit in Settings > Providers. Scope, resulting state and how many (never names). */
export const commandVisibilityChanged = (
  scope: CommandVisibilityScope,
  state: 'hidden' | 'inherit' | 'shown',
  count: number,
) => makeAnalyticsEvent('command_visibility_changed', { count, scope, state });
/** The hidden commands of All or of one provider were reset. Scope and how many were cleared. */
export const commandVisibilityReset = (scope: CommandVisibilityScope, count: number) =>
  makeAnalyticsEvent('command_visibility_reset', { count, scope });

/** An Agent thought was expanded or collapsed in the transcript. The resulting state only (a closed union), never the text. */
export const agentThoughtToggled = (state: 'collapsed' | 'expanded') =>
  makeAnalyticsEvent('agent_thought_toggled', { state });

export const promptRecoveryDiscarded = onLaunchTarget('prompt_recovery_discarded');
export const promptRestored = onLaunchTarget('prompt_restored');
export const promptCancelled = onLaunchTarget('prompt_cancelled');
export const subagentCancelled = onLaunchTarget('subagent_cancelled');

/** Attachment count and launch target only, never the prompt text. */
export const promptSent = (input: { readonly attachmentCount: number; readonly launchTarget: AgentLaunchTarget }) =>
  makeAnalyticsEvent('prompt_sent', { attachment_count: input.attachmentCount, launch_target: input.launchTarget });

/** The kind of the option chosen, never its id or label. `unknown` when the option is not among the request's. */
export const permissionResponded = (optionKind: PermissionOptionKind | 'unknown') =>
  makeAnalyticsEvent('permission_responded', { option_kind: optionKind });

/** Mode and action only, never the form or its content. */
export const elicitationResponded = (input: {
  readonly action: 'accept' | 'cancel' | 'decline';
  readonly mode: 'form' | 'unknown' | 'url';
}) => makeAnalyticsEvent('elicitation_responded', { action: input.action, mode: input.mode });

/** A Workstream's default cwd and Additional directories were set or cleared. Which one only, never a path. */
export const workstreamDefaultChanged = (action: 'cleared' | 'set') =>
  makeAnalyticsEvent('workstream_default_changed', { action });

/** A Project was archived (replaces Stop tracking). No properties. */
export const projectArchived = () => makeAnalyticsEvent('project_archived');
export const projectUnarchived = () => makeAnalyticsEvent('project_unarchived');
export const projectPinned = () => makeAnalyticsEvent('project_pinned');
export const projectUnpinned = () => makeAnalyticsEvent('project_unpinned');
export const projectRenamed = () => makeAnalyticsEvent('project_renamed');

/** The Project kind only, never its path: a directory, or a `.code-workspace` file. */
export const projectCreated = (kind: 'directory' | 'workspace_file') => makeAnalyticsEvent('project_created', { kind });

export const projectReloaded = () => makeAnalyticsEvent('project_reloaded');

/** A pending edit that lost to another window's change was applied again. No properties. */
export const trackedConflictRetried = () => makeAnalyticsEvent('tracked_conflict_retried');
export const trackedConflictDismissed = () => makeAnalyticsEvent('tracked_conflict_dismissed');
export const projectRepicked = () => makeAnalyticsEvent('project_repicked');

/** A directory Project was relocated. How many sessions it took along, never a path. */
export const projectRelocated = (sessionCount: number) =>
  makeAnalyticsEvent('project_relocated', { session_count: sessionCount });
/** Sessions were moved in bulk. How many, and whether the save also created the Project (a closed union). */
export const sessionsMoved = (sessionCount: number, destination: 'create' | 'project') =>
  makeAnalyticsEvent('sessions_moved', { destination, session_count: sessionCount });

/** How many default Additional directories the Project now has (0 = cleared), never their paths. */
export const projectDirectoriesChanged = (directoryCount: number) =>
  makeAnalyticsEvent('project_directories_changed', { directory_count: directoryCount });

/** How many Additional directories the session now has (0 = none), never their paths. */
export const sessionDirectoriesChanged = (directoryCount: number) =>
  makeAnalyticsEvent('session_directories_changed', { directory_count: directoryCount });
