/**
 * Developer panel tab: renders the production `ChatTranscript` against synthetic fixtures in an isolated atom registry,
 * so every Chat item kind and view state can be inspected without a live agent.
 *
 * Isolation: the registry is private, but the transcript's actions (activation retry, resend, sign-in, permission
 * response, cancel, links, image open, copy) run on the app's bound Host runtime, which a registry cannot swap. So
 * `blockHostActions` swallows every click on an action control in the React capture phase, before any handler runs; only
 * plain disclosure toggles and the scenario toolbar work. The toolbar states this read-only limit (`READ_ONLY_NOTE`).
 *
 * Analytics: selecting a scenario runs `selectPreviewScenarioAtomFn` (root span + `transcript_preview_scenario_selected`).
 */
import { RegistryContext, useAtomSet } from '@effect/atom-react';
import type { AtomRegistry } from 'effect/reactivity';
import { useEffect, useState } from 'react';
import type { FC, SyntheticEvent } from 'react';

import { Button } from '#ui/button';

import { selectPreviewScenarioAtomFn } from '../../../atoms/boundHarnessAtoms.ts';
import { ChatTranscript } from '../../sessionChat/transcript/ChatTranscript.tsx';
import { SessionChatSurfaceProvider } from '../../sessionChat/useSessionChatSurface.tsx';
import {
  appendToLastAgentMessage,
  applyPreviewScenario,
  makePreviewRegistry,
  PREVIEW_SCENARIOS,
} from './transcriptPreviewScenarios.ts';

const STREAM_INTERVAL_MS = 120;
const STREAM_CHUNK = ' token';

/** Preview-only: errors from fixture interactions (a lineage link to a session that does not exist) are inert. */
const ignoreClientError = (): void => undefined;

const READ_ONLY_NOTE =
  'Read-only preview: only expand / collapse works. Retry, resend, sign-in, permission and cancel actions, links, images and subagents are disabled.';

const INTERACTIVE =
  'a, button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [tabindex]:not([tabindex="-1"])';

/** A plain disclosure: a button that only toggles `aria-expanded`, not a menu / popup trigger or a link. */
const isDisclosureToggle = (control: Element): boolean =>
  control.hasAttribute('aria-expanded') &&
  !control.hasAttribute('aria-haspopup') &&
  !control.hasAttribute('href') &&
  control.matches('button, [role="button"], summary');

/**
 * Capture-phase guard. Allows a click only when the whole path from the target up to the wrapper contains exactly one
 * interactive element and it is a plain disclosure toggle. An action control nested inside a toggle (or around it) puts a
 * second interactive element on the path, so it is blocked even though an ancestor is a toggle.
 */
export const blockHostActions = (event: SyntheticEvent): void => {
  const { currentTarget, target } = event;
  if (!(target instanceof Element) || !(currentTarget instanceof Element)) {
    return;
  }
  const toolbar = target.closest('[role="toolbar"]');
  if (toolbar !== null && currentTarget.contains(toolbar)) {
    return;
  }
  let interactive = 0;
  let allDisclosure = true;
  for (let node: Element | null = target; node !== null && node !== currentTarget; node = node.parentElement) {
    if (node.matches(INTERACTIVE)) {
      interactive += 1;
      allDisclosure &&= isDisclosureToggle(node);
    }
  }
  if (interactive === 0 || (interactive === 1 && allDisclosure)) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
};

export const TranscriptPreviewTab: FC = () => {
  const [registry, setRegistry] = useState<AtomRegistry.AtomRegistry | undefined>(undefined);
  const [scenarioId, setScenarioId] = useState(PREVIEW_SCENARIOS[0]?.id);
  const selectScenario = useAtomSet(selectPreviewScenarioAtomFn);
  const scenario = PREVIEW_SCENARIOS.find(candidate => candidate.id === scenarioId);

  useEffect(() => {
    const next = makePreviewRegistry();
    // oxlint-disable-next-line react-hooks/set-state-in-effect, react/set-state-in-effect -- the registry is an external resource: created on mount, disposed on unmount (StrictMode-safe)
    setRegistry(next);
    return () => {
      next.dispose();
    };
  }, []);

  useEffect(() => {
    if (registry === undefined || scenario === undefined) {
      return undefined;
    }
    applyPreviewScenario(registry, scenario);
    if (scenario.streaming !== true) {
      return undefined;
    }
    const timer = setInterval(() => {
      appendToLastAgentMessage(registry, STREAM_CHUNK);
    }, STREAM_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [registry, scenario]);

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="transcript-preview"
      onAuxClickCapture={blockHostActions}
      onClickCapture={blockHostActions}
      onSubmitCapture={blockHostActions}
    >
      <div className="flex shrink-0 flex-wrap gap-1 border-b p-1" role="toolbar" aria-label="Transcript scenarios">
        {PREVIEW_SCENARIOS.map(candidate => (
          <Button
            aria-pressed={candidate.id === scenarioId}
            key={candidate.id}
            onClick={() => {
              setScenarioId(candidate.id);
              selectScenario(candidate.id);
            }}
            size="sm"
            variant={candidate.id === scenarioId ? 'default' : 'outline'}
          >
            {candidate.label}
          </Button>
        ))}
        <p className="basis-full text-xs text-muted-foreground" data-testid="transcript-preview-note">
          {READ_ONLY_NOTE}
        </p>
      </div>
      {registry === undefined ? null : (
        <RegistryContext.Provider value={registry}>
          <SessionChatSurfaceProvider onClientError={ignoreClientError}>
            <ChatTranscript />
          </SessionChatSurfaceProvider>
        </RegistryContext.Provider>
      )}
    </div>
  );
};
