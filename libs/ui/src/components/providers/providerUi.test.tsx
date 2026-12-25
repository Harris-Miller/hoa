// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest';
import type { ProviderView, RuntimeView } from '@lib/orchestration/harness/providerView';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

import { ProviderPrimaryAction } from './providerUi.tsx';

// The bound atoms need a Host runtime; this file only renders the pure action button.
vi.mock('../../atoms/boundHarnessAtoms.ts', () => ({}));

afterEach(cleanup);

const runtime = (overrides: Partial<RuntimeView> = {}): RuntimeView => ({
  active: undefined,
  cleanupFailures: [],
  documentError: undefined,
  downloaded: [],
  job: { _tag: 'Idle' },
  latest: { _tag: 'Idle' },
  ...overrides,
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

const click = (provider: ProviderView, name: string) => {
  const requests: unknown[] = [];
  render(
    <ProviderPrimaryAction
      provider={provider}
      request={(action, target) => {
        requests.push([action.kind, target]);
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name }));
  return requests;
};

describe('ProviderPrimaryAction', () => {
  it('needs-runtime offers Download', () => {
    assert.deepStrictEqual(click(view({ runtime: runtime() }), 'Download'), [['download', 'claude-agent-acp']]);
  });

  it('download-failed offers Retry (a download)', () => {
    const failed = runtime({ job: { _tag: 'Failed', detail: 'boom', message: 'Download failed' } });
    assert.deepStrictEqual(click(view({ runtime: failed }), 'Retry'), [['download', 'claude-agent-acp']]);
  });

  it('cli-missing offers Recheck', () => {
    assert.deepStrictEqual(click(view({ cli: { _tag: 'Missing' } }), 'Recheck'), [['recheck', 'claude-agent-acp']]);
  });

  it('a not-signed-in provider offers Recheck, never an in-app sign-in', () => {
    assert.deepStrictEqual(click(view({ auth: 'NotSignedIn', id: 'antigravity-acp' }), 'Recheck'), [
      ['recheck', 'antigravity-acp'],
    ]);
    render(
      <ProviderPrimaryAction
        provider={view({ auth: 'NotSignedIn', id: 'antigravity-acp' })}
        request={() => undefined}
      />,
    );
    assert.isNull(screen.queryByRole('button', { name: 'Sign in' }));
  });

  it('a busy provider shows a spinner named after its status', () => {
    render(<ProviderPrimaryAction provider={view({ auth: 'Checking' })} request={() => undefined} />);
    assert.isNotNull(screen.queryByRole('status', { name: 'Checking sign-in…' }));
  });
});
