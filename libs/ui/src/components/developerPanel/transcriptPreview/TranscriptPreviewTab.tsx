/**
 * Developer panel tab: renders the production `ChatTranscript` against synthetic fixtures in an isolated atom registry,
 * so every Chat item kind and view state can be inspected without a live agent.
 */
import { RegistryContext } from '@effect/atom-react';
import type { AtomRegistry } from 'effect/reactivity';
import { useEffect, useState } from 'react';
import type { FC } from 'react';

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
    <div className="flex h-full min-h-0 flex-col" data-testid="transcript-preview">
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
