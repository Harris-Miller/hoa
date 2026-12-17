/**
 * Scenarios for the Developer panel's Transcript preview, and the isolated registry they are applied to. The registry is
 * a fresh one: nothing here touches the app's own harness snapshot, selection, settings or sessions.
 */
import { AsyncResult, AtomRegistry } from 'effect/reactivity';

import { providerBootstrapDoneAtom, selectedAtom } from '../../../atoms/backendState.atoms.ts';
import { updateHarnessSnapshot } from '../../../atoms/harnessSnapshot.ts';
import { userSettingsDocumentAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import type { AcpBootstrapPhase, BackendHarnessSnapshot, SessionSnapshot } from '../../../host/acpSessionBootstrap.ts';
import { initialSessionSnapshot } from '../../../host/acpSessionBootstrap.ts';
import type { HandoffRef } from '../../../host/historyEntry.ts';
import type { ChatItem } from '../../../host/sessionUpdateReducer.ts';
import type { SubagentRecord } from '../../../host/subagent.ts';
import {
  longHistoryItems,
  PREVIEW_PERMISSION_REQUEST,
  PREVIEW_SESSION_ID,
  showcaseItems,
  showcaseSubagents,
} from './transcriptPreviewFixtures.ts';

/** Every fixture lives on this launch target, in the preview's own registry. */
const PREVIEW_LAUNCH_TARGET = 'codex-acp' as const;
const HANDOFF_TARGET_ID = 'preview-handoff-target';
export const LONG_HISTORY_TURNS = 300;

/** The closed set of scenario ids: an Analytics property must be a closed union, never a free string. */
export const PREVIEW_SCENARIO_IDS = [
  'showcase',
  'in-flight',
  'long',
  'streaming',
  'permission',
  'empty-connected',
  'empty-starting',
  'empty-activating',
  'empty-inactive',
  'empty-failed',
] as const;
export type PreviewScenarioId = (typeof PREVIEW_SCENARIO_IDS)[number];

export type PreviewScenario = {
  readonly id: PreviewScenarioId;
  readonly label: string;
  readonly phase: AcpBootstrapPhase;
  readonly session: Partial<SessionSnapshot>;
  readonly subagents: SubagentRecord;
  /** Appends text to the last agent message on an interval (pin-to-bottom while streaming). */
  readonly streaming?: true;
  readonly withHandoffLineage?: true;
};

const transcriptOf = (items: readonly ChatItem[]) => ({
  items,
  messageIndices: new Map<string, number>(),
  toolCallIndices: new Map<string, number>(),
});

const noop = (): void => undefined;

const itemsScenario = (
  id: PreviewScenarioId,
  label: string,
  items: readonly ChatItem[],
  extra: Partial<PreviewScenario> = {},
): PreviewScenario => ({
  id,
  label,
  phase: 'ready',
  session: { transcript: transcriptOf(items) },
  subagents: {},
  ...extra,
});

export const PREVIEW_SCENARIOS: readonly PreviewScenario[] = [
  itemsScenario('showcase', 'Showcase', showcaseItems(), { subagents: showcaseSubagents(), withHandoffLineage: true }),
  itemsScenario('in-flight', 'Turn in flight', showcaseItems(), {
    session: { pendingClientRequest: 'prompt', transcript: transcriptOf(showcaseItems()) },
    subagents: showcaseSubagents(),
  }),
  itemsScenario('long', `Long history (${LONG_HISTORY_TURNS} turns)`, longHistoryItems(LONG_HISTORY_TURNS)),
  itemsScenario(
    'streaming',
    'Streaming',
    [
      { id: 's-u', kind: 'user_message', text: 'Stream me a long answer.' },
      { id: 's-a', kind: 'agent_message', text: 'Streaming' },
    ],
    {
      session: {
        pendingClientRequest: 'prompt',
        transcript: transcriptOf([
          { id: 's-u', kind: 'user_message', text: 'Stream me a long answer.' },
          { id: 's-a', kind: 'agent_message', text: 'Streaming' },
        ]),
      },
      streaming: true,
    },
  ),
  itemsScenario('permission', 'Pending permission', showcaseItems().slice(0, 6), {
    session: {
      pendingPermission: { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
      transcript: transcriptOf(showcaseItems().slice(0, 6)),
      waitingPermissions: [
        { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
        { request: PREVIEW_PERMISSION_REQUEST, resolve: noop, sessionId: PREVIEW_SESSION_ID },
      ],
    },
  }),
  itemsScenario('empty-connected', 'Empty: connected', []),
  itemsScenario('empty-starting', 'Empty: starting', [], { phase: 'connecting' }),
  itemsScenario('empty-activating', 'Empty: activating', [], {
    session: { status: 'activating', transcript: transcriptOf([]) },
  }),
  itemsScenario('empty-inactive', 'Empty: inactive', [], {
    session: { status: 'inactive', transcript: transcriptOf([]) },
  }),
  itemsScenario('empty-failed', 'Empty: activation failed', [], {
    session: {
      defects: [new Error('session/load failed: not found')],
      status: 'inactive',
      transcript: transcriptOf([]),
    },
  }),
];

const handoffRef = (sessionId: string): HandoffRef => ({
  launchTarget: PREVIEW_LAUNCH_TARGET,
  mode: 'continue',
  sessionId,
  toolCallId: 'tc-handoff',
});

const historyOf = (scenario: PreviewScenario): BackendHarnessSnapshot['sessionHistory'] =>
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
export const makePreviewRegistry = (): AtomRegistry.AtomRegistry => {
  const registry = AtomRegistry.make();
  registry.set(userSettingsDocumentAtom, AsyncResult.success({ providerEnabled: { [PREVIEW_LAUNCH_TARGET]: true } }));
  registry.set(providerBootstrapDoneAtom, true);
  registry.set(selectedAtom, { _tag: 'Session', sessionId: PREVIEW_SESSION_ID });
  return registry;
};

export const applyPreviewScenario = (registry: AtomRegistry.AtomRegistry, scenario: PreviewScenario): void => {
  updateHarnessSnapshot(registry, PREVIEW_LAUNCH_TARGET, current => ({
    ...current,
    phase: scenario.phase,
    sessionHistory: historyOf(scenario),
    sessions: {
      [PREVIEW_SESSION_ID]: { ...initialSessionSnapshot(PREVIEW_SESSION_ID, 'active'), ...scenario.session },
    },
    subagents: scenario.subagents,
  }));
};

/** Appends `text` to the last agent message of the preview session. */
export const appendToLastAgentMessage = (registry: AtomRegistry.AtomRegistry, text: string): void => {
  updateHarnessSnapshot(registry, PREVIEW_LAUNCH_TARGET, current => {
    const session = current.sessions[PREVIEW_SESSION_ID];
    const index = session?.transcript.items.findLastIndex(item => item.kind === 'agent_message') ?? -1;
    if (session === undefined || index === -1) {
      return current;
    }
    const items = session.transcript.items.map((item, i) =>
      i === index && item.kind === 'agent_message' ? { ...item, text: item.text + text } : item,
    );
    return {
      ...current,
      sessions: {
        ...current.sessions,
        [PREVIEW_SESSION_ID]: { ...session, transcript: { ...session.transcript, items } },
      },
    };
  });
};
