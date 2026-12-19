import { resolve } from 'node:path';

// @vitest-environment happy-dom
import { RegistryContext } from '@effect/atom-react';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { mockHostLayer } from '@lib/ui/testing';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AtomRegistry } from 'effect/reactivity';
import { afterEach, describe, expect, it, vi } from 'vitest';

const A = resolve('/work/a');
const B = resolve('/work/b');

bindHostRuntime(createHostRuntime(mockHostLayer));
const { workspaceFolderPathsAtom } = await import('@lib/ui');
const { DeveloperPanel } = await import('./DeveloperPanel.tsx');

afterEach(cleanup);

const mount = (paths: readonly string[]) => {
  const registry = AtomRegistry.make();
  registry.set(workspaceFolderPathsAtom, paths);
  render(
    <RegistryContext.Provider value={registry}>
      <DeveloperPanel onClose={vi.fn()} onCopyError={vi.fn()} />
    </RegistryContext.Provider>,
  );
};

describe('VS Code DeveloperPanel', () => {
  it('adds the Workspace cwd tab after the shared tabs and lists the workspace folders', () => {
    mount([A, B]);
    const names = screen.getAllByRole('tab').map(tab => tab.textContent);
    expect(names.at(-1)).toBe('Workspace cwd');

    fireEvent.click(screen.getByRole('tab', { name: 'Workspace cwd' }));

    const body = screen.getByText(/sessionCwd:/).textContent ?? '';
    expect(body).toContain(`sessionCwd: ${A}`);
    expect(body).toContain('paths (2):');
    expect(body).toContain(`  - ${B}`);
  });

  it('shows an empty workspace', () => {
    mount([]);
    fireEvent.click(screen.getByRole('tab', { name: 'Workspace cwd' }));
    const body = screen.getByText(/sessionCwd:/).textContent ?? '';
    expect(body).toContain('sessionCwd: (none)');
    expect(body).toContain('(empty)');
  });
});
