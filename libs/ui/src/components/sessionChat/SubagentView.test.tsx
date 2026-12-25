// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import { agentLaunchTargetLabel } from '@lib/orchestration/harness/agentLaunchTarget';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { harness, session, subagent } from '@lib/orchestration/harness/harnessSnapshot.testing';
import type { NativeSubagentSnapshot, SubagentSnapshot } from '@lib/orchestration/harness/subagent';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Effect } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { CLAUDE, CODEX } from '../../atoms/fakeAgent.testing.ts';
import { mockHostLayer } from '../../atoms/mockHostLayer.testing.ts';
import { createHostRuntime } from '../../createHostRuntime.ts';
import { hubControlAtom, hubSessionModeAtom } from '../../host/hubControl.ts';
import type { CommandInput } from '../../host/hubControl.ts';
import { bindHostRuntime } from '../../hostRuntime.ts';

bindHostRuntime(createHostRuntime(mockHostLayer));
const { viewedSubagentAtom } = await import('../../atoms/backendState.atoms.ts');
const { SubagentView } = await import('./SubagentView.tsx');

afterEach(cleanup);

const renderView = (registry: AtomRegistry.AtomRegistry) => {
  registry.set(viewedSubagentAtom, { childId: 'c1', selectedLaunchTarget: CODEX, rootSessionId: 's1' });
  return render(
    <RegistryContext.Provider value={registry}>
      <SubagentView onClientError={() => undefined} />
    </RegistryContext.Provider>,
  );
};

const mount = (patch: Partial<NativeSubagentSnapshot>, extraItems: SubagentSnapshot['transcript']['items'] = []) => {
  const registry = AtomRegistry.make();
  const child = subagent('c1', 's1', {
    name: 'Reply alpha',
    transcript: {
      items: [...extraItems, { id: 'm1', kind: 'agent_message', text: 'alpha' }],
      cursors: new Map(),
      messageIndices: new Map(),
      toolCallIndices: new Map(),
    },
    ...patch,
  });
  updateHarnessSnapshot(registry, CODEX, () => harness([session('s1')], [child]));
  return renderView(registry);
};

const mountSpawned = (configuration: NormalizedConfigOption[]) => {
  const registry = AtomRegistry.make();
  const child: SubagentSnapshot = {
    ...subagent('c1', 's1', { name: 'Spawned' }),
    kind: 'spawned',
    launchTarget: CLAUDE,
  };
  updateHarnessSnapshot(registry, CODEX, () => harness([session('s1')], [child]));
  updateHarnessSnapshot(registry, CLAUDE, () => harness([session('c1', { configuration })]));
  return renderView(registry);
};

