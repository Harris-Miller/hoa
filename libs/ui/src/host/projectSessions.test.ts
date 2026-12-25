import { assert, describe, it } from '@effect/vitest';
import { initialBackendHarnessSnapshot, initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';

import { projectMembership } from './projectSessions.ts';

const target = 'codex-acp' as const;
const base = initialBackendHarnessSnapshot();
const none = () => false;
const on = (snapshot: typeof base) => [{ launchTarget: target, snapshot }];
/** A History row of the Project `projectId` (membership is the stored `projectId`). */
const row = (sessionId: string, projectId: string | undefined) => ({
  cwd: '/anywhere',
  sessionId,
  ...(projectId === undefined ? {} : { projectId }),
});

describe('projectMembership', () => {
  it('lists active and activating sessions of the Project, never inactive ones or other Projects', () => {
    const next = {
      ...base,
      sessionHistory: [
        row('activating', 'P'),
        row('elsewhere', 'Q'),
        row('idle', 'P'),
        row('live', 'P'),
        row('unowned', undefined),
      ],
      sessions: {
        activating: initialSessionSnapshot('activating', 'activating'),
        elsewhere: initialSessionSnapshot('elsewhere', 'active'),
        idle: initialSessionSnapshot('idle', 'inactive'),
        live: initialSessionSnapshot('live', 'active'),
        unowned: initialSessionSnapshot('unowned', 'active'),
      },
    };
    const { activeSessions } = projectMembership(on(next), null, undefined, 'P', none);
    assert.sameMembers(
      activeSessions.map(s => s.sessionId),
      ['activating', 'live'],
    );
  });

  it('is by Project, not by cwd: two Projects at one cwd keep their own sessions', () => {
    const next = {
      ...base,
      sessionHistory: [
        { ...row('plain', 'P'), cwd: '/p' },
        { ...row('withDirs', 'Q'), cwd: '/p' },
      ],
      sessions: {
        plain: { ...initialSessionSnapshot('plain', 'active'), cwd: '/p' },
        withDirs: { ...initialSessionSnapshot('withDirs', 'active'), cwd: '/p' },
      },
    };
    assert.deepStrictEqual(
      projectMembership(on(next), null, undefined, 'P', none).activeSessions.map(s => s.sessionId),
      ['plain'],
    );
    assert.deepStrictEqual(
      projectMembership(on(next), null, undefined, 'Q', none).activeSessions.map(s => s.sessionId),
      ['withDirs'],
    );
  });

  it('never counts a Spawned subagent child as an active session', () => {
    const next = {
      ...base,
      sessionHistory: [row('child', 'P'), row('live', 'P')],
      sessions: {
        child: initialSessionSnapshot('child', 'active'),
        live: initialSessionSnapshot('live', 'active'),
      },
    };
    const { activeSessions } = projectMembership(on(next), null, undefined, 'P', s => s.sessionId === 'child');
    assert.deepStrictEqual(
      activeSessions.map(s => s.sessionId),
      ['live'],
    );
  });

  const bound = (projectId: string | undefined) => ({ launchTarget: target, projectId, sessionId: 'bound' });

  it('counts the Bound Virtual session via its History row', () => {
    const next = {
      ...base,
      sessionHistory: [row('bound', 'P')],
      sessions: { bound: initialSessionSnapshot('bound', 'active') },
    };
    const m = projectMembership(on(next), bound('P'), undefined, 'P', none);
    assert.deepStrictEqual(m.activeSessions, [{ launchTarget: target, sessionId: 'bound' }]);
    assert.isTrue(m.virtualBoundInProject);
  });

  it('follows the History row when it differs from the blob', () => {
    const next = {
      ...base,
      sessionHistory: [row('bound', 'P')],
      sessions: { bound: initialSessionSnapshot('bound', 'active') },
    };
    const inRow = projectMembership(on(next), bound('Other'), undefined, 'P', none);
    assert.strictEqual(inRow.activeSessions.length, 1);
    assert.isTrue(inRow.virtualBoundInProject);
    const inBlobOnly = projectMembership(on(next), bound('P'), undefined, 'Other', none);
    assert.deepStrictEqual(inBlobOnly.activeSessions, []);
    assert.isFalse(inBlobOnly.virtualBoundInProject);
  });

  it("falls back to the blob's Project for a Bound Virtual session with no History row yet", () => {
    const next = { ...base, sessions: { bound: initialSessionSnapshot('bound', 'active') } };
    const m = projectMembership(on(next), bound('P'), undefined, 'P', none);
    assert.strictEqual(m.activeSessions.length, 1);
    assert.isTrue(m.virtualBoundInProject);
    assert.deepStrictEqual(projectMembership(on(next), null, undefined, 'P', none).activeSessions, []);
  });

  it('never counts a Virtual draft with no Bound session', () => {
    const next = {
      ...base,
      sessionHistory: [row('live', 'P')],
      sessions: { live: initialSessionSnapshot('live', 'active') },
    };
    const m = projectMembership(
      on(next),
      { launchTarget: target, projectId: 'P', sessionId: undefined },
      undefined,
      'P',
      none,
    );
    assert.deepStrictEqual(m.activeSessions, [{ launchTarget: target, sessionId: 'live' }]);
    assert.isFalse(m.virtualBoundInProject);
  });

  it('reports whether the Selected session is in the Project', () => {
    const next = {
      ...base,
      sessionHistory: [row('idle', 'P')],
      sessions: { idle: initialSessionSnapshot('idle', 'inactive') },
    };
    const selected = { _tag: 'Session', sessionId: 'idle' } as const;
    assert.isTrue(projectMembership(on(next), null, selected, 'P', none).selectedInProject);
    assert.isFalse(projectMembership(on(next), null, selected, 'Q', none).selectedInProject);
    assert.isFalse(projectMembership(on(next), null, { _tag: 'Virtual' }, 'P', none).selectedInProject);
  });
});
