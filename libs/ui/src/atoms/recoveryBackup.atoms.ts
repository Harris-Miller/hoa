/** Whether the hub's latest recovery backup failed, for the warning that tells the user their safety copy is not current. */
import { Effect, Redacted } from 'effect';
import { Atom } from 'effect/reactivity';
import type { AtomRegistry } from 'effect/reactivity';

import { hubStore } from '../host/hubStore.ts';

export const recoveryBackupFailingAtom = Atom.make(false).pipe(Atom.withLabel('recoveryBackupFailing'), Atom.keepAlive);

/** Reads the hub's backup status into {@link recoveryBackupFailingAtom}. A failed read keeps the last known value. */
export const syncRecoveryBackupStatus = (registry: AtomRegistry.AtomRegistry) =>
  hubStore.recoveryBackupStatus({}).pipe(
    Effect.tap(({ failing }) =>
      Effect.sync(() => {
        registry.set(recoveryBackupFailingAtom, failing);
      }),
    ),
    Effect.asVoid,
    Effect.catchCause(cause => Effect.logWarning('recovery backup status read failed', Redacted.make(cause))),
  );