describe('SubagentView task', () => {
  it('renders the task as markdown before the transcript items', () => {
    const { container } = mount({ task: 'Reply with **alpha** only' });
    const task = screen.getByTestId('subagent-task');
    assert.strictEqual(task.querySelector('strong')?.textContent, 'alpha');
    const reply = screen.getByText('alpha', { selector: 'p' });
    assert.isTrue(container.contains(task));
    assert.strictEqual(task.compareDocumentPosition(reply), Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('renders no task row when the task is absent', () => {
    mount({});
    assert.isNull(screen.queryByTestId('subagent-task'));
  });

  it('renders no task row when the task is blank', () => {
    mount({ task: '  \n ' });
    assert.isNull(screen.queryByTestId('subagent-task'));
  });

  it('shows the task once when a load replays it as the first user message', () => {
    mount({ task: 'Do the thing' }, [{ id: 'u1', kind: 'user_message', text: 'Do the thing' }]);
    assert.lengthOf(screen.getAllByText('Do the thing'), 1);
  });

  it('keeps a user message that differs from the task', () => {
    mount({ task: 'Do the thing' }, [{ id: 'u1', kind: 'user_message', text: 'Do something else' }]);
    assert.lengthOf(screen.getAllByText('Do something else'), 1);
  });
});

describe('SubagentView dock', () => {
  it('shows the read-only note and Provider for a native child, with no model chip', () => {
    mount({});
    assert.isNotNull(screen.getByText('Subagent session — read-only.'));
    assert.isNotNull(screen.getByText(agentLaunchTargetLabel(CODEX)));
    assert.isNull(screen.queryByText('Opus'));
  });

  it('shows a spawned child Provider and disabled model and effort chip', () => {
    mountSpawned([
      {
        choices: [{ id: 'opus', name: 'Opus' }],
        currentValue: 'opus',
        id: 'model',
        name: 'Model',
        type: 'select',
      },
      {
        choices: [{ id: 'high', name: 'High' }],
        currentValue: 'high',
        id: 'effort',
        name: 'Effort',
        type: 'select',
      },
    ]);
    assert.isNotNull(screen.getByText(agentLaunchTargetLabel(CLAUDE)));
    assert.isNotNull(screen.getByText('High', { exact: false }));
    const chip = screen.getByRole<HTMLButtonElement>('button', { name: /Opus/ });
    assert.isTrue(chip.disabled);
  });

  it('renders no editor, attach or send controls', () => {
    mount({});
    assert.isNull(screen.queryByRole('textbox'));
    assert.isNull(screen.queryByRole('button', { name: 'Attach images' }));
    assert.isNull(screen.queryByRole('button', { name: 'Send' }));
  });
});

describe('SubagentView interaction replies', () => {
  it.live.each([CODEX, CLAUDE])('answers displayed requests on a spawned %s session', launchTarget =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const commands: CommandInput[] = [];
      registry.set(hubSessionModeAtom, true);
      registry.set(hubControlAtom, {
        command: command =>
          Effect.sync(() => {
            commands.push(command);
            return undefined;
          }),
        instance: Symbol('Hub'),
        patchSettings: () => Effect.succeed(undefined),
        select: () => Effect.void,
        subscribe: () => Effect.void,
        unsubscribe: () => Effect.void,
      });
      const permission = {
        id: 'displayed-permission',
        request: {
          options: [{ kind: 'allow_once' as const, name: 'Allow once', optionId: 'allow' }],
          sessionId: 'c1',
          toolCall: { toolCallId: 'approve' },
        },
        resolve: () => undefined,
        sessionId: 'c1',
      };
      const isForm = launchTarget === CODEX;
      const child: SubagentSnapshot = {
        ...subagent('c1', 's1', {
          pendingPermission: permission,
          pendingElicitation: {
            id: 'displayed-elicitation',
            request: isForm
              ? {
                  message: 'Confirm',
                  mode: 'form',
                  requestedSchema: { properties: {}, type: 'object' },
                  sessionId: 'c1',
                }
              : {
                  elicitationId: 'sign-in',
                  message: 'Sign in',
                  mode: 'url',
                  sessionId: 'c1',
                  url: 'https://example.com',
                },
            resolve: () => undefined,
            sessionId: 'c1',
          },
        }),
        kind: 'spawned',
        launchTarget,
      };
      updateHarnessSnapshot(registry, CODEX, () =>
        harness(launchTarget === CODEX ? [session('s1'), session('c1')] : [session('s1')], [child]),
      );
      if (launchTarget !== CODEX) updateHarnessSnapshot(registry, launchTarget, () => harness([session('c1')]));
      renderView(registry);
      fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
      fireEvent.click(screen.getByRole('button', { name: isForm ? 'Decline' : 'Done' }));
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.sameDeepMembers(commands, [
            {
              op: 'answerPermission',
              input: { interactionId: 'displayed-permission', launchTarget, optionId: 'allow', sessionId: 'c1' },
            },
            {
              op: 'answerElicitation',
              input: {
                interactionId: 'displayed-elicitation',
                launchTarget,
                response: isForm ? { action: 'decline' } : { action: 'accept', content: {} },
                sessionId: 'c1',
              },
            },
          ]);
        }),
      );
    }),
  );
});

describe('SubagentView breadcrumb (nested)', () => {
  const mountNested = () => {
    const registry = AtomRegistry.make();
    updateHarnessSnapshot(registry, CODEX, () =>
      harness([session('s1')], [subagent('c1', 's1', { name: 'Alpha' }), subagent('g1', 'c1', { name: 'Beta' })]),
    );
    registry.set(viewedSubagentAtom, { childId: 'g1', selectedLaunchTarget: CODEX, rootSessionId: 's1' });
    render(
      <RegistryContext.Provider value={registry}>
        <SubagentView onClientError={() => undefined} />
      </RegistryContext.Provider>,
    );
    return registry;
  };

  it('shows the path from the session to the viewed child; the last crumb is not a link', () => {
    mountNested();
    const nav = screen.getByRole('navigation', { name: 'Subagent path' });
    assert.deepStrictEqual(
      within(nav)
        .getAllByRole('button')
        .map(button => button.textContent),
      ['Chat', 'Alpha'],
    );
    assert.strictEqual(within(nav).getByText('Beta').getAttribute('aria-current'), 'page');
  });

  it('opens an ancestor from its crumb, and closes the view from the root crumb', () => {
    const registry = mountNested();
    const nav = screen.getByRole('navigation', { name: 'Subagent path' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Alpha' }));
    assert.strictEqual(registry.get(viewedSubagentAtom)?.childId, 'c1');
    const next = screen.getByRole('navigation', { name: 'Subagent path' });
    fireEvent.click(within(next).getByRole('button', { name: 'Chat' }));
    assert.isUndefined(registry.get(viewedSubagentAtom));
  });
});
