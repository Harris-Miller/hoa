// @vitest-environment happy-dom
import { join } from 'node:path';

import { RegistryContext } from '@effect/atom-react';
import { assert, describe, it } from '@effect/vitest';
import type { ProviderView } from '@lib/orchestration/harness/providerView';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Effect } from 'effect';
import type { Atom } from 'effect/reactivity';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, vi } from 'vitest';

import { providerViewsAtom } from '../../atoms/boundHarnessAtoms.ts';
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
      <ProvidersSettingsPane />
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
  const NO_RUNTIME_CONTROLS = [/Download/, /Install/, /Remove/, /Check for latest/, /Update/];
  const assertNoRuntimeControls = () => {
    for (const name of NO_RUNTIME_CONTROLS) {
      assert.isNull(screen.queryByRole('button', { name }), String(name));
    }
  };

  it('Antigravity without the CLI shows install guidance and no runtime controls', () => {
    mount([view({ cli: { _tag: 'Missing' }, id: 'antigravity-acp' })]);
    assert.isNotNull(screen.queryByText(/was not found on your PATH/));
    assert.isNotNull(screen.queryByText('curl -fsSL https://antigravity.google/cli/install.sh | bash'));
    assert.isNotNull(screen.queryByText('irm https://antigravity.google/cli/install.ps1 | iex'));
    assert.isAbove(screen.queryAllByRole('button', { name: 'Recheck' }).length, 0);
    assertNoRuntimeControls();
  });

  it('a default-disabled Antigravity without the CLI still shows install guidance and stays disabled', () => {
    mount([view({ cli: { _tag: 'Missing' }, enabled: false, id: 'antigravity-acp' })]);
    fireEvent.click(screen.getByRole('button', { name: /Antigravity/ }));
    assert.isNotNull(screen.queryByText(/was not found on your PATH/));
    assert.isNotNull(screen.queryByText('curl -fsSL https://antigravity.google/cli/install.sh | bash'));
    assert.isNotNull(screen.queryByText('irm https://antigravity.google/cli/install.ps1 | iex'));
    assert.strictEqual(
      screen.getByRole('switch', { name: 'Enable Antigravity' }).getAttribute('aria-checked'),
      'false',
    );
    assert.deepStrictEqual(calls.list, []);
    assertNoRuntimeControls();
  });

  it('a disabled provider with its CLI found shows no install guidance', () => {
    mount([view({ enabled: false })]);
    assert.isNull(screen.queryByText(/was not found on your PATH/));
  });

  it('the Antigravity row keeps its Beta label; Claude and Codex rows do not gain one', () => {
    mount([view(), view({ id: 'codex-acp' }), view({ id: 'antigravity-acp' })]);
    assert.isNotNull(screen.queryByText('Antigravity (beta)'));
    assert.isNull(screen.queryByText('Claude (beta)'));
    assert.isNull(screen.queryByText('Codex (beta)'));
  });

  it('a signed-out Antigravity shows `agy acp --login` guidance, Recheck and no runtime controls', () => {
    mount([
      view({ auth: 'NotSignedIn', cli: { _tag: 'Found', path: join('usr', 'bin', 'agy') }, id: 'antigravity-acp' }),
    ]);
    assert.isNotNull(screen.queryByText(/Run agy acp --login in a terminal\. Then Recheck\./));
    assert.isNotNull(screen.queryByText('agy acp --login'));
    assert.isAbove(screen.queryAllByRole('button', { name: 'Recheck' }).length, 0);
    assert.isNull(screen.queryByRole('button', { name: 'Sign in' }));
    assertNoRuntimeControls();
  });

  it('an Antigravity too-old-CLI error shows `agy update` guidance, Recheck and no runtime controls', () => {
    const message = '`agy` 1.4.9 is too old (need 1.5.0 or later). Run `agy update` in a terminal, then Recheck';
    mount([
      view({
        auth: 'Unknown',
        cli: { _tag: 'Found', path: join('usr', 'bin', 'agy') },
        harnessError: message,
        id: 'antigravity-acp',
      }),
    ]);
    assert.isAbove(screen.queryAllByText(message).length, 0);
    assert.isAbove(screen.queryAllByText(/agy update/).length, 0);
    assert.isAbove(screen.queryAllByRole('button', { name: 'Recheck' }).length, 0);
    assertNoRuntimeControls();
  });

  it('a harness error shows its message once, in the detail pane, not in the provider rail', () => {
    const message = '`agy` reported no models for your account';
    mount([view({ auth: 'Unknown', harnessError: message, id: 'antigravity-acp' })]);
    assert.strictEqual(screen.getAllByText(message).length, 1);
    const row = screen.getByRole('button', { name: /Antigravity/ });
    assert.include(row.textContent, 'Could not start');
    assert.notInclude(row.textContent, message);
  });
});
