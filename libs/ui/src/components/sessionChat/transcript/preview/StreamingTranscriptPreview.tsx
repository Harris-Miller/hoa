/**
 * Story-only streaming preview: steps a deterministic script through the production `ChatTranscript` by feeding each
 * event to the Harness event fold, exactly as a live connection does (chunks are coalesced per window, every other
 * event publishes the text before it). Isolated like `TranscriptPreview`: a registry of its own and `blockHostActions`.
 * Nothing in the app imports this file.
 */
import { RegistryContext } from '@effect/atom-react';
import { discardBufferedChunks } from '@lib/orchestration/harness/harnessChunkBuffer';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import {
  answerPermission,
  endClientRequest,
  requestPromptCancel,
} from '@lib/orchestration/harness/harnessStateTransitions';
import { permissionsOf } from '@lib/orchestration/harness/pendingInteractions';
import { sessionOrSubagentOf } from '@lib/orchestration/harness/subagentRouting';
import type { AtomRegistry } from 'effect/reactivity';
import { useEffect, useState } from 'react';
import type { FC } from 'react';

import { Button } from '#ui/button';

import { makeHarnessEventFold } from '../../../../atoms/harnessEventFold.ts';
import { SessionChatSurfaceProvider } from '../../SessionChatSurfaceProvider.tsx';
import { ThoughtAnalyticsEnabledContext } from '../chatItems/thoughtAnalyticsContext.ts';
import { ChatTranscript } from '../ChatTranscript.tsx';
import { blockHostActions } from './blockHostActions.ts';
import { describeEvent } from './streamingPreviewScripts.ts';
import type { StreamEvent, StreamGroup, StreamScript } from './streamingPreviewScripts.ts';
import { PREVIEW_PERMISSION_REQUEST, PREVIEW_SESSION_ID } from './transcriptPreviewFixtures.ts';
import { applyPreviewScenario, makePreviewRegistry, transcriptOf } from './transcriptPreviewScenarios.ts';

const LAUNCH_TARGET = 'codex-acp' as const;
const PLAY_INTERVAL_MS = 900;
const ignoreClientError = (): void => undefined;
const noop = (): void => undefined;

const READ_ONLY_NOTE =
  'Read-only preview: Next, Back, Reset and Play only step the script. Permission, retry, links and other actions are disabled.';

type Live = {
  readonly apply: (group: StreamGroup) => void;
  readonly dispose: () => void;
  readonly registry: AtomRegistry.AtomRegistry;
};

/** A fresh registry holding the script's history and a turn in flight, with the fold that feeds it. */
const startLive = (script: StreamScript): Live => {
  const registry = makePreviewRegistry();
  applyPreviewScenario(registry, {
    phase: 'ready',
    session: { pendingClientRequest: 'prompt', transcript: transcriptOf(script.history()) },
    subagents: {},
  });
  const fold = makeHarnessEventFold({
    launchTarget: LAUNCH_TARGET,
    registry,
    runFork: noop,
    setModelPickerPrefs: noop,
  });
  const applyEvent = (event: StreamEvent): void => {
    switch (event.kind) {
      case 'answer':
        // As `respondPermissionAtomFn`: answer the agent, then clear the request the Session holds.
        updateHarnessSnapshot(registry, LAUNCH_TARGET, current => {
          const [held] = permissionsOf(sessionOrSubagentOf(current, PREVIEW_SESSION_ID) ?? {});
          if (held === undefined) {
            return current;
          }
          held.resolve({ outcome: { optionId: 'allow-once', outcome: 'selected' } });
          return answerPermission(current, PREVIEW_SESSION_ID, held);
        });
        return;
      case 'cancel':
        updateHarnessSnapshot(registry, LAUNCH_TARGET, current =>
          endClientRequest(
            requestPromptCancel(current, PREVIEW_SESSION_ID, { elicitations: [], permissions: [] }),
            PREVIEW_SESSION_ID,
          ),
        );
        return;
      case 'chunk':
        fold.onSessionUpdate(PREVIEW_SESSION_ID, {
          content: { text: event.text, type: 'text' },
          sessionUpdate: event.thought === true ? 'agent_thought_chunk' : 'agent_message_chunk',
        });
        return;
      case 'end':
        updateHarnessSnapshot(registry, LAUNCH_TARGET, current => endClientRequest(current, PREVIEW_SESSION_ID));
        return;
      case 'permission':
        fold.onPermissionRequest(PREVIEW_SESSION_ID, PREVIEW_PERMISSION_REQUEST, noop);
        return;
      case 'tool':
        fold.onSessionUpdate(PREVIEW_SESSION_ID, {
          sessionUpdate: event.status === 'pending' ? 'tool_call' : 'tool_call_update',
          status: event.status,
          title: event.title,
          toolCallId: event.toolCallId,
        });
    }
  };
  return {
    apply: group => {
      for (const event of group.events) {
        applyEvent(event);
      }
    },
    dispose: () => {
      discardBufferedChunks(registry, LAUNCH_TARGET);
      registry.dispose();
    },
    registry,
  };
};

