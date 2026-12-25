import { resolve } from 'node:path';

/** Reopening a session re-sends its System prompt snapshot unchanged; sessions without one send no field. */
import { assert, describe, it } from '@effect/vitest';
import {
  initialSessionSnapshot,
  normalizeSessionInfo,
  normalizeSessionInfoFromNew,
} from '@lib/orchestration/harness/acpSessionBootstrap';
import type { HistoryEntry, SessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { decodeHistoryEntry } from '@lib/orchestration/harness/historyEntry';
import { appendUserChatMessage } from '@lib/orchestration/harness/sessionUpdateReducer';
import { Effect } from 'effect';

import { createHostRuntime } from '../createHostRuntime.ts';
import { backendHarnessSnapshotAtom } from './backendState.atoms.ts';
import type { SessionRequest } from './fakeAgent.testing.ts';
import { advertise, CODEX, enableProviders, freshRegistry, installFakeAgent } from './fakeAgent.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';
import { trackedRecordOf } from './trackedSessions/store.ts';

const CWD = resolve('proj');

const SNAPSHOT = { name: 'Reviewer', text: ' Focus on security.\n' };
const WIRE = { content: [{ text: ' Focus on security.\n', type: 'text' }], mode: 'append' };

const setup = Effect.fnUntraced(function* (options: {
  readonly capable: boolean;
  readonly history?: Partial<HistoryEntry>;
  readonly initialize?: unknown;
  readonly session?: Partial<SessionSnapshot>;
}) {
  const requests: SessionRequest[] = [];
  const registry = yield* freshRegistry;
  enableProviders(registry, [CODEX]);
  yield* installFakeAgent([], { requests, systemPrompt: options.capable });
  const atoms = createSessionLifecycleAtoms(createHostRuntime(mockHostLayer));
  updateHarnessSnapshot(registry, CODEX, current => ({
    ...current,
    sessionHistory: [{ cwd: CWD, sessionId: 's1', ...options.history }],
    sessions:
      options.session === undefined
        ? current.sessions
        : { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: CWD, ...options.session } },
  }));
  advertise(
    registry,
    CODEX,
    options.initialize ?? { agentCapabilities: { loadSession: true, sessionCapabilities: {} } },
  );
  const snapshot = () => registry.get(backendHarnessSnapshotAtom(CODEX));
  return { atoms, registry, requests, snapshot, target: { launchTarget: CODEX, sessionId: 's1' } };
});

describe('Reopen with a System prompt snapshot', () => {
  it.effect('re-sends the History entry snapshot on session/load', () =>
    Effect.gen(function* () {
      const s = yield* setup({ capable: true, history: { systemPrompt: SNAPSHOT } });
      yield* runAtomFn(s.registry, s.atoms.activateSessionAtomFn, s.target);

      assert.deepStrictEqual(
        s.requests.map(({ params, rpc }) => [rpc, params.systemPrompt]),
        [['load', WIRE]],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('prefers the live Session snapshot and re-sends it on session/resume', () =>
    Effect.gen(function* () {
      const s = yield* setup({
        capable: true,
        history: { systemPrompt: { name: 'Old', text: 'stale' } },
        initialize: { agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {}, systemPrompt: {} } } },
        session: {
          systemPrompt: SNAPSHOT,
          transcript: appendUserChatMessage(initialSessionSnapshot('s1', 'inactive').transcript, 'hi'),
        },
      });
      yield* runAtomFn(s.registry, s.atoms.activateSessionAtomFn, s.target);

      assert.deepStrictEqual(
        s.requests.map(({ params, rpc }) => [rpc, params.systemPrompt]),
        [['resume', WIRE]],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('sessions without a snapshot send no field, even on a capable Agent', () =>
    Effect.gen(function* () {
      const s = yield* setup({ capable: true });
      yield* runAtomFn(s.registry, s.atoms.activateSessionAtomFn, s.target);

      assert.isFalse('systemPrompt' in s.requests[0].params);
    }).pipe(Effect.scoped),
  );

  it.effect('a snapshot on a target that no longer advertises support is refused, not silently dropped', () =>
    Effect.gen(function* () {
      const s = yield* setup({ capable: false, history: { systemPrompt: SNAPSHOT } });
      yield* runAtomFn(s.registry, s.atoms.activateSessionAtomFn, s.target);

      assert.deepStrictEqual(s.requests, []);
      assert.strictEqual(s.snapshot().sessions.s1.status, 'inactive');
    }).pipe(Effect.scoped),
  );
});

describe('System prompt snapshot persistence', () => {
  it('a created session row carries the snapshot into its stored Tracked session record and back', () => {
    const entry = normalizeSessionInfoFromNew(
      { sessionId: 's1' },
      CWD,
      '2026-01-01T00:00:00.000Z',
      undefined,
      SNAPSHOT,
    );
    assert.deepStrictEqual(entry?.systemPrompt, SNAPSHOT);

    const stored = trackedRecordOf(entry as HistoryEntry);
    assert.deepStrictEqual(stored.systemPrompt, SNAPSHOT);
    assert.deepStrictEqual(decodeHistoryEntry(stored).systemPrompt, SNAPSHOT);
  });

  it('no prompt leaves no key; a malformed stored snapshot is dropped', () => {
    assert.isFalse(
      'systemPrompt' in (normalizeSessionInfoFromNew({ sessionId: 's1' }, CWD, '2026-01-01T00:00:00.000Z') ?? {}),
    );
    const decoded = decodeHistoryEntry({ cwd: CWD, sessionId: 's', systemPrompt: { name: 'x', text: '' } });
    assert.isFalse('systemPrompt' in decoded);
  });

  it('an Agent-supplied row never injects a snapshot', () => {
    const row = { cwd: CWD, sessionId: 's1', systemPrompt: SNAPSHOT };
    assert.isFalse('systemPrompt' in (normalizeSessionInfo(row) ?? {}));
    assert.isFalse('systemPrompt' in (normalizeSessionInfoFromNew(row, CWD, '2026-01-01T00:00:00.000Z') ?? {}));
  });
});
