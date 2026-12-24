/** Cross-home import as the Harness drives it (root ADR 0008): HOA Dev pulls from production; production pulls on demand. */
import { buildTarget } from '@lib/context-services';
import type { BuildTarget } from '@lib/context-services';
import { homeDisplayPath } from '@lib/hoa-home';
import type { ImportFailureCode } from '@lib/orchestration/protocol';
import { Effect, Redacted } from 'effect';

import { devHistoryImported, legacyImportsRetried } from '../analytics/catalog.ts';
import { captureEvent, trackEvent } from '../analytics/trackEvent.ts';
import { hubStore, hubStoreConnected, onHubStoreEvent } from './hubStore.ts';

/** What the user is told; the hub sends only the closed code, never a path. */
export const peerImportFailureMessage = (code: ImportFailureCode, source: BuildTarget): string => {
  const home = homeDisplayPath(source);
  const app = source === 'dev' ? 'HOA Dev' : 'HOA';
  switch (code) {
    case 'no-peer-home': {
      return 'This app is running with an isolated home, so there is nothing to import from.';
    }
    case 'source-not-found': {
      return `There is no ${app} database in ${home}.`;
    }
    case 'source-busy': {
      return `The database in ${home} is busy. Try again in a moment.`;
    }
    case 'schema-too-new': {
      return `The database in ${home} was written by a newer HOA. Update this app.`;
    }
    case 'database-damaged': {
      return `The database in ${home} is damaged, so nothing was imported.`;
    }
    case 'database-incomplete': {
      return `The database in ${home} is incomplete, so nothing was imported.`;
    }
    case 'incompatible-hub': {
      return `The running ${app} hub is not compatible with this app. Close ${app} and try again, or update both.`;
    }
    case 'snapshot-failed': {
      return `Could not copy the database in ${home}. Check the HOA logs.`;
    }
  }
};

/** The user's "Import from HOA Dev". */
export const importFromDev = hubStore.importFromPeer({}).pipe(
  Effect.tap(result => (result._tag === 'imported' ? captureEvent(devHistoryImported(result)) : Effect.void)),
  Effect.withSpan('peerImport.importFromDev', { root: true }),
);

/** The user's "Retry failed imports". */
export const retryLegacyBranchImports = hubStore
  .retryLegacyBranchImports({})
  .pipe(trackEvent(legacyImportsRetried()), Effect.withSpan('peerImport.retryLegacyBranchImports', { root: true }));

const storeConnected = Effect.callback<undefined>(resume => {
  if (hubStoreConnected()) {
    resume(Effect.succeed(undefined));
    return;
  }
  const unsubscribe = onHubStoreEvent(event => {
    if (event._tag === 'connected') {
      unsubscribe();
      resume(Effect.succeed(undefined));
    }
  });
  return Effect.sync(unsubscribe);
});

/**
 * HOA Dev's pull from production, once per desktop launch, as soon as the hub connects. Never fails: dev stays usable
 * when production cannot be read. Build one per app (`devAutoPull`); tests build their own.
 */
export const makeDevAutoPull = (target: BuildTarget = buildTarget) => {
  let started = false;
  return Effect.suspend(() => {
    if (target !== 'dev' || started) {
      return Effect.void;
    }
    started = true;
    return storeConnected.pipe(
      Effect.andThen(hubStore.importFromPeer({})),
      Effect.asVoid,
      Effect.catchCause(cause => Effect.logWarning('Import from production failed', Redacted.make(cause))),
      Effect.withSpan('peerImport.devAutoPull'),
    );
  });
};

export const devAutoPull = makeDevAutoPull();
