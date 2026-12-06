// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect, Layer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import type { ReactNode } from 'react';
import { afterEach, vi } from 'vitest';

import { makeRecordingAnalytics, summarize } from '../../../analytics/recordingAnalytics.testing.ts';
import { enableProviders } from '../../../atoms/fakeAgent.testing.ts';
import { updateHarnessSnapshot } from '../../../atoms/harnessSnapshot.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import type { AgentLaunchTarget } from '../../../host/agentLaunchTarget.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { theme } from '../../../theme/themes.ts';

const analytics = makeRecordingAnalytics();
bindHostRuntime(createHostRuntime(Layer.merge(mockHostLayer, analytics.layer)));
const { HandoffContinuedInBlock, HandoffContinuesFromBlock } = await import('./HandoffLineageBlocks.tsx');
const { HandoffMarkerLink } = await import('./HandoffMarkerLink.tsx');

afterEach(cleanup);

const ref = (sessionId: string, toolCallId?: string) =>
  ({
    launchTarget: 'codex-acp',
    mode: 'continue',
    sessionId,
    ...(toolCallId === undefined ? {} : { toolCallId }),
  }) as const;

/** a -> b -> c, where c's own Handoff target `gone` is no longer in History. */
const history = [
  { cwd: '/p', handoffTo: [ref('b', 'call-1'), ref('b3', 'call-2')], sessionId: 'a', title: 'Alpha' },
  { cwd: '/p', handoffFrom: ref('a'), handoffTo: [ref('b2'), ref('c')], sessionId: 'b', title: 'Beta' },
  { cwd: '/p', handoffFrom: ref('a'), sessionId: 'b3', title: 'Beta Three' },
  { cwd: '/p', handoffFrom: ref('b'), handoffTo: [ref('gone', 'call-1')], sessionId: 'c', title: 'Gamma' },
];

const renderWith = (ui: ReactNode) => {
  const registry = AtomRegistry.make();
  enableProviders(registry, ['codex-acp']);
  updateHarnessSnapshot(registry, 'codex-acp', snapshot => ({ ...snapshot, sessionHistory: history }));
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>{ui}</ThemeProvider>
    </RegistryContext.Provider>,
  );
};

const opened = () => summarize(analytics.events).filter(event => event.name === 'handoff_lineage_link_opened');

describe('transcript blocks and marker', () => {
  it.effect('the target shows where it continues from, and opens it', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      renderWith(<HandoffContinuesFromBlock launchTarget="codex-acp" onClientError={() => undefined} sessionId="b" />);
      assert.isNotNull(screen.getByText('This session continues from'));
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.lengthOf(opened(), 1);
        }),
      );
      assert.deepStrictEqual(opened()[0].properties, { direction: 'from', surface: 'block' });
    }),
  );

  it.effect('the source lists every target, an unavailable one as plain text', () =>
    Effect.sync(() => {
      renderWith(<HandoffContinuedInBlock launchTarget="codex-acp" onClientError={() => undefined} sessionId="b" />);
      assert.isNotNull(screen.getByText('Continued in'));
      assert.isNotNull(screen.getByRole('button', { name: 'Gamma' }));
      assert.isNotNull(screen.getByText('Unavailable session'));
    }),
  );

  it.effect('the marker link follows the target of its own tool call, an unavailable one as plain text', () =>
    Effect.sync(() => {
      const marker = (markerId: string, sessionId: string, launchTarget: AgentLaunchTarget = 'codex-acp') => (
        <HandoffMarkerLink
          launchTarget={launchTarget}
          markerId={markerId}
          onClientError={() => undefined}
          sessionId={sessionId}
        />
      );
      renderWith(marker('handoff:call-1', 'c'));
      assert.isNotNull(screen.getByText('Unavailable session'));
      cleanup();
      renderWith(marker('handoff:call-1', 'a'));
      assert.isNotNull(screen.getByRole('button', { name: 'Beta' }));
      cleanup();
      // Another marker of the same session links its own target, even when both documents are identical.
      renderWith(marker('handoff:call-2', 'a'));
      assert.isNotNull(screen.getByRole('button', { name: 'Beta Three' }));
      cleanup();
      renderWith(marker('handoff:call-1', 'nobody'));
      assert.isNull(screen.queryByRole('button'));
      cleanup();
      // A marker with no recorded target (e.g. its delivery failed) links nothing; another agent's same id is another session.
      renderWith(marker('handoff:call-9', 'a'));
      assert.isNull(screen.queryByRole('button'));
      cleanup();
      renderWith(marker('handoff:call-1', 'a', 'claude-agent-acp'));
      assert.isNull(screen.queryByRole('button'));
    }),
  );
});
