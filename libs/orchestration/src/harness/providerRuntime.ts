import {
  beginRuntimeAttempt,
  cleanupTargets,
  clearActiveRuntime,
  completeRuntimeAttempt,
  downloadedRuntimes,
  emptyProviderRuntimeDocument,
  failRuntimeAttempt,
  markRuntimePendingDelete,
  PROVIDER_NPM_PACKAGES,
  providerRuntimeDir,
  readProviderRuntimeState,
  ReleaseVersionSchema,
  removeRuntimeEntry,
  setActiveRuntime,
  supersededRuntimes,
  writeProviderRuntimeDocument,
} from '@lib/hoa-home';
import type {
  LaunchTarget,
  NpmProviderId,
  ProviderDistribution,
  ProviderRuntimeDocument,
  ProviderRuntimeEntry,
  ProviderRuntimeTransitionError,
} from '@lib/hoa-home';
import { Effect, Redacted, Result, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

import type { AgentLaunchTarget } from './agentLaunchTarget.ts';
import { findExecutableOnPath, MissingLaunchPrerequisite } from './findExecutableOnPath.ts';
import { checkNpmPrerequisite, describeToolStatus } from './nodePrerequisite.ts';
import { PROVIDER_META } from './providerView.ts';
import type { CliState } from './providerView.ts';
import { runCapturedProcess } from './runCapturedProcess.ts';
/**
 * Provider runtimes under `~/.hoa/providers/<id>/`: resolve the latest version, download in the background,
 * clean up, and resolve the active runtime for launch. State lives in `current.json` (see `@lib/hoa-home`).
 */
import { annotateLaunchTargetLogs } from './sessionTelemetry.ts';

/** Launch targets whose runtime is user-downloaded under `~/.hoa/providers`: the ones `PROVIDER_META` gives a runtime. */
export type ManagedProviderLaunchTarget = {
  [K in AgentLaunchTarget]: (typeof PROVIDER_META)[K]['runtime'] extends undefined ? never : K;
}[AgentLaunchTarget];

export const isManagedProvider = (launchTarget: AgentLaunchTarget): launchTarget is ManagedProviderLaunchTarget =>
  PROVIDER_META[launchTarget].runtime !== undefined;

export class ProviderRuntimeError extends Schema.TaggedError<ProviderRuntimeError>()('ProviderRuntimeError', {
  launchTarget: Schema.String,
  message: Schema.String,
}) {}

const isRuntimeVersion = Schema.is(ReleaseVersionSchema);

const asTarget = (launchTarget: ManagedProviderLaunchTarget): LaunchTarget => launchTarget as LaunchTarget;

const fail = (launchTarget: ManagedProviderLaunchTarget, message: string) =>
  new ProviderRuntimeError({ launchTarget, message });

/** Adapter entry inside an npm runtime directory. */
export const npmAdapterEntryRelativePath = (launchTarget: NpmProviderId): string =>
  `node_modules/${PROVIDER_NPM_PACKAGES[launchTarget]}/dist/index.js`;

/** The npm descriptor this provider may run, or undefined: legacy `binary` or foreign package descriptors decode but never launch. */
const ownNpmDistribution = (
  launchTarget: ManagedProviderLaunchTarget,
  distribution: ProviderDistribution,
): Extract<ProviderDistribution, { readonly _tag: 'npm' }> | undefined =>
  distribution._tag === 'npm' && distribution.package === PROVIDER_NPM_PACKAGES[launchTarget]
    ? distribution
    : undefined;

/** Files that must exist before a runtime may be marked completed. */
export const requiredRuntimeFiles = (launchTarget: ManagedProviderLaunchTarget) => [
  npmAdapterEntryRelativePath(launchTarget),
];

const mapProviderError = <A, E extends { readonly message: string }, R>(
  launchTarget: ManagedProviderLaunchTarget,
  effect: Effect.Effect<A, E, R>,
  detail: string,
) => effect.pipe(Effect.mapError(error => fail(launchTarget, `${detail}: ${error.message}`)));

// ---------------------------------------------------------------------------------------------
// current.json access
// ---------------------------------------------------------------------------------------------

/** Missing → empty document. Malformed/unreadable → error (never an instruction to seed or delete). */
const readDocument = (launchTarget: ManagedProviderLaunchTarget) =>
  mapProviderError(
    launchTarget,
    readProviderRuntimeState(asTarget(launchTarget)).pipe(
      Effect.map(state => (state._tag === 'Present' ? state.document : emptyProviderRuntimeDocument)),
    ),
    'Could not read provider state',
  );

/** Re-read, transform, publish atomically. */
const updateDocument = Effect.fnUntraced(function* (
  launchTarget: ManagedProviderLaunchTarget,
  transform: (
    document: ProviderRuntimeDocument,
  ) => Result.Result<ProviderRuntimeDocument, ProviderRuntimeTransitionError>,
) {
  const current = yield* readDocument(launchTarget);
  const document = yield* Effect.fromResult(transform(current)).pipe(
    Effect.mapError(error => fail(launchTarget, `Invalid provider state transition: ${error.message}`)),
  );
  yield* mapProviderError(
    launchTarget,
    writeProviderRuntimeDocument(asTarget(launchTarget), document),
    'Could not write provider state',
  );
  return document;
});

// ---------------------------------------------------------------------------------------------
// Resolve latest
// ---------------------------------------------------------------------------------------------

/**
 * Managed runtimes are npm packages, so Check and Download need npm. Enforced here rather than at startup so
 * native-CLI providers (Antigravity, Cursor) work without it.
 */
const requireNpm = Effect.fnUntraced(function* (launchTarget: ManagedProviderLaunchTarget) {
  const status = yield* checkNpmPrerequisite();
  if (status._tag !== 'Ok') {
    // `CheckFailed` carries the raw host error (it can hold paths), so it never reaches the traced error text.
    const state =
      status._tag === 'CheckFailed'
        ? (yield* Effect.logWarning('npm check failed', { error: Redacted.make(status.message) }),
          'npm could not be checked')
        : describeToolStatus('npm', status);
    return yield* fail(
      launchTarget,
      `${state}. Install Node.js (it includes npm) from https://nodejs.org/en/download, then try again`,
    );
  }
});

/**
 * Manual "Check for latest": `npm view <pkg>@latest version` → exact validated package/version descriptor.
 * Pure network/metadata; never touches the active runtime or sessions.
 */
export const resolveLatestRuntime = Effect.fn('resolveLatestRuntime')(function* (
  launchTarget: ManagedProviderLaunchTarget,
) {
  yield* requireNpm(launchTarget);
  const pkg = PROVIDER_NPM_PACKAGES[launchTarget];
  const result = yield* runCapturedProcess('npm', ['view', `${pkg}@latest`, 'version']).pipe(
    Effect.mapError(error => fail(launchTarget, `npm view failed to start: ${error.message}`)),
  );
  const version = result.stdout.trim();
  if (result.exitCode !== 0) {
    return yield* fail(launchTarget, `npm view exited ${String(result.exitCode)}: ${result.stderr.trim()}`);
  }
  if (!isRuntimeVersion(version)) {
    return yield* fail(launchTarget, `npm view returned an invalid version: ${JSON.stringify(version)}`);
  }
  return { _tag: 'npm', package: pkg, version } satisfies ProviderDistribution;
});

// ---------------------------------------------------------------------------------------------
// Validate / remove directories
// ---------------------------------------------------------------------------------------------

const missingRequiredFiles = Effect.fnUntraced(function* (
  launchTarget: ManagedProviderLaunchTarget,
  runtimeDir: string,
  distribution: ProviderDistribution,
) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  if (ownNpmDistribution(launchTarget, distribution) === undefined) {
    return yield* fail(launchTarget, 'Cataloged runtime does not match this provider');
  }
  const missing: string[] = [];
  for (const relative of requiredRuntimeFiles(launchTarget)) {
    const present = yield* fs.exists(path.join(runtimeDir, relative)).pipe(Effect.orElseSucceed(() => false));
    if (!present) {
      missing.push(relative);
    }
  }
  return missing;
});

