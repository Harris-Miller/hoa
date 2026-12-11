/** `hubAtom` starts and keeps the hub connection independent of Experimental: Handoff. */
import { assert, describe, it } from '@effect/vitest';
import { resolveHome, settingsPath } from '@lib/hoa-home';
import { mapFsTestServices } from '@lib/hoa-home/testing';
import type { MapFsEntry } from '@lib/hoa-home/testing';
import { Effect, Layer } from 'effect';
import { Path } from 'effect/Path';
import { AsyncResult } from 'effect/reactivity';

import { createHostRuntime } from '../createHostRuntime.ts';
import { hubAvailability, onHubAvailability } from '../host/hubConnection.ts';
import type { HubAvailability } from '../host/hubConnection.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import { createHubAtoms } from './hub.atoms.ts';
import { mockHostLayer } from './mockHostLayer.testing.ts';
import { userSettingsDocumentAtom } from './userSettings/userSettingsDocument.atoms.ts';

// The production hub (default port) may be running on the developer's machine: point the client at a port nothing listens on.
// The paths come from the same Path and OS services the app resolves them with, so none is a literal.
const isolatedHostLayer = Layer.merge(
  mockHostLayer,
  Layer.unwrap(
    Effect.gen(function* () {
      const path = yield* Path;
      const home = yield* resolveHome();
      const settings = yield* settingsPath();
      return mapFsTestServices(
        new Map<string, MapFsEntry>([
          [path.normalize(home), { kind: 'dir' }],
          [settings, { content: '{"hubPort":1}', kind: 'file' }],
        ]),
      );
    }).pipe(Effect.provide(mapFsTestServices(new Map()))),
  ),
);

const setup = Effect.fnUntraced(function* () {
  const runtime = createHostRuntime(isolatedHostLayer);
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

/** Resolves with the first non-`connecting` availability, driven by the change signal (no clock). */
const awaitTerminal = Effect.callback<HubAvailability>(resume => {
  const settled = (value: HubAvailability) => {
    if (value._tag !== 'connecting') {
      resume(Effect.succeed(value));
      return true;
    }
    return false;
  };
  if (settled(hubAvailability())) return Effect.void;
  const off = onHubAvailability(next => {
    if (settled(next)) off();
  });
  return Effect.sync(off);
});

describe('hubAtom', () => {
  it.effect('waits for settings to load, then makes a real start attempt with Handoff unset or off', () =>
    Effect.gen(function* () {
      for (const handoff of [undefined, false] as const) {
        const s = yield* setup();
        s.mount();
        assert.strictEqual(hubAvailability()._tag, 'connecting');
        s.setHandoff(handoff);
        const availability = yield* awaitTerminal;
        // The mock host cannot launch a hub: the attempt ends degraded for that reason, never "Handoff is off".
        assert.strictEqual(availability._tag, 'unavailable');
        if (availability._tag === 'unavailable') {
          assert.notInclude(availability.reason, 'Experimental');
        }
      }
    }).pipe(Effect.scoped),
  );

  it.effect('toggling Handoff after the start attempt settles causes no further hub transitions', () =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.mount();
      s.setHandoff(false);
      yield* awaitTerminal;
      // Let the start attempt finish its own notifications before observing toggles.
      yield* Effect.forEach(Array.from({ length: 10 }), () => Effect.yieldNow);
      const before = hubAvailability();
      const seen: HubAvailability[] = [];
      const off = onHubAvailability(next => {
        seen.push(next);
      });
      s.setHandoff(true);
      yield* Effect.yieldNow;
      s.setHandoff(false);
      yield* Effect.yieldNow;
      off();
      assert.deepStrictEqual(seen, []);
      assert.strictEqual(hubAvailability(), before);
    }).pipe(Effect.scoped),
  );
});
