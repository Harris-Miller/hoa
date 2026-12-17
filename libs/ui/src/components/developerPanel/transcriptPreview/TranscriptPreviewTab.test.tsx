// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { backendHarnessSnapshotAtom, selectedAtom } from '../../../atoms/backendState.atoms.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import type { ChatItem } from '../../../host/sessionUpdateReducer.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { showcaseItems } from './transcriptPreviewFixtures.ts';
import { PREVIEW_SCENARIOS } from './transcriptPreviewScenarios.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { TranscriptPreviewTab } = await import('./TranscriptPreviewTab.tsx');

afterEach(cleanup);

// Fails to compile when a new Chat item kind is added without a fixture decision here.
const KINDS: Record<ChatItem['kind'], true> = {
  agent_message: true,
  agent_thought: true,
  elicitation_summary: true,
  inter_session_message: true,
  plan: true,
  request_error: true,
  session_failure: true,
  subagent: true,
  tool_call: true,
  user_message: true,
};

/** Expands every collapsed Work region (the first pass), as a developer would to inspect them. */
const expandRegions = () => {
  act(() => {
    for (const button of screen
      .getAllByTestId('chat-transcript-scroll')[0]
      ?.querySelectorAll<HTMLElement>('button[aria-expanded="false"]') ?? []) {
      button.click();
    }
  });
};

const mount = () => {
  const outer = AtomRegistry.make();
  const view = render(
    <RegistryContext.Provider value={outer}>
      <TranscriptPreviewTab />
    </RegistryContext.Provider>,
  );
  return { outer, view };
};

it('the showcase fixture holds every Chat item kind', () => {
  const kinds = new Set(showcaseItems().map(item => item.kind));
  assert.deepStrictEqual([...kinds].toSorted(), Object.keys(KINDS).toSorted());
});

it.effect('renders messages, tool calls, failures and handoff markers through ChatTranscript', () =>
  Effect.gen(function* () {
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    expandRegions();
    assert.lengthOf(screen.getAllByText(/session\/prompt failed/), 1);
    assert.lengthOf(screen.getAllByText('Connection interrupted'), 1);
    assert.lengthOf(screen.getAllByRole('button', { name: 'Handed off' }), 1);
    assert.lengthOf(screen.getAllByTestId('chat-transcript-scroll'), 1);
  }),
);

it.effect('switching scenarios swaps the transcript, including empty states', () =>
  Effect.gen(function* () {
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    const empty = PREVIEW_SCENARIOS.find(scenario => scenario.id === 'empty-activating');
    assert.isDefined(empty);
    act(() => {
      screen.getByRole('button', { name: empty?.label }).click();
    });
    yield* Effect.promise(() => screen.findByText('Activating session…'));
    assert.isNull(screen.queryByText('Here are two images.'));
  }),
);

it.effect('never touches the outer registry', () =>
  Effect.gen(function* () {
    const { outer, view } = mount();
    const before = outer.get(backendHarnessSnapshotAtom('codex-acp'));
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    act(() => {
      screen.getByRole('button', { name: 'Pending permission' }).click();
    });
    yield* Effect.promise(() => screen.findByText(/needs permission/));
    assert.strictEqual(outer.get(backendHarnessSnapshotAtom('codex-acp')), before);
    assert.isUndefined(outer.get(selectedAtom));
    view.unmount();
    assert.strictEqual(outer.get(backendHarnessSnapshotAtom('codex-acp')), before);
  }),
);
