/** Following a Handoff lineage link selects the other session and counts the click with allowlisted properties. */
import { assert, it } from '@effect/vitest';
import { initialSessionSnapshot } from '@lib/orchestration/harness/acpSessionBootstrap';
import { updateHarnessSnapshot } from '@lib/orchestration/harness/harnessSnapshot';
import { Effect, Layer } from 'effect';

import { makeRecordingAnalytics, summarize } from '../analytics/recordingAnalytics.testing.ts';
import { createHostRuntime } from '../createHostRuntime.ts';
import { selectedAtom } from './backendState.atoms.ts';
import { advertise, CODEX, connectFakeAgent, freshRegistry } from './fakeAgent.testing.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { runAtomFn } from './runAtomFn.testing.ts';
import { createSessionLifecycleAtoms } from './sessionLifecycle.atoms.ts';

it.effect('selects the linked session and records the event with direction and surface only', () =>
  Effect.gen(function* () {
    const registry = yield* freshRegistry;
    yield* connectFakeAgent(CODEX, {});
    const analytics = makeRecordingAnalytics();
    const atoms = createSessionLifecycleAtoms(createHostRuntime(Layer.merge(mockHostLayer, analytics.layer)));
    updateHarnessSnapshot(registry, CODEX, current => ({
      ...current,
      sessionHistory: [{ cwd: '/proj', sessionId: 's1', title: 'Target' }],
      sessions: { s1: { ...initialSessionSnapshot('s1', 'inactive'), cwd: '/proj' } },
    }));

    advertise(registry, CODEX, { agentCapabilities: { loadSession: true } });

    yield* runAtomFn(registry, atoms.openHandoffLineageLinkAtomFn, {
      direction: 'to',
      launchTarget: CODEX,
      sessionId: 's1',
      surface: 'block',
    });

    assert.deepStrictEqual(registry.get(selectedAtom), { _tag: 'Session', sessionId: 's1' });
    assert.deepStrictEqual(summarize(analytics.events), [
      { name: 'handoff_lineage_link_opened', properties: { direction: 'to', surface: 'block' } },
    ]);
  }),
);
