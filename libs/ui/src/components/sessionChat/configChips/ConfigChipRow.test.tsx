// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import type { NormalizedConfigOption } from '@lib/orchestration/harness/acpSessionBootstrap';
import type { AgentLaunchTarget } from '@lib/orchestration/harness/agentLaunchTarget';
import type { ConfigValueDiff } from '@lib/orchestration/harness/sessionConfiguration';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { afterEach } from 'vitest';

import { userSettingsDocumentAtom } from '../../../atoms/userSettings/userSettingsDocument.atoms.ts';
import { ConfigChipRow } from './ConfigChipRow.tsx';
import type { SessionAgentChipProps } from './SessionAgentChip.tsx';

afterEach(cleanup);

const select = (id: string, currentValue: string, choices: readonly string[]): NormalizedConfigOption => ({
  choices: choices.map(choice => ({ id: choice, name: choice })),
  currentValue,
  id,
  name: id,
  type: 'select',
});

const configOptions: readonly NormalizedConfigOption[] = [
  { currentValue: false, id: 'fast-mode', name: 'Fast mode', type: 'boolean' },
  select('mode', 'default', ['default', 'plan']),
  select('model', 'sonnet', ['sonnet', 'opus']),
  select('effort', 'high', ['low', 'high']),
];

const mount = (
  overrides: {
    readonly agent?: Partial<SessionAgentChipProps>;
    readonly configDisabled?: boolean;
    readonly configOptions?: readonly NormalizedConfigOption[];
    readonly settings?: Record<string, unknown>;
    readonly unavailableModelIds?: readonly string[];
  } = {},
) => {
  const registry = AtomRegistry.make();
  registry.set(userSettingsDocumentAtom, AsyncResult.success(overrides.settings ?? {}));
  const changes: ConfigValueDiff[] = [];
  const agentChanges: AgentLaunchTarget[] = [];
  render(
    <RegistryContext.Provider value={registry}>
      <ConfigChipRow
        agent={{
          disabled: false,
          interactive: true,
          onChange: target => agentChanges.push(target),
          selectableLaunchTargets: ['codex-acp', 'claude-agent-acp'],
          usableLaunchTargets: ['codex-acp', 'claude-agent-acp'],
          value: 'codex-acp',
          ...overrides.agent,
        }}
        configDisabled={overrides.configDisabled ?? false}
        configOptions={overrides.configOptions ?? configOptions}
        onConfigChange={diff => changes.push(diff)}
        unavailableModelIds={overrides.unavailableModelIds}
      />
    </RegistryContext.Provider>,
  );
  return { agentChanges, changes };
};

const chip = (index: number) => screen.getAllByRole<HTMLButtonElement>('button')[index];

