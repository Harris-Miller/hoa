import { assert, describe, it } from '@effect/vitest';
import type { SubagentResultStatus } from '@lib/orchestration/harness/subagentResult';
import { Deferred, Duration, Effect, Fiber } from 'effect';
import { AtomRegistry } from 'effect/reactivity';
import { TestClock } from 'effect/testing';

import { mockHostLayer } from '../mockHostLayer.testing.ts';
import { attach, claimHandle, linkOf, reserveSlot } from './links.ts';
import type { SpawnedHandleState, SubagentOutcome } from './links.ts';
import { awaitOutcomeEntry, buildSubagentReport, startReporter, takeOutcomeAsToolResult } from './report.ts';

const child = { launchTarget: 'claude-agent-acp', sessionId: 'c1' } as const;

const setup = (handleState: SpawnedHandleState = 'open') => {
  const registry = AtomRegistry.make();
  const slot = reserveSlot(registry, { launchTarget: 'codex-acp', sessionId: 'p1' });
  if (slot === undefined) {
    throw new Error('no slot');
  }
  const link = slot.register({ child, description: 'd', task: 't' });
  if (handleState !== 'open') {
    claimHandle(registry, child, handleState);
  }
  const state = () => linkOf(registry, child)?.handleState;
  return { link, registry, state };
};

describe('buildSubagentReport', () => {
  const base = { description: 'Review diff', id: 'c1', task: 'Review the diff' };

  it('names the child and its task and carries the final message', () => {
    assert.strictEqual(
      buildSubagentReport({ ...base, outcome: { status: 'completed', text: 'All good.' } }),
      '<subagent-report id="c1" status="completed">\nsubagent: Review diff\ntask: Review the diff\n\nAll good.\n</subagent-report>',
    );
  });

  it('carries a failure or cancellation as its status and text', () => {
    assert.include(
      buildSubagentReport({ ...base, outcome: { status: 'failed', text: 'connection lost' } }),
      'status="failed">\nsubagent: Review diff\ntask: Review the diff\n\nconnection lost',
    );
    assert.include(buildSubagentReport({ ...base, outcome: { status: 'cancelled', text: 'x' } }), 'status="cancelled"');
  });

  it('reports a completed turn with no message as a failure', () => {
    const report = buildSubagentReport({ ...base, outcome: { status: 'completed', text: ' ' } });
    assert.include(report, 'status="failed"');
    assert.include(report, 'without producing a final message');
  });

  it('cuts a very long task', () => {
    const report = buildSubagentReport({
      ...base,
      outcome: { status: 'completed', text: 'ok' },
      task: 'x'.repeat(5000),
    });
    assert.isBelow(report.length, 1300);
    assert.include(report, '…');
  });
});

const meta = { childLaunchTarget: 'claude-agent-acp', childSessionId: 'c1', description: 'd', task: 't' } as const;

/** The Subagent result a spawn result carries: in its success, or embedded in a child failure. */
const recordOf = (result: ReturnType<typeof takeOutcomeAsToolResult>) =>
  'subagent' in result.value ? result.value.subagent : undefined;

describe('takeOutcomeAsToolResult', () => {
  it('returns a completed child as a success and the others as failures embedding it, taking the hand-over', () => {
    const cases: [SubagentOutcome, string | undefined, SubagentResultStatus, string][] = [
      [{ status: 'completed', text: 'done' }, undefined, 'completed', 'done'],
      [{ status: 'cancelled', text: 'x' }, 'child_cancelled', 'cancelled', 'x'],
      [{ status: 'failed', text: 'boom' }, 'child_failed', 'failed', 'boom'],
      [
        { status: 'completed', text: '  ' },
        'child_failed',
        'failed',
        'The subagent finished without producing a final message.',
      ],
    ];
    for (const [outcome, reason, status, body] of cases) {
      const { registry, state } = setup();
      const result = takeOutcomeAsToolResult(registry, meta, outcome);
      assert.strictEqual(result.isError, reason !== undefined);
      assert.strictEqual('reason' in result.value ? result.value.reason : undefined, reason);
      assert.deepStrictEqual(recordOf(result), {
        body,
        config: {},
        description: 'd',
        id: 'c1',
        launchTarget: 'claude-agent-acp',
        status,
        task: 't',
      });
      assert.strictEqual(state(), 'waited');
    }
  });

  it('still answers after a report went out, leaving it reported', () => {
    const { registry, state } = setup('reported');
    const result = takeOutcomeAsToolResult(registry, meta, { status: 'completed', text: 'ok' });
    assert.strictEqual(recordOf(result)?.body, 'ok');
    assert.strictEqual(state(), 'reported');
  });

  it('answers when the link is gone', () => {
    const registry = AtomRegistry.make();
    const result = takeOutcomeAsToolResult(registry, meta, { status: 'completed', text: 'ok' });
    assert.strictEqual(recordOf(result)?.body, 'ok');
  });

  it('cuts a very long task', () => {
    const result = takeOutcomeAsToolResult(
      AtomRegistry.make(),
      { ...meta, task: 'x'.repeat(5000) },
      { status: 'completed', text: 'ok' },
    );
    assert.isBelow(JSON.stringify(result.value).length, 1400);
    assert.include(recordOf(result)?.task, '…');
  });
});

describe('awaitOutcomeEntry', () => {
  it.effect('is running past the bound and leaves the hand-over open', () =>
    Effect.gen(function* () {
      const { link, registry, state } = setup();
      const fiber = yield* Effect.forkChild(awaitOutcomeEntry(registry, link, Duration.seconds(5)));
      yield* TestClock.adjust(Duration.seconds(5));
      const record = yield* Fiber.join(fiber);
      assert.deepStrictEqual([record.id, record.status, record.body], ['c1', 'running', '']);
      assert.strictEqual(state(), 'open');
    }),
  );

  it.effect('collects a completed outcome', () =>
    Effect.gen(function* () {
      const { link, registry, state } = setup();
      yield* Deferred.succeed(link.outcome, { status: 'completed', text: 'hi' } as const);
      const result = yield* awaitOutcomeEntry(registry, link, Duration.seconds(5));
      assert.deepStrictEqual([result.status, result.body], ['completed', 'hi']);
      assert.strictEqual(state(), 'waited');
    }),
  );

  it.effect('reads a blank completed turn as failed, and answers after a report', () =>
    Effect.gen(function* () {
      const { link, registry, state } = setup('reported');
      yield* Deferred.succeed(link.outcome, { status: 'completed', text: '' } as const);
      const entry = yield* awaitOutcomeEntry(registry, link, Duration.seconds(5));
      assert.strictEqual(entry.status, 'failed');
      assert.include(entry.body, 'without producing a final message');
      assert.strictEqual(state(), 'reported');
    }),
  );
});

describe('startReporter', () => {
  it.effect('is a no-op for an unknown child', () =>
    Effect.gen(function* () {
      yield* startReporter(AtomRegistry.make(), child);
    }).pipe(Effect.provide(mockHostLayer)),
  );

  it.effect('does not replace an existing reporter', () =>
    Effect.gen(function* () {
      const { registry } = setup();
      const first = yield* Effect.forkChild(Effect.never);
      attach(registry, child, { reporter: first });
      yield* startReporter(registry, child);
      assert.strictEqual(linkOf(registry, child)?.reporter, first);
    }).pipe(Effect.provide(mockHostLayer)),
  );
});