/**
 * Delete runtime directories and drop their catalog entries. A failed deletion stays in the catalog as
 * `pending-delete` (retried at startup). The active runtime is never touched. Returns the failures.
 */
export const purgeRuntimes = Effect.fn('purgeRuntimes')(function* (
  launchTarget: ManagedProviderLaunchTarget,
  entries: readonly ProviderRuntimeEntry[],
) {
  const fs = yield* FileSystem;
  const document = yield* readDocument(launchTarget);
  const targets = entries.filter(entry => entry.version !== document.active?.version);
  const failures: { readonly error: string; readonly version: string }[] = [];
  for (const entry of targets) {
    const dir = yield* mapProviderError(
      launchTarget,
      providerRuntimeDir(asTarget(launchTarget), entry.version),
      'Runtime path',
    );
    yield* fs.remove(dir, { force: true, recursive: true }).pipe(
      Effect.catch(error =>
        Effect.sync(() => {
          failures.push({ error: error.message, version: entry.version });
        }),
      ),
    );
  }
  yield* updateDocument(launchTarget, current =>
    Result.gen(function* () {
      let next = current;
      const present = targets.filter(entry => current.catalog.some(candidate => candidate.version === entry.version));
      for (const entry of present) {
        const failure = failures.find(candidate => candidate.version === entry.version);
        next = yield* failure === undefined
          ? removeRuntimeEntry(next, entry.version)
          : markRuntimePendingDelete(next, entry.version, failure.error);
      }
      return next;
    }),
  );
  return failures;
});

