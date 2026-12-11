/**
 * VS Code extension install state: how the Bundled VS Code extension compares with what the VS Code CLI reports
 * installed.
 */
import { VscodeExtension } from '@lib/context-services';
import type { BundledVscodeExtension } from '@lib/context-services';
import { Effect } from 'effect';

export type VscodeExtensionInstallState = 'newer-installed' | 'not-installed' | 'outdated' | 'up-to-date';

type Semver = { readonly core: readonly number[]; readonly pre: readonly string[] };

const parseSemver = (version: string): Semver | undefined => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version.trim());
  return match === null
    ? undefined
    : { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4]?.split('.') ?? [] };
};

const compareIdentifier = (a: string, b: string): number => {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    return Math.sign(Number(a) - Number(b));
  }
  if (aNumeric !== bNumeric) {
    return aNumeric ? -1 : 1;
  }
  return a < b ? -1 : a > b ? 1 : 0;
};

/** A local dev build (`X.Y.Z-local.<unix seconds>`, from `tauri:build:dev`), built on top of release `X.Y.Z`. */
const isLocal = (version: Semver): boolean => version.pre[0] === 'local';

/**
 * Negative when `a` is older than `b`. A prerelease sorts below its release, except a local dev build, which sorts
 * above its release and any other prerelease of it.
 */
const compareSemver = (a: Semver, b: Semver): number => {
  for (const [index, part] of a.core.entries()) {
    const diff = part - (b.core[index] ?? 0);
    if (diff !== 0) {
      return Math.sign(diff);
    }
  }
  if (isLocal(a) !== isLocal(b)) {
    return isLocal(a) ? 1 : -1;
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  }
  for (const [index, part] of a.pre.entries()) {
    const other = b.pre[index];
    if (other === undefined) {
      return 1;
    }
    const diff = compareIdentifier(part, other);
    if (diff !== 0) {
      return diff;
    }
  }
  return a.pre.length === b.pre.length ? 0 : -1;
};

export type VscodeExtensionVersionOrder = 'bundled-newer' | 'bundled-older' | 'same' | 'unknown';

/**
 * How the bundled version orders against the installed one. `unknown` is any difference semver cannot order: an
 * unparseable version, or versions differing only in build metadata (ignored by semver precedence).
 */
export const compareExtensionVersions = (bundled: string, installed: string): VscodeExtensionVersionOrder => {
  if (installed.trim() === bundled.trim()) {
    return 'same';
  }
  const bundledVersion = parseSemver(bundled);
  const installedVersion = parseSemver(installed);
  if (bundledVersion === undefined || installedVersion === undefined) {
    return 'unknown';
  }
  const order = compareSemver(installedVersion, bundledVersion);
  return order === 0 ? 'unknown' : order < 0 ? 'bundled-newer' : 'bundled-older';
};

/** Any version differing from the bundled one, even if unorderable, counts as `outdated` so the bundled extension is offered. */
export const vscodeExtensionInstallState = (
  bundled: string,
  installed: string | undefined,
): VscodeExtensionInstallState => {
  if (installed === undefined) {
    return 'not-installed';
  }
  const order = compareExtensionVersions(bundled, installed);
  return order === 'same' ? 'up-to-date' : order === 'bundled-older' ? 'newer-installed' : 'outdated';
};

/** The launch-time dialog returns for any installed version differing from the bundled one, unless that bundled version was skipped. */
export const shouldOfferExtensionUpdate = (
  state: VscodeExtensionInstallState,
  bundledVersion: string,
  skippedVersion: string | undefined,
): boolean => (state === 'outdated' || state === 'newer-installed') && skippedVersion !== bundledVersion;

/** What the VS Code extension row renders. `Hidden` also covers any host failure: the feature is best-effort. */
export type VscodeExtensionAvailability =
  | { readonly _tag: 'Hidden' }
  /** VS Code is installed but no CLI works (none found, or it cannot list extensions): show the `.vsix` path and "Install from VSIX..." steps. */
  | { readonly _tag: 'ManualInstall'; readonly bundled: BundledVscodeExtension }
  | {
      readonly _tag: 'Ready';
      readonly bundled: BundledVscodeExtension;
      readonly installed: string | undefined;
      readonly state: VscodeExtensionInstallState;
    };

const HIDDEN: VscodeExtensionAvailability = { _tag: 'Hidden' };

/** Hidden unless the Host supports it, bundles the `.vsix` (not `tauri dev`) and finds VS Code. */
export const loadVscodeExtensionAvailability: Effect.Effect<VscodeExtensionAvailability, never, VscodeExtension> =
  Effect.gen(function* () {
    const extension = yield* VscodeExtension;
    if (!extension.supported) {
      return HIDDEN;
    }
    const bundled = yield* extension.bundled;
    if (bundled === undefined) {
      return HIDDEN;
    }
    const detection = yield* extension.detect;
    switch (detection._tag) {
      case 'NotFound':
        return HIDDEN;
      case 'AppOnly':
        return { _tag: 'ManualInstall', bundled } satisfies VscodeExtensionAvailability;
      case 'Cli':
        // A CLI that cannot list extensions is as good as none: fall back to the manual steps.
        return yield* extension.installedVersion.pipe(
          Effect.match({
            onFailure: (): VscodeExtensionAvailability => ({ _tag: 'ManualInstall', bundled }),
            onSuccess: (installed): VscodeExtensionAvailability => ({
              _tag: 'Ready',
              bundled,
              installed,
              state: vscodeExtensionInstallState(bundled.version, installed),
            }),
          }),
        );
    }
  }).pipe(
    Effect.catch(error =>
      Effect.logWarning('VS Code extension status unavailable', error.message).pipe(Effect.as(HIDDEN)),
    ),
  );
