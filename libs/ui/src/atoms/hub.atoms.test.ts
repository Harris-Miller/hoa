/** `hubAtom` starts and keeps the hub connection independent of Experimental: Handoff. */
import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { AsyncResult } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubAvailability } from '../host/hubConnection.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import { createHubAtoms } from './hub.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';

const setup = Effect.fnUntraced(function* () {
  const runtime = createHostRuntime(mockHostLayer);
  const registry = yield* freshRegistry;
  const { hubAtom } = createHubAtoms(runtime.atomRuntime);
  const setHandoff = (enabled: boolean | undefined) => {
    registry.set(
      userSettingsDocumentAtom,
      AsyncResult.success(enabled === undefined ? {} : { appOrchestratedAgentsEnabled: enabled }),
    );
  };
  return { mount: () => registry.mount(hubAtom), setHandoff };
});

const settle = Effect.sleep('20 millis');

describe('hubAtom', () => {
  it.live('waits for settings to load, then connects with Handoff unset or off', () =>
    Effect.gen(function* () {
      for (const handoff of [undefined, false] as const) {
        const s = yield* setup();
        s.mount();
        assert.strictEqual(hubAvailability()._tag, 'connecting');
        s.setHandoff(handoff);
        yield* settle;
        const availability = hubAvailability();
        // The mock host cannot launch a hub, so it ends degraded for that reason, never "Handoff is off".
        if (availability._tag === 'unavailable') {
          assert.notInclude(availability.reason, 'Experimental');
        }
      }
    }).pipe(Effect.scoped),
  );

  it.live('toggling Handoff leaves the hub connection untouched', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.mount();
      s.setHandoff(false);
      yield* settle;
      const before = hubAvailability();
      s.setHandoff(true);
      yield* settle;
      assert.strictEqual(hubAvailability(), before);
      s.setHandoff(false);
      yield* settle;
      assert.strictEqual(hubAvailability(), before);
    }).pipe(Effect.scoped),
  );
});