/** Startup: remove incomplete attempts, failed attempts and failed deletions recorded in the catalog. */
export const cleanupProviderRuntimes = Effect.fn('cleanupProviderRuntimes')(function* (
  launchTarget: ManagedProviderLaunchTarget,
) {
  const document = yield* readDocument(launchTarget);
  const targets = cleanupTargets(document);
  if (targets.length === 0) {
    return [];
  }
  return yield* purgeRuntimes(launchTarget, targets);
});

// ---------------------------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------------------------

/** Every non-zero exit, spawn failure or missing executable is a failure. */
const runChecked = Effect.fnUntraced(function* (
  launchTarget: ManagedProviderLaunchTarget,
  command: string,
  args: readonly string[],
  detail: string,
) {
  const result = yield* runCapturedProcess(command, args).pipe(
    Effect.mapError(error => fail(launchTarget, `${detail} (spawn: ${error.message})`)),
  );
  if (result.exitCode !== 0) {
    const output = (result.stderr.trim() || result.stdout.trim()).slice(-2000);
    return yield* fail(launchTarget, `${detail} (exit ${String(result.exitCode)}): ${output}`);
  }
});

const installNpm = Effect.fnUntraced(function* (
  launchTarget: NpmProviderId,
  distribution: Extract<ProviderDistribution, { readonly _tag: 'npm' }>,
  runtimeDir: string,
) {
  if (distribution.package !== PROVIDER_NPM_PACKAGES[launchTarget] || !isRuntimeVersion(distribution.version)) {
    return yield* fail(launchTarget, `Refusing to install ${distribution.package}@${distribution.version}`);
  }
  yield* runChecked(
    launchTarget,
    'npm',
    [
      'install',
      '--prefix',
      runtimeDir,
      '--omit=optional',
      '--ignore-scripts',
      `${distribution.package}@${distribution.version}`,
    ],
    'npm install failed',
  );
});

export type DownloadOutcome = {
  /** True when this was the first runtime and it became active. */
  readonly activated: boolean;
  readonly version: string;
};

/**
 * Background Download of an already-resolved descriptor. Never touches the active runtime directory:
 * the attempt is cataloged first, installs into its own directory, and is marked completed only after
 * the process exits and the required files validate. The first completed runtime activates automatically.
 */
