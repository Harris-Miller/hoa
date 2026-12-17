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
const { HandoffLineageChain } = await import('./HandoffLineageChain.tsx');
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
      const marker = (
        markerId: string,
        sessionId: string,
        launchTarget: AgentLaunchTarget = 'codex-acp',
        isLast = false,
      ) => (
        <HandoffMarkerLink
          isLast={isLast}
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

  it.effect('a retry shares its marker: every target anchored to it is linked', () =>
    Effect.sync(() => {
      const retried = [
        { cwd: '/p', handoffTo: [ref('b', 'call-1'), ref('b3', 'call-1')], sessionId: 'a', title: 'Alpha' },
        { cwd: '/p', handoffFrom: ref('a'), sessionId: 'b', title: 'Beta' },
        { cwd: '/p', handoffFrom: ref('a'), sessionId: 'b3', title: 'Beta Three' },
      ];
      const registry = AtomRegistry.make();
      enableProviders(registry, ['codex-acp']);
      updateHarnessSnapshot(registry, 'codex-acp', snapshot => ({ ...snapshot, sessionHistory: retried }));
      render(
        <RegistryContext.Provider value={registry}>
          <ThemeProvider theme={theme}>
            <HandoffMarkerLink
              isLast={false}
              launchTarget="codex-acp"
              markerId="handoff:call-1"
              onClientError={() => undefined}
              sessionId="a"
            />
          </ThemeProvider>
        </RegistryContext.Provider>,
      );
      assert.isNotNull(screen.getByRole('button', { name: 'Beta' }));
      assert.isNotNull(screen.getByRole('button', { name: 'Beta Three' }));
    }),
  );

  it.effect('a record without anchors links its latest target on the last marker only', () =>
    Effect.sync(() => {
      const legacy = [
        { cwd: '/p', handoffTo: [ref('b'), ref('b3')], sessionId: 'a', title: 'Alpha' },
        { cwd: '/p', handoffFrom: ref('a'), sessionId: 'b', title: 'Beta' },
        { cwd: '/p', handoffFrom: ref('a'), sessionId: 'b3', title: 'Beta Three' },
      ];
      const mount = (isLast: boolean) => {
        const registry = AtomRegistry.make();
        enableProviders(registry, ['codex-acp']);
        updateHarnessSnapshot(registry, 'codex-acp', snapshot => ({ ...snapshot, sessionHistory: legacy }));
        render(
          <RegistryContext.Provider value={registry}>
            <ThemeProvider theme={theme}>
              <HandoffMarkerLink
                isLast={isLast}
                launchTarget="codex-acp"
                markerId="handoff:x"
                onClientError={() => undefined}
                sessionId="a"
              />
            </ThemeProvider>
          </RegistryContext.Provider>,
        );
      };
      mount(false);
      assert.isNull(screen.queryByRole('button'));
      cleanup();
      mount(true);
      assert.isNull(screen.queryByRole('button', { name: 'Beta' }));
      assert.isNotNull(screen.getByRole('button', { name: 'Beta Three' }));
    }),
  );
});

describe('header chain archived pills', () => {
  const withArchived = [
    { cwd: '/p', handoffTo: [ref('p')], sessionId: 's', title: 'Source' },
    {
      archived: true as const,
      cwd: '/p',
      handoffFrom: ref('s'),
      handoffTo: [ref('c')],
      sessionId: 'p',
      title: 'Old Parent',
    },
    { cwd: '/p', handoffFrom: ref('p'), sessionId: 'c', title: 'Child' },
  ];
  const mount = (sessionId: string) => {
    const registry = AtomRegistry.make();
    enableProviders(registry, ['codex-acp']);
    updateHarnessSnapshot(registry, 'codex-acp', snapshot => ({ ...snapshot, sessionHistory: withArchived }));
    render(
      <RegistryContext.Provider value={registry}>
        <ThemeProvider theme={theme}>
          <HandoffLineageChain launchTarget="codex-acp" onClientError={() => undefined} sessionId={sessionId} />
        </ThemeProvider>
      </RegistryContext.Provider>,
    );
  };

  it.effect('an archived ancestor remains identifiable and opens', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      mount('c');
      fireEvent.click(screen.getByRole('button', { name: 'Archived Old Parent' }));
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.lengthOf(opened(), 1);
        }),
      );
      assert.deepStrictEqual(opened()[0].properties, { direction: 'from', surface: 'chain' });
    }),
  );

  it.effect('the current archived session is marked current and is not clickable', () =>
    Effect.sync(() => {
      mount('p');
      assert.strictEqual(
        screen.getByRole('link', { name: 'Archived Old Parent' }).getAttribute('aria-current'),
        'page',
      );
      assert.isNull(screen.queryByRole('button', { name: 'Archived Old Parent' }));
      assert.isNotNull(screen.getByRole('button', { name: 'Child' }));
    }),
  );
});

describe('header chain', () => {
  const chain = (sessionId: string) => (
    <HandoffLineageChain launchTarget="codex-acp" onClientError={() => undefined} sessionId={sessionId} />
  );

  it.effect('a source offers its targets in a dropdown', () =>
    Effect.gen(function* () {
      renderWith(chain('a'));
      fireEvent.click(screen.getByRole('button', { name: 'Show continued sessions' }));
      assert.isNotNull(yield* Effect.promise(() => screen.findByRole('menuitem', { name: 'Beta' })));
      assert.isNotNull(screen.getByRole('menuitem', { name: 'Beta Three' }));
    }),
  );

  it.effect('a target shows its current breadcrumb and offers siblings in a dropdown', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      renderWith(chain('b3'));
      assert.isNotNull(screen.getByRole('button', { name: 'Alpha' }));
      assert.strictEqual(screen.getByRole('link', { name: 'Beta Three' }).getAttribute('aria-current'), 'page');
      fireEvent.click(screen.getByRole('button', { name: 'Show branches for Beta Three' }));
      const sibling = yield* Effect.promise(() => screen.findByRole('menuitem', { name: 'Beta' }));
      fireEvent.click(sibling);
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.lengthOf(opened(), 1);
        }),
      );
      assert.deepStrictEqual(opened()[0].properties, { direction: 'to', surface: 'chain' });
    }),
  );

  it.effect('a deleted target is a muted, unclickable chip; a click opens and counts', () =>
    Effect.gen(function* () {
      analytics.events.length = 0;
      renderWith(chain('c'));
      assert.isAbove(screen.getAllByText('Unavailable session').length, 0);
      fireEvent.click(screen.getByRole('button', { name: 'Beta' }));
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          assert.lengthOf(opened(), 1);
        }),
      );
      assert.deepStrictEqual(opened()[0].properties, { direction: 'from', surface: 'chain' });
    }),
  );
});