type View = { readonly live: Live; readonly step: number };

/** One script, advanced a group at a time; Back and Reset rebuild the registry and replay to the chosen step. */
export const StreamingTranscriptPreview: FC<{ readonly script: StreamScript }> = ({ script }) => {
  const total = script.groups.length;
  // `to` is the step a rebuild replays to; `id` makes each request distinct.
  const [rebuild, setRebuild] = useState({ id: 0, to: 0 });
  const [view, setView] = useState<View | undefined>(undefined);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const live = startLive(script);
    for (const group of script.groups.slice(0, rebuild.to)) {
      live.apply(group);
    }
    // oxlint-disable-next-line react-hooks/set-state-in-effect, react/set-state-in-effect -- the registry is an external resource: created on mount, disposed on unmount (StrictMode-safe)
    setView({ live, step: rebuild.to });
    return () => {
      live.dispose();
    };
  }, [script, rebuild]);

  const step = view?.step ?? 0;
  const done = step >= total;

  useEffect(() => {
    if (!playing || view === undefined || done) {
      return undefined;
    }
    const timer = setTimeout(() => {
      const group = script.groups[view.step];
      if (group !== undefined) {
        view.live.apply(group);
        setView({ live: view.live, step: view.step + 1 });
      }
    }, PLAY_INTERVAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [done, playing, script, view]);

  const next = (): void => {
    const group = script.groups[step];
    if (view !== undefined && group !== undefined) {
      view.live.apply(group);
      setView({ live: view.live, step: step + 1 });
    }
  };
  const replayTo = (to: number): void => {
    setPlaying(false);
    // Unmount the transcript first: the old registry is disposed once this render has committed.
    setView(undefined);
    setRebuild(previous => ({ id: previous.id + 1, to }));
  };

  const current = step === 0 ? undefined : script.groups[step - 1];

  return (
    <div
      className="flex h-screen min-h-0 flex-col"
      data-testid="streaming-preview"
      onAuxClickCapture={blockHostActions}
      onClickCapture={blockHostActions}
      onKeyDownCapture={blockHostActions}
      onSubmitCapture={blockHostActions}
    >
      <div className="flex shrink-0 flex-col gap-1 border-b p-1">
        <div className="flex items-center gap-1" role="toolbar" aria-label="Step through the stream">
          <Button
            disabled={step === 0}
            onClick={() => {
              replayTo(step - 1);
            }}
            size="sm"
            variant="outline"
          >
            Back
          </Button>
          <Button disabled={done} onClick={next} size="sm" variant="outline">
            Next
          </Button>
          <Button
            onClick={() => {
              setPlaying(value => !value);
            }}
            size="sm"
            variant="outline"
          >
            {playing ? 'Pause' : 'Play'}
          </Button>
          <Button
            disabled={step === 0}
            onClick={() => {
              replayTo(0);
            }}
            size="sm"
            variant="outline"
          >
            Reset
          </Button>
          <span className="ms-1 text-xs text-muted-foreground tabular-nums" data-testid="streaming-preview-step">
            Step {step} of {total}
            {current === undefined ? '' : `: ${current.label}`}
          </span>
        </div>
        <ul
          className="m-0 flex list-none flex-col p-0 text-xs text-muted-foreground"
          data-testid="streaming-preview-events"
        >
          {(current?.events ?? []).map((event, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a static, ordered list of one group's events
            <li key={index}>{describeEvent(event)}</li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground" data-testid="streaming-preview-note">
          {READ_ONLY_NOTE}
        </p>
      </div>
      {view === undefined ? null : (
        <RegistryContext.Provider key={rebuild.id} value={view.live.registry}>
          <SessionChatSurfaceProvider onClientError={ignoreClientError}>
            <ThoughtAnalyticsEnabledContext.Provider value={false}>
              <ChatTranscript />
            </ThoughtAnalyticsEnabledContext.Provider>
          </SessionChatSurfaceProvider>
        </RegistryContext.Provider>
      )}
    </div>
  );
};
