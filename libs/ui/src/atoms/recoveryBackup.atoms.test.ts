import { assert, describe, it } from '@effect/vitest';
import { StoreNotReady } from '@lib/orchestration/protocol';
import { Effect } from 'effect';

import { installTestHubStore } from '../host/hubStore.testing.ts';
import { installHubStore } from '../host/hubStore.ts';
import { freshRegistry } from './fakeAgent.testing.ts';
import { recoveryBackupFailingAtom, syncRecoveryBackupStatus } from './recoveryBackup.atoms.ts';

describe('recovery backup status', () => {
  it.effect('follows the hub, and keeps the last value when the read fails', () =>
    Effect.gen(function* () {
      const registry = yield* freshRegistry;
      const hub = yield* installTestHubStore();
      assert.isFalse(registry.get(recoveryBackupFailingAtom));

      yield* installHubStore({ ...hub.store, recoveryBackupStatus: () => Effect.succeed({ failing: true }) });
      yield* syncRecoveryBackupStatus(registry);
      assert.isTrue(registry.get(recoveryBackupFailingAtom));

      yield* installHubStore({ ...hub.store, recoveryBackupStatus: () => Effect.fail(new StoreNotReady({})) });
      yield* syncRecoveryBackupStatus(registry);
      assert.isTrue(registry.get(recoveryBackupFailingAtom));

      yield* installHubStore({ ...hub.store, recoveryBackupStatus: () => Effect.succeed({ failing: false }) });
      yield* syncRecoveryBackupStatus(registry);
      assert.isFalse(registry.get(recoveryBackupFailingAtom));
    }).pipe(Effect.scoped),
  );
});
