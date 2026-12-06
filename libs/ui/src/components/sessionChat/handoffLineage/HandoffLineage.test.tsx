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
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { theme } from '../../../theme/themes.ts';

const analytics = makeRecordingAnalytics();
bindHostRuntime(createHostRuntime(Layer.merge(mockHostLayer, analytics.layer)));
const { handoffDocumentKey } = await import('../../../host/handoffLineage.ts');
const { HandoffContinuedInBlock, HandoffContinuesFromBlock } = await import('./HandoffLineageBlocks.tsx');
const { HandoffLineageChain } = await import('./HandoffLineageChain.tsx');
const { HandoffMarkerLink } = await import('./HandoffMarkerLink.tsx');

afterEach(cleanup);

const ref = (sessionId: string, document?: string) =>
  ({
    launchTarget: 'codex-acp',
    mode: 'continue',
    sessionId,
    ...(document === undefined ? {} : { documentKey: handoffDocumentKey(document) }),
  }) as const;

/** a -> b -> c, where c's own Handoff target `gone` is no longer in History. */
const history = [
  { cwd: '/p', handoffTo: [ref('b', 'doc'), ref('b3', 'doc 2')], sessionId: 'a', title: 'Alpha' },
  { cwd: '/p', handoffFrom: ref('a'), handoffTo: [ref('b2'), ref('c')], sessionId: 'b', title: 'Beta' },
  { cwd: '/p', handoffFrom: ref('b'), handoffTo: [ref('gone', 'doc')], sessionId: 'c', title: 'Gamma' },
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

describe('HandoffLineageChain', () => {
  it.effect('shows the whole chain; the current chip is not a button, others open their session', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      renderWith(<HandoffLineageChain launchTarget="codex-acp" onClientError={() => undefined} sessionId="b" />);
      assert.isNull(screen.queryByRole('button', { name: 'Beta' }));
      assert.isNotNull(screen.getByText('Beta'));
      assert.isNotNull(screen.getByText('+1 more Handoff target'));
      assert.isNotNull(screen.getByText('Unavailable session').closest('.Mui-disabled') ?? null);
      fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.lengthOf(opened(), 1);
        }),
      );
      assert.deepStrictEqual(opened()[0].properties, { direction: 'from', surface: 'chain' });
    }),
  );

  it.effect('renders nothing for a session without lineage', () =>
    Effect.sync(() => {
      renderWith(<HandoffLineageChain launchTarget="codex-acp" onClientError={() => undefined} sessionId="nobody" />);
      assert.isNull(screen.queryByRole('navigation'));
    }),
  );
});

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

  it.effect('the marker link follows the target of its own document, an unavailable one as plain text', () =>
    Effect.sync(() => {
      renderWith(
        <HandoffMarkerLink document="doc" launchTarget="codex-acp" onClientError={() => undefined} sessionId="c" />,
      );
      assert.isNotNull(screen.getByText('Unavailable session'));
      cleanup();
      renderWith(
        <HandoffMarkerLink document="doc" launchTarget="codex-acp" onClientError={() => undefined} sessionId="a" />,
      );
      assert.isNotNull(screen.getByRole('button', { name: 'Beta' }));
      cleanup();
      renderWith(
        <HandoffMarkerLink
          document="doc"
          launchTarget="codex-acp"
          onClientError={() => undefined}
          sessionId="nobody"
        />,
      );
      assert.isNull(screen.queryByRole('button'));
      cleanup();
      // A marker whose document produced no target links nothing; the same session id on another agent is another session.
      renderWith(
        <HandoffMarkerLink
          document="other doc"
          launchTarget="codex-acp"
          onClientError={() => undefined}
          sessionId="a"
        />,
      );
      assert.isNull(screen.queryByRole('button'));
      cleanup();
      renderWith(
        <HandoffMarkerLink
          document="doc"
          launchTarget="claude-agent-acp"
          onClientError={() => undefined}
          sessionId="a"
        />,
      );
      assert.isNull(screen.queryByRole('button'));
    }),
  );
});
