// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, it } from '@effect/vitest';
import type { ChatItem, ToolKind } from '@lib/orchestration/harness/sessionUpdateReducer';
import type { SubagentStatus } from '@lib/orchestration/harness/subagent';
import { subagentStatus } from '@lib/orchestration/harness/subagent';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { backendHarnessSnapshotAtom, selectedAtom } from '../../../../atoms/backendState.atoms.ts';
import { mockHostLayer } from '../../../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../../../createHostRuntime.ts';
import { bindHostRuntime } from '../../../../hostRuntime.ts';
import { showcaseItems, showcaseSubagents } from './transcriptPreviewFixtures.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { blockHostActions } = await import('./blockHostActions.ts');
const { EmptyStatesPreview, TranscriptPreview } = await import('./TranscriptPreview.tsx');
const { PREVIEW_SCENARIOS } = await import('./transcriptPreviewScenarios.ts');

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

const scenarioOf = (id: (typeof PREVIEW_SCENARIOS)[number]['id']) => {
  const found = PREVIEW_SCENARIOS.find(candidate => candidate.id === id);
  assert.isDefined(found);
  return found;
};

const mount = (id: (typeof PREVIEW_SCENARIOS)[number]['id'] = 'showcase') => {
  const outer = AtomRegistry.make();
  const view = render(
    <RegistryContext.Provider value={outer}>
      <TranscriptPreview scenario={scenarioOf(id)} />
    </RegistryContext.Provider>,
  );
  return { outer, view };
};

const mountEmpty = () => {
  const outer = AtomRegistry.make();
  const view = render(
    <RegistryContext.Provider value={outer}>
      <EmptyStatesPreview />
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

it.effect('the Markdown sample lives in its own story, not in the Showcase', () =>
  Effect.gen(function* () {
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    assert.isNull(screen.queryByText('Markdown sample'));
    cleanup();
    mount('markdown');
    yield* Effect.promise(() => screen.findByText('Markdown sample'));
    assert.isNull(screen.queryByText('Here are two images.'));
  }),
);

it.effect('the Empty states story shows every empty state at once', () =>
  Effect.gen(function* () {
    mountEmpty();
    yield* Effect.promise(() => screen.findByText('Activating session…'));
    assert.isNull(screen.queryByText('Here are two images.'));
    assert.deepStrictEqual(
      screen.getAllByRole('region').map(region => region.getAttribute('aria-label')),
      ['Connected', 'Starting', 'Activating', 'Inactive', 'Activation failed'],
    );
    assert.isNotNull(screen.getByRole('button', { name: 'Retry' }));
    assert.isNull(screen.queryByRole('toolbar', { name: 'Step through the transcript' }));
  }),
);

const stepLabel = () => screen.getByTestId('transcript-preview-step').textContent;

it.effect('step controls reveal the transcript one Chat item at a time', () =>
  Effect.gen(function* () {
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    const total = showcaseItems().length;
    assert.strictEqual(stepLabel(), `Item ${String(total)} of ${String(total)}`);
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled);
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'End' }).disabled);
    act(() => {
      screen.getByRole('button', { name: 'Start' }).click();
    });
    assert.strictEqual(stepLabel(), `Item 1 of ${String(total)}`);
    assert.isNull(screen.queryByText('Here are two images.'));
    assert.isNull(screen.queryByText('Handoff target'));
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Previous' }).disabled);
    assert.isTrue(screen.getByRole<HTMLButtonElement>('button', { name: 'Start' }).disabled);
    act(() => {
      screen.getByRole('button', { name: 'Next' }).click();
    });
    assert.strictEqual(stepLabel(), `Item 2 of ${String(total)}`);
    act(() => {
      screen.getByRole('button', { name: 'End' }).click();
    });
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    assert.isAbove(screen.getAllByText('Handoff target').length, 0);
    act(() => {
      screen.getByRole('button', { name: 'Previous' }).click();
    });
    assert.strictEqual(stepLabel(), `Item ${String(total - 1)} of ${String(total)}`);
  }),
);

it.effect('the Turn in flight story shows the live region with a running clock, unlike a finished turn', () =>
  Effect.gen(function* () {
    mount('in-flight');
    yield* Effect.promise(() => screen.findByText(/^Working for \d+s$/));
    assert.isNull(screen.queryByText(/^Worked for/));
    act(() => {
      screen.getByText(/^Working for \d+s$/).click();
    });
    // The live thought is collapsed to its own text; opening it retitles the line "Thinking".
    const thought = yield* Effect.promise(() => screen.findByText(/^The build reads a file/));
    act(() => {
      thought.click();
    });
    yield* Effect.promise(() => screen.findByText('Thinking'));
  }),
);

