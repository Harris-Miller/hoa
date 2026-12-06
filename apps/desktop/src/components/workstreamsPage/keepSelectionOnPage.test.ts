import { assert, describe, it } from '@effect/vitest';
import type { UnifiedHistoryEntry } from '@lib/ui';
import { bindHostRuntime, createHostRuntime } from '@lib/ui/host-runtime';
import { Layer } from 'effect';

// Loading @lib/ui needs a bound Host runtime; the helper reads no atoms, so an empty layer is enough.
bindHostRuntime(createHostRuntime(Layer.empty as Parameters<typeof createHostRuntime>[0]));
const { sessionEntryKey } = await import('@lib/ui');
const { keepSelectionOnPage } = await import('./keepSelectionOnPage.ts');

const row = (
  launchTarget: UnifiedHistoryEntry['launchTarget'],
  sessionId: string,
  extra: Partial<UnifiedHistoryEntry> = {},
): UnifiedHistoryEntry => ({ cwd: '/p', launchTarget, sessionId, ...extra });

const lineage = { launchTarget: 'codex-acp', mode: 'continue', sessionId: 'x' } as const;

describe('keepSelectionOnPage', () => {
  const codex = row('codex-acp', 's1');
  const claude = row('claude-agent-acp', 's1', { handoffFrom: lineage });
  const base = { handoffRunning: false, history: [codex, claude], owned: new Set<string>() };

  it('keeps an owned session', () => {
    assert.isTrue(
      keepSelectionOnPage({
        ...base,
        launchTarget: 'codex-acp',
        owned: new Set([sessionEntryKey(codex)]),
        sessionId: 's1',
      }),
    );
  });

  it('clears an unowned session without lineage', () => {
    assert.isFalse(keepSelectionOnPage({ ...base, launchTarget: 'codex-acp', sessionId: 's1' }));
  });

  it('resolves the row by launch target: the same session id on another agent is another session', () => {
    // The Claude row has lineage, the Codex row (same id) has none and is not owned.
    assert.isTrue(keepSelectionOnPage({ ...base, launchTarget: 'claude-agent-acp', sessionId: 's1' }));
    assert.isFalse(keepSelectionOnPage({ ...base, launchTarget: 'codex-acp', sessionId: 's1' }));
  });

  it('keeps an unowned Handoff target selected in the foreground while the Handoff runs, before its lineage is recorded', () => {
    assert.isFalse(keepSelectionOnPage({ ...base, launchTarget: 'codex-acp', sessionId: 's1' }));
    assert.isTrue(keepSelectionOnPage({ ...base, handoffRunning: true, launchTarget: 'codex-acp', sessionId: 's1' }));
  });

  it('clears a selection that resolves to no row', () => {
    assert.isFalse(keepSelectionOnPage({ ...base, handoffRunning: true, launchTarget: undefined, sessionId: 's1' }));
    assert.isFalse(
      keepSelectionOnPage({ ...base, handoffRunning: true, launchTarget: 'codex-acp', sessionId: 'gone' }),
    );
  });
});
