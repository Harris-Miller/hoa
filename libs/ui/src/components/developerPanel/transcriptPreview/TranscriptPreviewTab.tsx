/**
 * Developer panel tab: renders the production `ChatTranscript` against synthetic fixtures in an isolated atom registry,
 * so every Chat item kind and view state can be inspected without a live agent.
 *
 * Isolation: the registry is private, but the transcript's actions (activation retry, resend, sign-in, permission
 * response, cancel, links, image open, copy) run on the app's bound Host runtime, which a registry cannot swap. So
 * `blockHostActions` swallows every click on an action control in the React capture phase, before any handler runs; only
 * disclosure toggles (`aria-expanded`) and the scenario toolbar work. Limitation: other in-preview interactions
 * (opening a subagent, the lightbox, lineage links) are inert too.
 *
 * Analytics: no catalog event. Scenario selection is a Developer panel diagnostic, not a product action (no other
 * Developer panel tab emits one), and fixtures are synthetic, so it would only pollute product metrics.
 */
import { RegistryContext } from '@effect/atom-react';
import type { AtomRegistry } from 'effect/reactivity';
import { useEffect, useState } from 'react';
import type { FC, SyntheticEvent } from 'react';

import { Button } from '#ui/button';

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

const isToolbar = (target: Element): boolean => target.closest('[role="toolbar"]') !== null;

/** Capture-phase guard: a click on a link or button is stopped before React, unless it is a disclosure toggle. */
export const blockHostActions = (event: SyntheticEvent): void => {
  const { target } = event;
  if (!(target instanceof Element) || isToolbar(target)) {
    return;
  }
  const control = target.closest('a, button, [role="button"], [role="link"], [role="menuitem"]');
  if (control === null || control.hasAttribute('aria-expanded')) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
};

export const TranscriptPreviewTab: FC = () => {
  const [registry, setRegistry] = useState<AtomRegistry.AtomRegistry | undefined>(undefined);
  const [scenarioId, setScenarioId] = useState(PREVIEW_SCENARIOS[0]?.id);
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
    >
      <div className="flex shrink-0 flex-wrap gap-1 border-b p-1" role="toolbar" aria-label="Transcript scenarios">
        {PREVIEW_SCENARIOS.map(candidate => (
          <Button
            aria-pressed={candidate.id === scenarioId}
            key={candidate.id}
            onClick={() => {
              setScenarioId(candidate.id);
            }}
            size="sm"
            variant={candidate.id === scenarioId ? 'default' : 'outline'}
          >
            {candidate.label}
          </Button>
        ))}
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