export const downloadProviderRuntime = Effect.fn('downloadProviderRuntime')(function* (
  launchTarget: ManagedProviderLaunchTarget,
  distribution: ProviderDistribution,
) {
  if (distribution._tag !== 'npm') {
    return yield* fail(launchTarget, 'Distribution does not match provider');
  }
  const fs = yield* FileSystem;
  const { version } = distribution;
  const runtimeDir = yield* mapProviderError(
    launchTarget,
    providerRuntimeDir(asTarget(launchTarget), version),
    'Runtime path',
  );

  const existing = (yield* readDocument(launchTarget)).catalog.find(entry => entry.version === version);
  if (existing?.state._tag === 'completed') {
    if ((yield* missingRequiredFiles(launchTarget, runtimeDir, existing.distribution)).length === 0) {
      return { activated: false, version } satisfies DownloadOutcome;
    }
    return yield* fail(launchTarget, `Runtime ${version} is cataloged but its files are incomplete`);
  }

  yield* requireNpm(launchTarget);

  // Record the attempt before its directory exists.
  yield* updateDocument(launchTarget, document => beginRuntimeAttempt(document, distribution));

  const attempt = Effect.gen(function* () {
    // Clear leftovers from a previous interrupted attempt of the same version.
    yield* mapProviderError(launchTarget, fs.remove(runtimeDir, { force: true, recursive: true }), 'Clear attempt');
    yield* mapProviderError(
      launchTarget,
      fs.makeDirectory(runtimeDir, { recursive: true }),
      'Create runtime directory',
    );
    yield* installNpm(launchTarget, distribution, runtimeDir);
    const missing = yield* missingRequiredFiles(launchTarget, runtimeDir, distribution);
    if (missing.length > 0) {
      return yield* fail(launchTarget, `Runtime ${version} is missing ${missing.join(', ')}`);
    }
    const document = yield* updateDocument(launchTarget, current =>
      completeRuntimeAttempt(current, version).pipe(
        Result.flatMap(completed =>
          completed.active === null ? setActiveRuntime(completed, version) : Result.succeed(completed),
        ),
      ),
    );
    return { activated: document.active?.version === version, version } satisfies DownloadOutcome;
  });

  // Deletion error of a failed attempt, so the caller sees both errors.
  const cleanupFailure: { message?: string } = {};
  return yield* attempt.pipe(
    Effect.onExit(exit =>
      exit._tag === 'Success'
        ? Effect.void
        : // Failure, defect or cancellation: remove the destination; keep a failed entry only if deletion fails.
          Effect.uninterruptible(
            Effect.gen(function* () {
              const removal = yield* fs.remove(runtimeDir, { force: true, recursive: true }).pipe(Effect.result);
              if (removal._tag === 'Failure') {
                cleanupFailure.message = removal.failure.message;
              }
              yield* updateDocument(launchTarget, current =>
                removal._tag === 'Success'
                  ? removeRuntimeEntry(current, version)
                  : failRuntimeAttempt(current, version, removal.failure.message),
              ).pipe(Effect.ignore);
            }),
          ),
    ),
    Effect.mapError(error =>
      cleanupFailure.message === undefined
        ? error
        : fail(
            launchTarget,
            `${error.message}; cleanup of the runtime directory also failed: ${cleanupFailure.message}`,
          ),
    ),
  );
});

// ---------------------------------------------------------------------------------------------
// Launch resolution
// ---------------------------------------------------------------------------------------------

export type ActiveRuntime = {
  readonly distribution: ProviderDistribution;
  readonly runtimeDir: string;
  readonly version: string;
};

const downloadInstructions = (launchTarget: ManagedProviderLaunchTarget): string =>
  `Download the runtime in Settings > Providers (${launchTarget})`;

/**
 * Re-read `current.json` and return the active, validated runtime. Called before every spawn so a change from
 * another instance is picked up on the next harness start. Missing or incomplete → `MissingLaunchPrerequisite`.
 */
export const resolveActiveRuntime = Effect.fn('resolveActiveRuntime')(function* (
  launchTarget: ManagedProviderLaunchTarget,
) {
  const missing = (message: string) => new MissingLaunchPrerequisite({ executable: launchTarget, message });
  const state = yield* readProviderRuntimeState(asTarget(launchTarget)).pipe(
    Effect.mapError(error => missing(`Provider state is unreadable: ${error.message}`)),
  );
  if (state._tag === 'Missing' || state.document.active === null) {
    return yield* missing(`No ${launchTarget} runtime installed. ${downloadInstructions(launchTarget)}`);
  }
  const { active, catalog } = state.document;
  const entry = catalog.find(candidate => candidate.version === active.version);
  if (entry === undefined) {
    return yield* missing(`Active ${launchTarget} runtime is not cataloged. ${downloadInstructions(launchTarget)}`);
  }
  const runtimeDir = yield* providerRuntimeDir(asTarget(launchTarget), active.version);
  const absent = yield* missingRequiredFiles(launchTarget, runtimeDir, entry.distribution).pipe(
    Effect.mapError(() =>
      missing(
        `Active ${launchTarget} runtime ${active.version} is not a ${launchTarget} npm runtime. ${downloadInstructions(launchTarget)}`,
      ),
    ),
  );
  if (absent.length > 0) {
    return yield* missing(
      `Active ${launchTarget} runtime ${active.version} is incomplete (${absent.join(', ')}). Remove it in Settings > Providers, then Download again`,
    );
  }
  return {
    distribution: entry.distribution,
    runtimeDir,
    version: active.version,
  } satisfies ActiveRuntime;
});

// ---------------------------------------------------------------------------------------------
// Install / Remove (JSON publication; the caller owns the local stop and restart)
// ---------------------------------------------------------------------------------------------

