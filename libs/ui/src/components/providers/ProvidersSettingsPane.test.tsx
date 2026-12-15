// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import { ThemeProvider } from '@mui/material/styles';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import type { Atom } from 'effect/reactivity';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { providerViewsAtom } from '../../atoms/boundHarnessAtoms.ts';
import type { ProviderView } from '../../host/providerView.ts';
import { theme } from '../../theme/themes.ts';
import { ProvidersSettingsPane } from './ProvidersSettingsPane.tsx';

const calls = vi.hoisted(() => ({ list: [] as string[] }));

// The bound atoms need a Host runtime; swap in recording writables.
vi.mock('../../atoms/boundHarnessAtoms.ts', async () => {
  const { Atom: A } = await import('effect/reactivity');
  const recorder = (name: string) => (id: string) =>
    A.writable(
      () => undefined,
      () => {
        calls.list.push(`${name}:${id}`);
      },
    );
  const noop = () =>
    A.writable(
      () => undefined,
      () => undefined,
    );
  return {
    checkLatestAtomFn: recorder('checkLatest'),
    downloadAtomFn: recorder('download'),
    installAtomFn: recorder('install'),
    providerViewsAtom: A.make<readonly ProviderView[]>([]),
    recheckAtomFn: recorder('recheck'),
    refreshProviderAtomFn: noop(),
    removeAtomFn: recorder('remove'),
    setProviderEnabledAtomFn: (id: string) =>
      A.writable(
        () => undefined,
        (_ctx, arg: { enabled: boolean }) => {
          calls.list.push(`${arg.enabled ? 'enable' : 'disable'}:${id}`);
        },
      ),
    showProvidersOnStartupAtom: A.make(true),
    signInAntigravityAtomFn: noop(),
  };
});

// The Models and Skills sections have their own tests.
vi.mock('./ProviderModelsSection.tsx', () => ({ ProviderModelsSection: () => null }));
vi.mock('./ProviderSkillsSection.tsx', () => ({ ProviderSkillsSection: () => null }));

afterEach(() => {
  cleanup();
  calls.list.length = 0;
});

const view = (overrides: Partial<ProviderView> = {}): ProviderView => ({
  auth: 'SignedIn',
  cli: { _tag: 'Found', path: '/usr/bin/claude' },
  enabled: true,
  harnessError: undefined,
  id: 'claude-agent-acp',
  liveSessions: 0,
  runtime: undefined,
  ...overrides,
});

const mount = (providers: readonly ProviderView[]) => {
  const registry = AtomRegistry.make();
  registry.set(providerViewsAtom as unknown as Atom.Writable<readonly ProviderView[]>, providers);
  render(
    <RegistryContext.Provider value={registry}>
      <ThemeProvider theme={theme}>
        <ProvidersSettingsPane />
      </ThemeProvider>
    </RegistryContext.Provider>,
  );
};

describe('ProvidersSettingsPane', () => {
  it('the Show Providers on startup checkbox is labelled', () => {
    mount([view()]);
    assert.isNotNull(screen.queryByRole('checkbox', { name: 'Show Providers on startup' }));
  });

  it('clicking the Show Providers on startup text toggles the checkbox', () => {
    mount([view()]);
    const box = screen.getByRole('checkbox', { name: 'Show Providers on startup' });
    assert.strictEqual(box.getAttribute('aria-checked'), 'true');
    fireEvent.click(screen.getByText('Show Providers on startup'));
    assert.strictEqual(box.getAttribute('aria-checked'), 'false');
  });

  it('disabling a provider with live sessions asks first; Cancel does nothing', () => {
    mount([view({ liveSessions: 2 })]);
    fireEvent.click(screen.getByRole('switch', { name: 'Enable Claude' }));
    assert.isNotNull(screen.queryByText(/This will close 2 open sessions in this window/));
    assert.deepStrictEqual(calls.list, []);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.deepStrictEqual(calls.list, []);
  });

  it.effect('Continue performs the disruptive action and closes the dialog', () =>
    Effect.gen(function* () {
      mount([view({ liveSessions: 1 })]);
      fireEvent.click(screen.getByRole('switch', { name: 'Enable Claude' }));
      assert.isNotNull(screen.queryByText(/This will close 1 open session in this window/));
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      assert.deepStrictEqual(calls.list, ['disable:claude-agent-acp']);
      yield* Effect.promise(() =>
        waitFor(() => {
          assert.isNull(screen.queryByText(/This will close/));
        }),
      );
    }),
  );

  it('acts at once when no session is live', () => {
    mount([view()]);
    fireEvent.click(screen.getByRole('switch', { name: 'Enable Claude' }));
    assert.isNull(screen.queryByText(/This will close/));
    assert.deepStrictEqual(calls.list, ['disable:claude-agent-acp']);
  });

  it('rail rows are focusable buttons; selecting one does not toggle its switch and marks it current', () => {
    mount([view(), view({ id: 'codex-acp' })]);
    const codex = screen.getByRole('button', { name: /Codex/ });
    assert.strictEqual(codex.tagName, 'BUTTON');
    assert.isFalse(codex.hasAttribute('aria-current'));
    codex.focus();
    assert.strictEqual(document.activeElement, codex);
    fireEvent.click(codex);
    assert.strictEqual(codex.getAttribute('aria-current'), 'true');
    assert.deepStrictEqual(calls.list, []);
  });

  it('a switch inside a row does not select the row', () => {
    mount([view(), view({ id: 'codex-acp' })]);
    fireEvent.click(screen.getByRole('switch', { name: 'Enable Codex' }));
    const current = screen.getByRole('button', { current: true });
    assert.include(current.textContent, 'Claude');
    assert.deepStrictEqual(calls.list, ['disable:codex-acp']);
  });
});
