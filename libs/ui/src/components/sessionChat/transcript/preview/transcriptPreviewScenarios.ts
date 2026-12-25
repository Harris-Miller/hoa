import type {
  AcpBootstrapPhase,
  BackendHarnessSnapshot,
  SessionSnapshot,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import type { HandoffRef } from '@lib/orchestration/harness/historyEntry';
import type { ChatItem } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { SubagentRecord } from '@lib/orchestration/harness/subagent';
/**
 * Scenarios for the Storybook transcript preview (story-only, never imported by the app), and the isolated registry they are applied to. The registry is
 * a fresh one: nothing here touches the app's own harness snapshot, selection, settings or sessions.
 */
import { AsyncResult, AtomRegistry } from 'effect/reactivity';

import { providerBootstrapDoneAtom, selectedAtom } from '../../../../atoms/backendState.atoms.ts';
import { userSettingsDocumentAtom } from '../../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import type { ChatMarkdownRenderer } from '../../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import {
  inFlightItems,
  markdownItems,
  PREVIEW_PERMISSION_REQUEST,
  PREVIEW_SESSION_ID,
  showcaseItems,
  showcaseSubagents,
} from './transcriptPreviewFixtures.ts';

/** Every fixture lives on this launch target, in the preview's own registry. */
const PREVIEW_LAUNCH_TARGET = 'codex-acp' as const;
const HANDOFF_TARGET_ID = 'preview-handoff-target';
/** The closed set of scenario ids. */
export const PREVIEW_SCENARIO_IDS = ['showcase', 'markdown', 'in-flight', 'permission'] as const;
export type PreviewScenarioId = (typeof PREVIEW_SCENARIO_IDS)[number];

/** The step controls. */
export const PREVIEW_STEP_CONTROLS = ['start', 'previous', 'next', 'end'] as const;
export type PreviewStepControl = (typeof PREVIEW_STEP_CONTROLS)[number];

/** What one preview transcript is applied with: the harness phase, the session and its subagents. */
export type PreviewState = {
  readonly phase: AcpBootstrapPhase;
  readonly session: Partial<SessionSnapshot>;
  readonly subagents: SubagentRecord;
  readonly withHandoffLineage?: true;
};

/** A transcript the preview steps through one Chat item at a time. */
export type PreviewScenario = {
  readonly id: PreviewScenarioId;
  /** Built on demand so a timestamp is fresh each time the scenario is opened. */
  readonly items: () => readonly ChatItem[];
  readonly label: string;
  /** Session fields held for every step (a turn in flight, a pending permission). */
  readonly session?: Partial<SessionSnapshot>;
  readonly subagents: SubagentRecord;
  readonly withHandoffLineage?: true;
};

export type EmptyPreviewState = PreviewState & { readonly label: string };

export const transcriptOf = (items: readonly ChatItem[]) => ({
  items,
  cursors: new Map(),
  messageIndices: new Map<string, number>(),
  toolCallIndices: new Map<string, number>(),
});

const noop = (): void => undefined;

const permissionSession = (): Partial<SessionSnapshot> => ({
  pendingPermission: { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
  waitingPermissions: [
    { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
    { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
  ],
});

/** How long the in-flight turn has already been running when its scenario is opened. */
const IN_FLIGHT_ELAPSED_MS = 12_000;

export const PREVIEW_SCENARIOS: readonly PreviewScenario[] = [
  {
    id: 'showcase',
    items: showcaseItems,
    label: 'Showcase',
    subagents: showcaseSubagents(),
    withHandoffLineage: true,
  },
  { id: 'markdown', items: markdownItems, label: 'Markdown', subagents: {} },
  {
    id: 'in-flight',
    items: () => inFlightItems(Date.now() - IN_FLIGHT_ELAPSED_MS),
    label: 'Turn in flight',
    session: { pendingClientRequest: 'prompt' },
    subagents: {},
  },
  {
    id: 'permission',
    items: () => showcaseItems().slice(0, 6),
    label: 'Pending permission',
    session: permissionSession(),
    subagents: {},
  },
];

/** Every empty-transcript state, shown together. */
export const EMPTY_PREVIEW_STATES: readonly EmptyPreviewState[] = [
  { label: 'Connected', phase: 'ready', session: { transcript: transcriptOf([]) }, subagents: {} },
  { label: 'Starting', phase: 'connecting', session: { transcript: transcriptOf([]) }, subagents: {} },
  {
    label: 'Activating',
    phase: 'ready',
    session: { status: 'activating', transcript: transcriptOf([]) },
    subagents: {},
  },
  {
    label: 'Inactive',
    phase: 'ready',
    session: { status: 'inactive', transcript: transcriptOf([]) },
    subagents: {},
  },
  {
    label: 'Activation failed',
    phase: 'ready',
    session: {
      defects: [new Error('session/load failed: not found')],
      status: 'inactive',
      transcript: transcriptOf([]),
    },
    subagents: {},
  },
];

/**
 * The first `step` of `items` (the scenario's Chat items), with the scenario's held session fields. The handoff lineage
 * ("Continued in …") only exists once the accepted `submit_handoff` call has been revealed, as in a real session.
 */
export const previewStateAt = (scenario: PreviewScenario, items: readonly ChatItem[], step: number): PreviewState => {
  const shown = items.slice(0, step);
  const handedOff = shown.some(item => item.kind === 'tool_call' && item.handoffAccepted === true);
  return {
    phase: 'ready',
    session: { ...scenario.session, transcript: transcriptOf(shown) },
    subagents: scenario.subagents,
    ...(scenario.withHandoffLineage === true && handedOff ? { withHandoffLineage: true as const } : {}),
  };
};

const handoffRef = (sessionId: string): HandoffRef => ({
  launchTarget: PREVIEW_LAUNCH_TARGET,
  mode: 'continue',
  sessionId,
  toolCallId: 'tc-handoff',
});

const historyOf = (scenario: PreviewState): BackendHarnessSnapshot['sessionHistory'] =>
  scenario.withHandoffLineage === true
    ? [
        {
          cwd: '/preview',
          handoffTo: [handoffRef(HANDOFF_TARGET_ID)],
          sessionId: PREVIEW_SESSION_ID,
          title: 'Preview',
        },
        {
          cwd: '/preview',
          handoffFrom: handoffRef(PREVIEW_SESSION_ID),
          sessionId: HANDOFF_TARGET_ID,
          title: 'Handoff target',
        },
      ]
    : [];

/** A registry of its own, with the preview session Selected. Dispose it when the preview unmounts. */
export const makePreviewRegistry = (renderer: ChatMarkdownRenderer = 'default'): AtomRegistry.AtomRegistry => {
  const registry = AtomRegistry.make();
  registry.set(
    userSettingsDocumentAtom,
    AsyncResult.success({ chatMarkdownRenderer: renderer, providerEnabled: { [PREVIEW_LAUNCH_TARGET]: true } }),
  );
  registry.set(providerBootstrapDoneAtom, true);
  registry.set(selectedAtom, { _tag: 'Session', sessionId: PREVIEW_SESSION_ID });
  return registry;
};

export const applyPreviewScenario = (registry: AtomRegistry.AtomRegistry, state: PreviewState): void => {
  updateHarnessSnapshot(registry, PREVIEW_LAUNCH_TARGET, current => ({
    ...current,
    phase: state.phase,
    sessionHistory: historyOf(state),
    sessions: {
      [PREVIEW_SESSION_ID]: { ...initialSessionSnapshot(PREVIEW_SESSION_ID, 'active'), ...state.session },
    },
    subagents: state.subagents,
  }));
};
