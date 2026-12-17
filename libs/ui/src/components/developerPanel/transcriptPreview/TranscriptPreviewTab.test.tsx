// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { backendHarnessSnapshotAtom, selectedAtom } from '../../../atoms/backendState.atoms.ts';
import { mockHostLayer } from '../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../createHostRuntime.ts';
import type { ChatItem, ToolKind } from '../../../host/sessionUpdateReducer.ts';
import type { SubagentStatus } from '../../../host/subagent.ts';
import { subagentStatus } from '../../../host/subagent.ts';
import { bindHostRuntime } from '../../../hostRuntime.ts';
import { showcaseItems, showcaseSubagents } from './transcriptPreviewFixtures.ts';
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

// Fails to compile when a Tool kind / Subagent status is added without a fixture decision here.
const TOOL_KINDS: Record<ToolKind, true> = {
  delete: true,
  edit: true,
  execute: true,
  fetch: true,
  move: true,
  other: true,
  read: true,
  search: true,
  switch_mode: true,
  think: true,
};
const SUBAGENT_STATUSES: Record<SubagentStatus, true> = {
  cancelled: true,
  failed: true,
  finished: true,
  needs_input: true,
  running: true,
  unknown: true,
};

it('the showcase fixture covers every Tool kind, Tool and Plan status, and Subagent status', () => {
  const items = showcaseItems();
  const tools = items.filter(item => item.kind === 'tool_call');
  assert.deepStrictEqual(
    new Set(tools.flatMap(tool => (tool.toolKind === undefined ? [] : [tool.toolKind]))),
    new Set(Object.keys(TOOL_KINDS)),
  );
  for (const status of ['cancelled', 'completed', 'failed', 'in_progress', 'pending', 'unknown']) {
    assert.isTrue(
      tools.some(tool => tool.status === status),
      `tool status ${status}`,
    );
  }
  const entries = items.flatMap(item => (item.kind === 'plan' ? item.entries : []));
  for (const status of ['cancelled', 'completed', 'failed', 'in_progress', 'pending', undefined]) {
    assert.isTrue(
      entries.some(entry => entry.status === status),
      `plan status ${String(status)}`,
    );
  }
  assert.isTrue(tools.some(tool => tool.toolKind === undefined));
  assert.deepStrictEqual(
    new Set(Object.values(showcaseSubagents()).map(subagentStatus)),
    new Set(Object.keys(SUBAGENT_STATUSES)),
  );
});

it.effect('action controls are inert: no click reaches a handler, while disclosure toggles still work', () =>
  Effect.gen(function* () {
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    act(() => {
      screen.getByRole('button', { name: 'Empty: activation failed' }).click();
    });
    const retry = yield* Effect.promise(() => screen.findByRole('button', { name: 'Retry' }));
    const reached = vi.fn();
    document.body.addEventListener('click', reached);
    act(() => {
      retry.click();
    });
    document.body.removeEventListener('click', reached);
    assert.strictEqual(reached.mock.calls.length, 0);
    act(() => {
      screen.getByRole('button', { name: 'Showcase' }).click();
    });
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    const collapsed = screen
      .getAllByTestId('chat-transcript-scroll')[0]
      ?.querySelectorAll<HTMLElement>('button[aria-expanded="false"]');
    assert.isAbove(collapsed?.length ?? 0, 0);
    expandRegions();
    assert.isAbove(
      screen.getAllByTestId('chat-transcript-scroll')[0]?.querySelectorAll('button[aria-expanded="true"]').length ?? 0,
      0,
    );
  }),
);
