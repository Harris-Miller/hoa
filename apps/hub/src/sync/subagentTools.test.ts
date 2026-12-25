import { resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { committedHarnessSnapshot, updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { reconcileConnectionLost } from '@lib/orchestration/harness/harnessStateTransitions';
import { sessionKey, SpawnSubagentSuccess, StoreNotReady } from '@lib/orchestration/protocol';
import type { SessionKey } from '@lib/orchestration/protocol';
import { ACP_CHILD_SESSION_ID, ACP_PARENT_SESSION_ID, ACP_SESSION_ID } from '@lib/orchestration/telemetryKeys';
import { Effect, FiberSet, Schema } from 'effect';
import type { Tracer } from 'effect';
import { AtomRegistry } from 'effect/reactivity';

import { makeSubagentTools } from './subagentTools.ts';

describe('Hub Spawned subagents', () => {
  it.effect('projects nested rows by Session ID and settles lost branches without releasing peers', () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          registry.dispose();
        }),
      );
      const fork = yield* FiberSet.makeRuntime();
      const root = { launchTarget: 'codex-acp', sessionId: 'root' } as const;
      const middle = { launchTarget: 'claude-agent-acp', sessionId: 'child-1' } as const;
      const leaf = { launchTarget: 'mock-acp', sessionId: 'child-2' } as const;
      const peer = { launchTarget: 'mock-acp', sessionId: 'peer' } as const;
      const parents = new Map<string, SessionKey>();
      const released: SessionKey[] = [];
      const prompts = new Map<string, Tracer.Span>();
      const cwd = resolve('workspace');
      let nextId = 0;
      const snapshot = (ref: SessionKey) => committedHarnessSnapshot(registry, ref.launchTarget);
      const hold = ({ launchTarget, sessionId }: SessionKey) => {
        updateHarnessSnapshot(registry, launchTarget, state => ({
          ...state,
          sessions: {
            ...state.sessions,
            [sessionId]: {
              ...initialSessionSnapshot(sessionId, 'active'),
              cwd,
              pendingClientRequest: 'prompt',
            },
          },
        }));
      };
      hold(root);
      hold(peer);
      const tools = makeSubagentTools(
        {
          applyConfig: () => Effect.succeed({ stoppedEarly: false }),
          cancel: () => Effect.succeed(true),
          createSession: launchTarget =>
            Effect.sync(() => {
              nextId += 1;
              const sessionId = `child-${nextId}`;
              hold({ launchTarget, sessionId });
              return sessionId;
            }),
          linkSubagent: (child, parent) => {
            parents.set(sessionKey(child), parent);
          },
          promptTurn: Effect.fn('promptTurn')(function* (input: SessionKey) {
            prompts.set(input.sessionId, yield* Effect.currentSpan);
            return yield* Effect.never;
          }),
          registry,
          releaseTree: ref =>
            Effect.sync(() => {
              released.push(ref);
            }),
          rootOf: ref => (parents.has(sessionKey(ref)) ? root : ref),
          snooze: () => Effect.void,
          startProvider: () => Effect.void,
          steerDraft: () => Effect.void,
          treeOf: ref => (sessionKey(ref) === sessionKey(middle) ? [middle, leaf] : [ref]),
        },
        fork,
        () => Effect.fail(new StoreNotReady()),
      );
      const spawn = (parent: SessionKey, child: SessionKey) =>
        tools.call(parent, 'spawn_subagent', {
          description: 'Check workspace',
          launchTarget: child.launchTarget,
          runInBackground: true,
          task: 'Check the workspace.',
        });

      const first = yield* spawn(root, middle);
      assert.isFalse(first.isError);
      yield* Effect.yieldNow;
      const second = yield* spawn(middle, leaf);
      assert.isFalse(second.isError);
      assert.strictEqual(Schema.decodeUnknownSync(SpawnSubagentSuccess)(second.result).subagent.id, leaf.sessionId);
      yield* Effect.yieldNow;
      const leafPrompt = prompts.get(leaf.sessionId);
      assert.strictEqual(leafPrompt?.attributes.get(ACP_SESSION_ID), leaf.sessionId);
      assert.strictEqual(leafPrompt?.attributes.get(ACP_PARENT_SESSION_ID), middle.sessionId);
      const spawnSpan = leafPrompt?.parent;
      assert(spawnSpan?._tag === 'Some' && spawnSpan.value._tag === 'Span');
      assert.strictEqual(spawnSpan.value.attributes.get(ACP_SESSION_ID), middle.sessionId);
      assert.strictEqual(spawnSpan.value.attributes.get(ACP_CHILD_SESSION_ID), leaf.sessionId);
      assert.strictEqual(snapshot(root).subagents[leaf.sessionId]?.parentSessionId, middle.sessionId);
      assert.isUndefined(snapshot(middle).subagents[leaf.sessionId]);
      const row = snapshot(middle).sessions[middle.sessionId]?.transcript.items[0];
      assert.strictEqual(row?.kind === 'subagent' ? row.subagentSessionId : undefined, leaf.sessionId);
      assert.deepStrictEqual(snapshot(root).subagents[middle.sessionId]?.transcript.items, [row]);
      assert.isTrue(tools.wasSpawned(leaf));
      assert.isFalse(tools.wasSpawned(peer));

      updateHarnessSnapshot(registry, middle.launchTarget, reconcileConnectionLost);
      tools.connectionLost(middle.launchTarget);
      yield* Effect.yieldNow;

      const waited = yield* tools.call(root, 'wait_subagent', { ids: [middle.sessionId] });
      assert.isFalse(waited.isError);
      assert.strictEqual(snapshot(root).subagents[middle.sessionId]?.state?.state, 'failed');
      assert.strictEqual(snapshot(root).subagents[leaf.sessionId]?.state?.state, 'cancelled');
      assert.deepStrictEqual(released, [leaf]);
      assert.strictEqual(snapshot(peer).sessions[peer.sessionId]?.pendingClientRequest, 'prompt');

      tools.forget(root);
      assert.isTrue(tools.wasSpawned(leaf));
    }).pipe(Effect.scoped),
  );
});