describe('ConfigChipRow', () => {
  it('renders agent, model/effort and access chips in order, with other options inside the picker', () => {
    mount();
    const order = Array.from(document.querySelectorAll('button, input')).map(el => el.tagName);
    assert.deepStrictEqual(order, ['BUTTON', 'BUTTON', 'BUTTON']);
    assert.include(chip(0).textContent, 'Codex');
    assert.include(chip(1).textContent, 'sonnet');
    assert.include(chip(1).textContent, 'high');
    assert.include(chip(2).textContent, 'default');
  });

  it('reports an Options row change as a Config change diff', () => {
    const { changes } = mount();
    fireEvent.click(chip(1));
    fireEvent.click(screen.getByRole('switch', { name: 'Fast mode' }));
    assert.deepStrictEqual(changes, [{ configId: 'fast-mode', type: 'boolean', value: true }]);
  });

  it('reports the chosen launch target from the agent chip menu', () => {
    const { agentChanges } = mount();
    fireEvent.click(chip(0));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Claude/ }));
    assert.deepStrictEqual(agentChanges, ['claude-agent-acp']);
  });

  it('configDisabled disables config controls but not the agent chip', () => {
    mount({ configDisabled: true });
    assert.isFalse(chip(0).disabled);
    assert.isTrue(chip(1).disabled);
    assert.isTrue(chip(2).disabled);
  });

  it('agent disabled disables the agent chip but not config controls', () => {
    mount({ agent: { disabled: true } });
    assert.isTrue(chip(0).disabled);
    assert.isFalse(chip(1).disabled);
  });

  describe('model picker prefs', () => {
    const models = ['m1', 'm2', 'm3'];
    const modelOptions = (current: string): readonly NormalizedConfigOption[] => [select('model', current, models)];
    const menuModels = () => screen.getAllByRole('option').map(item => item.textContent);

    it('hides Hidden models and applies Model order for the launch target', () => {
      mount({
        configOptions: modelOptions('m1'),
        settings: { hiddenModels: { 'codex-acp': ['m2'] }, modelOrder: { 'codex-acp': ['m3'] } },
      });
      fireEvent.click(chip(1));
      assert.deepStrictEqual(menuModels(), ['m3', 'm1']);
    });

    it('keeps a hidden current model in the menu, selected', () => {
      mount({
        configOptions: modelOptions('m2'),
        settings: { hiddenModels: { 'codex-acp': ['m1', 'm2'] } },
      });
      assert.include(chip(1).textContent, 'm2');
      fireEvent.click(chip(1));
      assert.deepStrictEqual(menuModels(), ['m2', 'm3']);
    });

    it('lists every model when all are hidden', () => {
      mount({
        configOptions: modelOptions('m2'),
        settings: { hiddenModels: { 'codex-acp': ['m1', 'm2', 'm3'] } },
      });
      fireEvent.click(chip(1));
      assert.deepStrictEqual(menuModels(), models);
    });

    it('ignores prefs of other launch targets', () => {
      mount({ configOptions: modelOptions('m1'), settings: { hiddenModels: { 'claude-agent-acp': ['m2'] } } });
      fireEvent.click(chip(1));
      assert.deepStrictEqual(menuModels(), models);
    });
  });

  describe('recommended marker', () => {
    const recommendedSelect = (id: string, current: string, choices: readonly string[], recommendedValue?: string) =>
      ({
        ...select(id, current, choices),
        ...(recommendedValue === undefined ? {} : { recommendedValue }),
      }) as NormalizedConfigOption;
    const markedRows = () =>
      screen
        .getAllByRole('option')
        .filter(item => item.textContent.includes('Recommended'))
        .map(item => item.textContent.replace('Recommended', ''));

    it('marks the recommended model and effort rows', () => {
      mount({
        configOptions: [
          recommendedSelect('model', 'sonnet', ['sonnet', 'opus'], 'opus'),
          recommendedSelect('effort', 'low', ['low', 'high'], 'high'),
        ],
      });
      fireEvent.click(chip(1));
      assert.deepStrictEqual(markedRows(), ['opus', 'high']);
    });

    it('shows no marker without a recommendation', () => {
      mount();
      fireEvent.click(chip(1));
      assert.deepStrictEqual(markedRows(), []);
    });
  });

  describe('model picker popover', () => {
    const models = ['m1', 'm2', 'm3'];
    const modelOptions = (current: string): readonly NormalizedConfigOption[] => [select('model', current, models)];
    const menuModels = () => screen.getAllByRole('option').map(item => item.textContent);

    it('reveals Hidden models under Show more and re-hides them', () => {
      mount({ configOptions: modelOptions('m1'), settings: { hiddenModels: { 'codex-acp': ['m2'] } } });
      fireEvent.click(chip(1));
      assert.deepStrictEqual(menuModels(), ['m1', 'm3']);
      fireEvent.click(screen.getByRole('button', { name: 'Show more (1)' }));
      assert.deepStrictEqual(menuModels(), ['m1', 'm3', 'm2']);
      fireEvent.click(screen.getByRole('button', { name: 'Hide more' }));
      assert.deepStrictEqual(menuModels(), ['m1', 'm3']);
    });

    it('search matches Hidden models after unhidden ones', () => {
      mount({ configOptions: modelOptions('m1'), settings: { hiddenModels: { 'codex-acp': ['m2'] } } });
      fireEvent.click(chip(1));
      fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'm' } });
      assert.deepStrictEqual(menuModels(), ['m1', 'm3', 'm2']);
    });

    it('describes the hovered model, and falls back to the selected one when the row unmounts', () => {
      const described = [
        { description: 'first', id: 'm1', name: 'm1' },
        { description: 'second', id: 'm2', name: 'm2' },
      ];
      mount({
        configOptions: [
          {
            choices: described,
            currentValue: 'm1',
            id: 'model',
            name: 'model',
            type: 'select',
          },
        ],
      });
      fireEvent.click(chip(1));
      assert.isNotNull(screen.queryByText('first'));
      fireEvent.mouseEnter(screen.getByRole('option', { name: 'm2' }));
      assert.isNotNull(screen.queryByText('second'));
      fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'm1' } });
      assert.isNull(screen.queryByText('second'));
      assert.isNotNull(screen.queryByText('first'));
    });

    it('lists a boolean ultracode option only on the Ultracode row', () => {
      mount({
        agent: { value: 'claude-agent-acp' },
        configOptions: [
          select('model', 'opus', ['opus']),
          { currentValue: false, id: 'ultracode', name: 'Ultracode', type: 'boolean' },
        ],
      });
      fireEvent.click(chip(1));
      assert.lengthOf(screen.getAllByRole('switch', { name: 'Ultracode' }), 1);
    });

    it('sets the picked model', () => {
      const { changes } = mount({ configOptions: modelOptions('m1') });
      fireEvent.click(chip(1));
      fireEvent.click(screen.getByRole('option', { name: 'm2' }));
      assert.deepStrictEqual(changes, [{ configId: 'model', type: 'select', value: 'm2' }]);
    });

    it('lists Codex ultra as a normal Reasoning choice, with no Ultracode row', () => {
      const { changes } = mount({
        configOptions: [select('model', 'gpt', ['gpt']), select('reasoning_effort', 'high', ['high', 'ultra'])],
      });
      fireEvent.click(chip(1));
      assert.isNull(screen.queryByLabelText('Ultracode'));
      fireEvent.click(screen.getByRole('option', { name: 'ultra' }));
      assert.deepStrictEqual(changes, [{ configId: 'reasoning_effort', type: 'select', value: 'ultra' }]);
    });

    it('lists Antigravity thought_level as Reasoning and sends the original wire id', () => {
      const { changes } = mount({
        agent: { value: 'antigravity-acp' },
        configOptions: [select('model', 'gemini', ['gemini']), select('thought_level', 'low', ['low', 'high'])],
      });
      fireEvent.click(chip(1));
      const reasoning = within(screen.getByRole('listbox', { name: 'Reasoning' }));
      fireEvent.click(reasoning.getByRole('option', { name: 'high' }));
      assert.deepStrictEqual(changes, [{ configId: 'thought_level', type: 'select', value: 'high' }]);
    });

    it('shows a disabled Ultracode row for Claude without an ultracode option', () => {
      mount({ agent: { value: 'claude-agent-acp' }, configOptions: [select('model', 'opus', ['opus'])] });
      fireEvent.click(chip(1));
      assert.isTrue(screen.getByRole('switch', { name: 'Ultracode' }).hasAttribute('data-disabled'));
    });

    it('always shows Plan and Fast, disabled when the session does not report them', () => {
      mount({ agent: { value: 'codex-acp' }, configOptions: [select('model', 'gpt', ['gpt'])] });
      fireEvent.click(chip(1));
      assert.isTrue(screen.getByRole('switch', { name: 'Plan' }).hasAttribute('data-disabled'));
      assert.isTrue(screen.getByRole('switch', { name: 'Fast mode' }).hasAttribute('data-disabled'));
    });

    it('toggles Codex Speed using its select values', () => {
      const { changes } = mount({
        agent: { value: 'codex-acp' },
        configOptions: [
          select('model', 'gpt', ['gpt']),
          { ...select('fast-mode', 'off', ['off', 'fast']), name: 'Speed' },
        ],
      });
      fireEvent.click(chip(1));
      fireEvent.click(screen.getByRole('switch', { name: 'Fast mode' }));
      assert.deepStrictEqual(changes, [{ configId: 'fast-mode', type: 'select', value: 'fast' }]);
    });

    for (const choices of [[], ['fast']]) {
      it(`disables Fast mode with ${choices.length} choices`, () => {
        mount({ configOptions: [select('model', 'gpt', ['gpt']), select('fast-mode', 'fast', choices)] });
        fireEvent.click(chip(1));
        assert.isTrue(screen.getByRole('switch', { name: 'Fast mode' }).hasAttribute('data-disabled'));
      });
    }

    it('uses a select for expanded Speed choices', () => {
      mount({
        configOptions: [
          select('model', 'gpt', ['gpt']),
          { ...select('fast-mode', 'off', ['off', 'fast', 'faster']), name: 'Speed' },
        ],
      });
      fireEvent.click(chip(1));
      assert.isNotNull(screen.getByRole('combobox', { name: 'Speed' }));
    });

    it('falls back to a dropdown when collaboration_mode has more than default|plan', () => {
      mount({
        agent: { value: 'codex-acp' },
        configOptions: [
          select('model', 'gpt', ['gpt']),
          select('collaboration_mode', 'default', ['default', 'plan', 'review']),
        ],
      });
      fireEvent.click(chip(1));
      assert.isNull(screen.queryByRole('checkbox', { name: 'Plan' }));
      assert.isNotNull(screen.getByLabelText('collaboration_mode'));
    });

    it('renders the Plan toggle for collaboration_mode', () => {
      const { changes } = mount({
        configOptions: [select('model', 'gpt', ['gpt']), select('collaboration_mode', 'default', ['default', 'plan'])],
      });
      fireEvent.click(chip(1));
      fireEvent.click(screen.getByRole('switch', { name: 'Plan' }));
      assert.deepStrictEqual(changes, [{ configId: 'collaboration_mode', type: 'select', value: 'plan' }]);
    });

    it('moves between model rows with the arrow keys, and unavailable rows stay focusable', () => {
      const { changes } = mount({
        configOptions: modelOptions('m1'),
        settings: {},
        unavailableModelIds: ['m2'],
      });
      fireEvent.click(chip(1));
      const search = screen.getByLabelText('Search models');
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      const [first, second] = screen.getAllByRole('option');
      assert.strictEqual(document.activeElement, first);
      fireEvent.keyDown(first, { key: 'ArrowDown' });
      assert.strictEqual(document.activeElement, second);
      assert.strictEqual(second.getAttribute('aria-disabled'), 'true');
      fireEvent.keyDown(second, { key: 'Enter' });
      assert.deepStrictEqual(changes, []);
      fireEvent.keyDown(second, { key: 'ArrowUp' });
      fireEvent.keyDown(first, { key: 'ArrowUp' });
      assert.strictEqual(document.activeElement, search);
      fireEvent.keyDown(search, { key: 'ArrowDown' });
      fireEvent.keyDown(first, { key: 'Enter' });
      assert.deepStrictEqual(changes, [{ configId: 'model', type: 'select', value: 'm1' }]);
    });
  });
});