/** Install step 1: publish the chosen completed runtime as active. */
export const activateDownloadedRuntime = Effect.fn('activateDownloadedRuntime')(function* (
  launchTarget: ManagedProviderLaunchTarget,
  version: string,
) {
  yield* updateDocument(launchTarget, document => setActiveRuntime(document, version));
});

/** Remove step 1: publish "no active runtime". Entries stay cataloged until their directories are deleted. */
export const deactivateRuntime = Effect.fn('deactivateRuntime')(function* (launchTarget: ManagedProviderLaunchTarget) {
  yield* updateDocument(launchTarget, document => Result.succeed(clearActiveRuntime(document)));
});

/** After the local provider has stopped: delete every superseded runtime, including never-activated downloads. */
export const purgeSupersededRuntimes = Effect.fn('purgeSupersededRuntimes')(function* (
  launchTarget: ManagedProviderLaunchTarget,
) {
  const document = yield* readDocument(launchTarget);
  return yield* purgeRuntimes(launchTarget, supersededRuntimes(document));
});

/** Remove: after deactivation and the local stop, delete every cataloged runtime directory. */
export const purgeAllRuntimes = Effect.fn('purgeAllRuntimes')(function* (launchTarget: ManagedProviderLaunchTarget) {
  const document = yield* readDocument(launchTarget);
  return yield* purgeRuntimes(launchTarget, document.catalog);
});

export type RuntimeSnapshot = {
  readonly active: string | undefined;
  readonly cleanupFailures: readonly { readonly error: string; readonly version: string }[];
  /** Completed runtimes that are not active. */
  readonly downloaded: readonly string[];
};

/** Read-only view of `current.json` for the UI. Malformed / unreadable state is an error, never an empty view. */
export const readRuntimeSnapshot = Effect.fn('readRuntimeSnapshot')(function* (
  launchTarget: ManagedProviderLaunchTarget,
) {
  const document = yield* readDocument(launchTarget);
  return {
    active: document.active?.version,
    cleanupFailures: document.catalog.flatMap(entry =>
      entry.state._tag === 'pending-delete' || entry.state._tag === 'failed'
        ? [{ error: entry.state.error, version: entry.version }]
        : [],
    ),
    downloaded: downloadedRuntimes(document).map(entry => entry.version),
  } satisfies RuntimeSnapshot;
});

export type ProviderRuntimeInfo = {
  readonly cli: CliState;
  readonly document:
    | { readonly _tag: 'NotLoaded' | 'Unmanaged' }
    | { readonly _tag: 'Read'; readonly snapshot: RuntimeSnapshot }
    | { readonly _tag: 'Unreadable'; readonly message: string };
};

export const readProviderRuntimeInfo = Effect.fnUntraced(function* (launchTarget: AgentLaunchTarget) {
  const { cliName } = PROVIDER_META[launchTarget];
  const cli: CliState =
    cliName === undefined
      ? { _tag: 'NotRequired' }
      : yield* findExecutableOnPath(cliName).pipe(
          Effect.map((found): CliState =>
            found._tag === 'Some' ? { _tag: 'Found', path: found.value } : { _tag: 'Missing' },
          ),
        );
  if (!isManagedProvider(launchTarget)) return { cli, document: { _tag: 'Unmanaged' } } satisfies ProviderRuntimeInfo;
  const snapshot = yield* readRuntimeSnapshot(launchTarget).pipe(Effect.result);
  return {
    cli,
    document:
      snapshot._tag === 'Success'
        ? { _tag: 'Read', snapshot: snapshot.success }
        : { _tag: 'Unreadable', message: snapshot.failure.message },
  } satisfies ProviderRuntimeInfo;
});

/** Startup: remove incomplete attempts and failed deletions for every managed provider. Never fails the caller. */
export const runStartupRuntimeCleanup = Effect.fn('runStartupRuntimeCleanup')(function* (
  launchTargets: readonly AgentLaunchTarget[],
) {
  yield* Effect.forEach(
    launchTargets.filter(isManagedProvider),
    launchTarget =>
      cleanupProviderRuntimes(launchTarget).pipe(
        Effect.catchCause(cause =>
          Effect.logWarning('provider runtime startup cleanup failed', cause).pipe(
            annotateLaunchTargetLogs(launchTarget),
          ),
        ),
      ),
    { concurrency: 'unbounded', discard: true },
  );
});
