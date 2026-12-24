/** `spawn_subagent` and `wait_subagent` as an agent calls them: through `handleHubToolCall` with the caller's credential. */
import { assert, describe, it } from '@effect/vitest';
import { getSubagent } from '@lib/orchestration/harness/subagent';
import { parseSubagentResults } from '@lib/orchestration/harness/subagentResult';
import { Deferred, Effect, Exit, Fiber } from 'effect';
import { TestClock } from 'effect/testing';

import { backendHarnessSnapshotAtom, configOptionIndexAtom } from '../atoms/backendState.atoms.ts';
import { CODEX, enableProviders } from '../atoms/fakeAgent.testing.ts';
import { allLinks } from '../atoms/spawnedSubagent/links.ts';
import { answer, CHILD, childIndex, setup, until } from './spawnSubagent.testing.ts';

/** The Subagent results in a tool result's text, as the agent reads it (JSON). */
const resultsOf = (text: string) => parseSubagentResults(text);
const resultOf = (text: string) => resultsOf(text)[0];

describe('spawn_subagent (foreground)', () => {
  it.effect('returns exactly the final agent message of the child', () =>
    Effect.gen(function* () {
      const h = yield* setup({
        duringPrompt: Effect.sync(() => {
          h.childFold.onSessionUpdate(CHILD, answer('thinking'));
          h.childFold.onSessionUpdate(CHILD, {
            sessionUpdate: 'tool_call',
            status: 'done',
            title: 'Read',
            toolCallId: 't',
          });
          h.childFold.onSessionUpdate(CHILD, answer('The diff is fine.'));
        }),
      });
      const result = yield* h.spawn();
      assert.isFalse(result.isError);
      const parsed = resultOf(result.text);
      assert.deepStrictEqual([parsed.id, parsed.status, parsed.body], [CHILD, 'completed', 'The diff is fine.']);
    }).pipe(Effect.scoped),
  );

  it.effect('a failed, cancelled or message-less child is a tool error naming the cause', () =>
    Effect.gen(function* () {
      const failed = yield* (yield* setup({ prompt: 'fail' })).spawn();
      assert.isTrue(failed.isError);
      assert.strictEqual(resultOf(failed.text).status, 'failed');
      const cancelled = yield* (yield* setup({ prompt: 'cancelled' })).spawn();
      assert.isTrue(cancelled.isError);
      assert.deepStrictEqual(
        [resultOf(cancelled.text).status, resultOf(cancelled.text).body],
        ['cancelled', 'The subagent was cancelled.'],
      );
      const silent = yield* (yield* setup()).spawn();
      assert.isTrue(silent.isError);
      assert.deepStrictEqual(
        [resultOf(silent.text).status, resultOf(silent.text).body],
        ['failed', 'The subagent finished without producing a final message.'],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('wait_subagent reports a message-less child as failed, like the foreground result', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const started = yield* h.spawn({ runInBackground: true });
      const subagentId = resultOf(started.text).id;
      const waited = yield* h.call('wait_subagent', { ids: [subagentId] });
      assert.isFalse(waited.isError); // wait_subagent never fails on a child's status
      const [entry] = resultsOf(waited.text);
      assert.strictEqual(entry.status, 'failed');
      assert.include(entry.body, 'The subagent finished without producing a final message.');
    }).pipe(Effect.scoped),
  );

  it.effect('refuses an unknown or unusable launch target without creating a session', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const unknown = yield* h.spawn({ launchTarget: 'toaster' });
      assert.include(unknown.text, 'list_subagent_targets');
      enableProviders(h.registry, [CODEX]);
      const disabled = yield* h.spawn();
      assert.include(disabled.text, 'disabled');
      assert.deepStrictEqual(h.childCalls, []);
      assert.isTrue(unknown.isError && disabled.isError);
    }).pipe(Effect.scoped),
  );

  it.effect('spawns a child on the caller own launch target, and lists that target', () =>
    Effect.gen(function* () {
      const h = yield* setup({}, {});
      h.registry.set(configOptionIndexAtom(CODEX), childIndex);
      const listed = JSON.parse((yield* h.call('list_subagent_targets', {})).text) as {
        targets: { launchTarget: string }[];
      };
      assert.include(
        listed.targets.map(target => target.launchTarget),
        CODEX,
      );
      const result = yield* h.spawn({ launchTarget: CODEX });
      assert.notInclude(result.text, 'Choose');
      assert.isTrue(h.parentCalls.some(call => call.startsWith('new')));
      assert.strictEqual(resultOf(result.text).id, 'bound-2');
      assert.deepStrictEqual(
        allLinks(h.registry).map(link => [link.childLaunchTarget, link.parentLaunchTarget]),
        [[CODEX, CODEX]],
      );
    }).pipe(Effect.scoped),
  );

  it.effect('rejects bad arguments as invalid', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      // The hub rejects it before routing; reaching the Harness is skew, a defect.
      assert.isTrue(Exit.isFailure(yield* Effect.exit(h.spawn({ task: '   ' }))));
    }).pipe(Effect.scoped),
  );

  it.effect('a parent Prompt turn cancel cancels the child', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const h = yield* setup({ duringPrompt: Deferred.await(release) });
      h.setParent({ pendingClientRequest: 'prompt' });
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));

      h.setParent({ promptCancelRequested: true });
      yield* until(() => h.childCalls.includes(`cancel:${CHILD}`));
      yield* Deferred.succeed(release, null);

      assert.isTrue((yield* Fiber.join(call)).isError);
    }).pipe(Effect.scoped),
  );

  it.effect('an agent-initiated parent turn ending does not cancel the child', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const h = yield* setup({
        duringPrompt: Effect.andThen(
          Deferred.await(release),
          Effect.sync(() => {
            h.childFold.onSessionUpdate(CHILD, answer('done'));
          }),
        ),
      });
      // No Harness-started prompt on the parent: it has no Pending client request to end.
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      for (let i = 0; i < 20; i += 1) {
        yield* Effect.yieldNow;
      }
      assert.notInclude(h.childCalls, `cancel:${CHILD}`);
      yield* Deferred.succeed(release, null);
      const done = yield* Fiber.join(call);
      assert.isFalse(done.isError);
      assert.strictEqual(resultOf(done.text).body, 'done');
    }).pipe(Effect.scoped),
  );

  it.effect('a child still running at the bound answers running, and wait_subagent collects it later', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const h = yield* setup({
        duringPrompt: Effect.andThen(
          Deferred.await(release),
          Effect.sync(() => {
            h.childFold.onSessionUpdate(CHILD, answer('late result'));
          }),
        ),
      });
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      yield* TestClock.adjust('240 seconds');
      const running = yield* Fiber.join(call);
      assert.isFalse(running.isError);
      assert.deepStrictEqual(
        [resultOf(running.text).id, resultOf(running.text).status, resultOf(running.text).body],
        [CHILD, 'running', ''],
      );
      assert.include(JSON.stringify(running.value), 'Call wait_subagent with this id to get its result.');

      const stillWaiting = yield* Effect.forkChild(h.call('wait_subagent', { ids: [CHILD], timeoutMs: 1000 }));
      yield* until(() => true);
      yield* TestClock.adjust('1 second');
      const stillRunning = yield* Fiber.join(stillWaiting);
      assert.isFalse(stillRunning.isError);
      assert.deepStrictEqual([resultOf(stillRunning.text).id, resultOf(stillRunning.text).status], [CHILD, 'running']);

      yield* Deferred.succeed(release, null);
      const done = yield* h.call('wait_subagent', { ids: [CHILD] });
      assert.isFalse(done.isError);
      assert.deepStrictEqual([resultOf(done.text).status, resultOf(done.text).body], ['completed', 'late result']);
      // Retained: a second wait still returns it.
      assert.strictEqual((yield* h.call('wait_subagent', { ids: [CHILD] })).text, done.text);
    }).pipe(Effect.scoped),
  );

  it.effect('wait_subagent has no time limit: it waits past the foreground bound until the child finishes', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const h = yield* setup({
        duringPrompt: Effect.andThen(
          Deferred.await(release),
          Effect.sync(() => {
            h.childFold.onSessionUpdate(CHILD, answer('very late result'));
          }),
        ),
      });
      const call = yield* Effect.forkChild(h.spawn({ runInBackground: true }));
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      yield* Fiber.join(call);

      const unbounded = yield* Effect.forkChild(h.call('wait_subagent', { ids: [CHILD] }));
      const longer = yield* Effect.forkChild(h.call('wait_subagent', { ids: [CHILD], timeoutMs: 600_000 }));
      yield* until(() => true);
      yield* TestClock.adjust('500 seconds');
      assert.isUndefined(unbounded.pollUnsafe());
      assert.isUndefined(longer.pollUnsafe());

      yield* Deferred.succeed(release, null);
      for (const fiber of [unbounded, longer]) {
        const done = yield* Fiber.join(fiber);
        assert.isFalse(done.isError);
        assert.deepStrictEqual(
          [resultOf(done.text).status, resultOf(done.text).body],
          ['completed', 'very late result'],
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect('a child finishing after the bound without wait_subagent is reported to the parent', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const parentPrompts: string[] = [];
      const h = yield* setup(
        {
          duringPrompt: Effect.andThen(
            Deferred.await(release),
            Effect.sync(() => {
              h.childFold.onSessionUpdate(CHILD, answer('late result'));
            }),
          ),
        },
        { promptTexts: parentPrompts },
      );
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      yield* TestClock.adjust('240 seconds');
      assert.strictEqual(resultOf((yield* Fiber.join(call)).text).status, 'running');

      yield* Deferred.succeed(release, null);
      yield* until(() => parentPrompts.length > 0);
      assert.include(parentPrompts[0], 'late result');
    }).pipe(Effect.scoped),
  );

  it.effect('a child collected by wait_subagent after the bound is not also reported', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const parentPrompts: string[] = [];
      const h = yield* setup(
        {
          duringPrompt: Effect.andThen(
            Deferred.await(release),
            Effect.sync(() => {
              h.childFold.onSessionUpdate(CHILD, answer('late result'));
            }),
          ),
        },
        { promptTexts: parentPrompts },
      );
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      yield* TestClock.adjust('240 seconds');
      yield* Fiber.join(call);
      // Busy parent: a report would wait for the turn end, so the wait gets there first.
      h.setParent({ pendingClientRequest: 'prompt' });
      const waiting = yield* Effect.forkChild(h.call('wait_subagent', { ids: [CHILD] }));
      yield* Deferred.succeed(release, null);
      assert.include((yield* Fiber.join(waiting)).text, 'late result');
      h.setParent({ pendingClientRequest: undefined });
      for (let i = 0; i < 30; i += 1) {
        yield* Effect.yieldNow;
      }
      assert.deepStrictEqual(parentPrompts, []);
    }).pipe(Effect.scoped),
  );

  it.effect('wait_subagent after the report went out still answers, and the report is not sent twice', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const parentPrompts: string[] = [];
      const h = yield* setup(
        {
          duringPrompt: Effect.andThen(
            Deferred.await(release),
            Effect.sync(() => {
              h.childFold.onSessionUpdate(CHILD, answer('late result'));
            }),
          ),
        },
        { promptTexts: parentPrompts },
      );
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));
      yield* TestClock.adjust('240 seconds');
      yield* Fiber.join(call);
      yield* Deferred.succeed(release, null);
      yield* until(() => parentPrompts.length > 0);
      const waited = yield* h.call('wait_subagent', { ids: [CHILD] });
      assert.isFalse(waited.isError);
      assert.deepStrictEqual([resultOf(waited.text).status, resultOf(waited.text).body], ['completed', 'late result']);
      for (let i = 0; i < 30; i += 1) {
        yield* Effect.yieldNow;
      }
      const [link] = allLinks(h.registry);
      assert.strictEqual(link.handleState, 'reported');
      assert.strictEqual(parentPrompts.length, 1);
    }).pipe(Effect.scoped),
  );

  it.effect('wait_subagent refuses an id that is not the caller own child', () =>
    Effect.gen(function* () {
      const h = yield* setup();
      const result = yield* h.call('wait_subagent', { ids: ['someone-elses'] });
      assert.isTrue(result.isError);
      assert.deepStrictEqual(result.value, {
        message: 'You have no subagent with id "someone-elses".',
        reason: 'unknown_subagent',
        unknownIds: ['someone-elses'],
      });
    }).pipe(Effect.scoped),
  );

  it.effect('a handler interrupted mid-call (hub connection lost) does not stop the child', () =>
    Effect.gen(function* () {
      const release = Deferred.makeUnsafe<null>();
      const h = yield* setup({
        duringPrompt: Effect.andThen(
          Deferred.await(release),
          Effect.sync(() => {
            h.childFold.onSessionUpdate(CHILD, answer('kept going'));
          }),
        ),
      });
      const call = yield* Effect.forkChild(h.spawn());
      yield* until(() => h.childCalls.includes(`prompt:${CHILD}`));

      yield* Fiber.interrupt(call);
      yield* Deferred.succeed(release, null);
      const [link] = allLinks(h.registry);
      assert.deepStrictEqual(yield* Deferred.await(link.outcome), { status: 'completed', text: 'kept going' });
      const mirror = getSubagent(h.registry.get(backendHarnessSnapshotAtom(CODEX)).subagents, CHILD);
      assert.strictEqual(mirror?.state?.state, 'completed');
    }).pipe(Effect.scoped),
  );
});
