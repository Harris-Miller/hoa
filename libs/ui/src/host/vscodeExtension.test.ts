import { assert, describe, it } from '@effect/vitest';
import { VscodeExtension, VscodeExtensionFailed } from '@lib/context-services';
import type { VscodeDetection } from '@lib/context-services';
import { Effect, Layer } from 'effect';

import {
  compareExtensionVersions,
  loadVscodeExtensionAvailability,
  shouldOfferExtensionUpdate,
  vscodeExtensionInstallState,
} from './vscodeExtension.ts';

describe('vscodeExtensionInstallState', () => {
  it('is not-installed when nothing is installed', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.1.0', undefined), 'not-installed');
  });

  it('compares numerically, not lexically', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.1.0', '0.1.0'), 'up-to-date');
    assert.strictEqual(vscodeExtensionInstallState('0.10.0', '0.9.0'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.9.0', '0.10.0'), 'newer-installed');
    assert.strictEqual(vscodeExtensionInstallState('1.0.0', '0.99.99'), 'outdated');
  });

  it('orders a prerelease below its release', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.1.0', '0.1.0-alpha.1'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.1.0-alpha.1', '0.1.0'), 'newer-installed');
    assert.strictEqual(vscodeExtensionInstallState('0.1.0-alpha.2', '0.1.0-alpha.10'), 'newer-installed');
  });

  it('orders a local dev build above its release and other prereleases, and by timestamp among local builds', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.0.0-local.1796406177', '0.0.0'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.0.0', '0.0.0-local.1796406177'), 'newer-installed');
    assert.strictEqual(vscodeExtensionInstallState('0.1.0-local.1796406177', '0.1.0-alpha.1'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.0.0-local.1796406177', '0.0.0-local.999'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.0.0-local.999', '0.0.0-local.1796406177'), 'newer-installed');
    assert.strictEqual(vscodeExtensionInstallState('0.1.0', '0.0.0-local.1796406177'), 'outdated');
  });

  it('treats an unparseable installed version as outdated', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.1.0', 'garbage'), 'outdated');
  });

  it('treats versions differing only in build metadata as different, with unknown order', () => {
    assert.strictEqual(vscodeExtensionInstallState('0.1.0+b', '0.1.0+a'), 'outdated');
    assert.strictEqual(vscodeExtensionInstallState('0.1.0+a', '0.1.0+a'), 'up-to-date');
    assert.strictEqual(compareExtensionVersions('0.1.0+b', '0.1.0+a'), 'unknown');
    assert.strictEqual(compareExtensionVersions('0.1.0', 'garbage'), 'unknown');
    assert.strictEqual(compareExtensionVersions('0.2.0', '0.1.0'), 'bundled-newer');
    assert.strictEqual(compareExtensionVersions('0.1.0', '0.2.0'), 'bundled-older');
  });
});

describe('shouldOfferExtensionUpdate', () => {
  it('offers outdated and newer-installed, and not for the skipped bundled version', () => {
    assert.isTrue(shouldOfferExtensionUpdate('outdated', '0.2.0', undefined));
    assert.isTrue(shouldOfferExtensionUpdate('outdated', '0.2.0', '0.1.0'));
    assert.isFalse(shouldOfferExtensionUpdate('outdated', '0.2.0', '0.2.0'));
    assert.isFalse(shouldOfferExtensionUpdate('up-to-date', '0.2.0', undefined));
    assert.isFalse(shouldOfferExtensionUpdate('not-installed', '0.2.0', undefined));
    assert.isTrue(shouldOfferExtensionUpdate('newer-installed', '0.2.0', undefined));
    assert.isFalse(shouldOfferExtensionUpdate('newer-installed', '0.2.0', '0.2.0'));
  });
});

const bundled = { path: '/resources/hoa-vscode.vsix', version: '0.2.0' };

const hostWith = (overrides: Partial<VscodeExtension>) =>
  Layer.succeed(VscodeExtension, {
    bundled: Effect.succeed(bundled),
    detect: Effect.succeed<VscodeDetection>({ _tag: 'Cli', path: '/usr/bin/code' }),
    installBundled: Effect.void,
    installedVersion: Effect.succeed('0.1.0'),
    supported: true,
    ...overrides,
  });

describe('loadVscodeExtensionAvailability', () => {
  const load = (overrides: Partial<VscodeExtension>) =>
    loadVscodeExtensionAvailability.pipe(Effect.provide(hostWith(overrides)));

  it.effect('is ready with the install state when VS Code has a CLI', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* load({}), { _tag: 'Ready', bundled, installed: '0.1.0', state: 'outdated' });
      assert.deepStrictEqual(yield* load({ installedVersion: Effect.succeed(undefined) }), {
        _tag: 'Ready',
        bundled,
        installed: undefined,
        state: 'not-installed',
      });
    }),
  );

  it.effect('offers manual steps when VS Code has no working CLI', () =>
    Effect.gen(function* () {
      const detect: Effect.Effect<VscodeDetection> = Effect.succeed({ _tag: 'AppOnly' });
      assert.deepStrictEqual(yield* load({ detect }), { _tag: 'ManualInstall', bundled });
      const installedVersion = Effect.fail(new VscodeExtensionFailed({ message: 'boom' }));
      assert.deepStrictEqual(yield* load({ installedVersion }), { _tag: 'ManualInstall', bundled });
    }),
  );

  it.effect('is hidden when unsupported, not bundled, or VS Code is not detected', () =>
    Effect.gen(function* () {
      for (const overrides of [
        { supported: false },
        { bundled: Effect.succeed(undefined) },
        { detect: Effect.succeed<VscodeDetection>({ _tag: 'NotFound' }) },
      ]) {
        assert.deepStrictEqual(yield* load(overrides), { _tag: 'Hidden' });
      }
    }),
  );

  it.effect('is hidden when bundled or detect fail', () =>
    Effect.gen(function* () {
      const failure = Effect.fail(new VscodeExtensionFailed({ message: 'boom' }));
      assert.deepStrictEqual(yield* load({ bundled: failure }), { _tag: 'Hidden' });
      assert.deepStrictEqual(yield* load({ detect: failure }), { _tag: 'Hidden' });
    }),
  );
});