it.effect('never touches the outer registry', () =>
  Effect.gen(function* () {
    const { outer, view } = mount('permission');
    const before = outer.get(backendHarnessSnapshotAtom('codex-acp'));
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
  for (const kind of Object.keys(TOOL_KINDS)) {
    for (const status of ['pending', 'in_progress', 'completed', 'failed']) {
      assert.isTrue(
        tools.some(tool => tool.toolKind === kind && tool.status === status),
        `${kind}: ${status}`,
      );
    }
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
    mountEmpty();
    const retry = yield* Effect.promise(() => screen.findByRole('button', { name: 'Retry' }));
    const reached = vi.fn();
    document.body.addEventListener('click', reached);
    act(() => {
      retry.click();
    });
    document.body.removeEventListener('click', reached);
    assert.strictEqual(reached.mock.calls.length, 0);
    cleanup();
    mount();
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

it('states in the UI that the preview is read-only', () => {
  mount();
  assert.include(screen.getByTestId('transcript-preview-note').textContent, 'Read-only preview');
});

/** Runs `blockHostActions` the way React's capture phase does, on a hand-built DOM, and reports whether it blocked. */
const blocks = (html: string, targetSelector: string, event: { key?: string; type?: string } = {}): boolean => {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = html;
  document.body.append(wrapper);
  const target = wrapper.querySelector(targetSelector);
  assert.isNotNull(target);
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  blockHostActions({
    currentTarget: wrapper,
    preventDefault,
    stopPropagation,
    target,
    type: 'click',
    ...event,
  } as never);
  wrapper.remove();
  assert.strictEqual(preventDefault.mock.calls.length, stopPropagation.mock.calls.length);
  return preventDefault.mock.calls.length > 0;
};

it('blockHostActions allows plain disclosure toggles and the toolbar, and blocks everything else', () => {
  assert.isFalse(blocks('<button aria-expanded="false"><span id="t">Work</span></button>', '#t'));
  assert.isFalse(blocks('<div role="toolbar"><button id="t">Showcase</button></div>', '#t'));
  assert.isFalse(blocks('<p id="t">text</p>', '#t'));
  assert.isTrue(blocks('<button id="t">Retry</button>', '#t'));
  assert.isTrue(blocks('<a id="t" href="https://example.com">link</a>', '#t'));
  assert.isTrue(blocks('<a id="t" href="/x" aria-expanded="false">link</a>', '#t'));
  assert.isTrue(blocks('<button id="t" aria-expanded="false" aria-haspopup="menu">Menu</button>', '#t'));
});

it('blockHostActions blocks an action nested in, or around, a disclosure toggle', () => {
  assert.isTrue(blocks('<button aria-expanded="true"><a id="t" href="/x">open</a></button>', '#t'));
  assert.isTrue(blocks('<button aria-expanded="true"><span role="button" id="t">Copy</span></button>', '#t'));
  assert.isTrue(blocks('<button aria-expanded="true"><span tabindex="0" id="t">Act</span></button>', '#t'));
  assert.isTrue(blocks('<div role="button"><button aria-expanded="true" id="t">Work</button></div>', '#t'));
  assert.isTrue(blocks('<a href="/x"><button aria-expanded="true" id="t">Work</button></a>', '#t'));
});

it('blockHostActions blocks Enter and Space on a link or action, but not on disclosures, the toolbar or other keys', () => {
  const enter = { key: 'Enter', type: 'keydown' };
  const space = { key: ' ', type: 'keydown' };
  assert.isTrue(blocks('<span id="t" role="link" tabindex="0">open</span>', '#t', enter));
  assert.isTrue(blocks('<a id="t" href="/x">open</a>', '#t', enter));
  assert.isTrue(blocks('<button id="t">Retry</button>', '#t', space));
  assert.isTrue(
    blocks('<button aria-expanded="true"><span id="t" role="link" tabindex="0">x</span></button>', '#t', enter),
  );
  assert.isFalse(blocks('<button id="t" aria-expanded="false">Work</button>', '#t', enter));
  assert.isFalse(blocks('<button id="t" aria-expanded="false">Work</button>', '#t', space));
  assert.isFalse(blocks('<div role="toolbar"><button id="t">Next</button></div>', '#t', enter));
  assert.isFalse(blocks('<a id="t" href="/x">open</a>', '#t', { key: 'Tab', type: 'keydown' }));
});

it.effect('Enter on a rendered action control is swallowed before any handler, while a disclosure still toggles', () =>
  Effect.gen(function* () {
    mountEmpty();
    const retry = yield* Effect.promise(() => screen.findByRole('button', { name: 'Retry' }));
    const reached = vi.fn();
    document.body.addEventListener('keydown', reached);
    fireEvent.keyDown(retry, { key: 'Enter' });
    document.body.removeEventListener('keydown', reached);
    assert.strictEqual(reached.mock.calls.length, 0);
    cleanup();
    mount();
    yield* Effect.promise(() => screen.findByText('Here are two images.'));
    const toolbarButton = screen.getByRole('button', { name: 'Start' });
    document.body.addEventListener('keydown', reached);
    fireEvent.keyDown(toolbarButton, { key: 'Enter' });
    document.body.removeEventListener('keydown', reached);
    assert.strictEqual(reached.mock.calls.length, 1);
  }),
);
