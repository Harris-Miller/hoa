/**
 * A Spawned subagent starts with its parent's cwd and Additional directories unless the call overrides them; the
 * directories are sent only when the child's Agent is capable.
 */
import { posix } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';

import type { SessionRequest } from '../atoms/fakeAgent.testing.ts';
import { setup } from './spawnSubagent.testing.ts';

// The test host layer (mockHostLayer) provides the POSIX Path service, so paths are built with `posix` helpers
// (never platform `path`) to stay valid on Windows runners too.
const abs = (...segments: string[]) => posix.resolve('/', ...segments);
const LIB_A = abs('lib', 'a');
const LIB_B = abs('lib', 'b');
const X = abs('x');
const OTHER = abs('other');

describe('spawn_subagent Additional directories', () => {
  it.effect.each([
    { capable: true, sent: [LIB_A, LIB_B] },
    { capable: false, sent: undefined },
  ])('the child inherits the parent list (child Agent capable: $capable)', ({ capable, sent }) =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: capable, requests });
      h.setParent({ additionalDirectories: [LIB_A, LIB_B] });

      yield* h.spawn({ runInBackground: true });

      assert.deepStrictEqual(requests[0].params.additionalDirectories, sent);
      assert.strictEqual(requests[0].params.cwd, abs('w'));
    }).pipe(Effect.scoped),
  );

  it.effect('a parent without Additional directories spawns a child without them', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: true, requests });

      yield* h.spawn({ runInBackground: true });

      assert.isFalse('additionalDirectories' in requests[0].params);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { capable: true, sent: [X] },
    { capable: false, sent: undefined },
  ])('an explicit list replaces the parent list (child Agent capable: $capable)', ({ capable, sent }) =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: capable, requests });
      h.setParent({ additionalDirectories: [LIB_A] });

      yield* h.spawn({ additionalDirectories: [X], runInBackground: true });

      assert.deepStrictEqual(requests[0].params.additionalDirectories, sent);
    }).pipe(Effect.scoped),
  );

  it.effect('an explicit empty list clears the inherited directories', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: true, requests });
      h.setParent({ additionalDirectories: [LIB_A] });

      yield* h.spawn({ additionalDirectories: [], runInBackground: true });

      assert.isFalse('additionalDirectories' in requests[0].params);
    }).pipe(Effect.scoped),
  );

  it.effect('cwd overrides the parent cwd and leaves the directories inherited', () =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: true, requests });
      h.setParent({ additionalDirectories: [LIB_A] });

      yield* h.spawn({ cwd: OTHER, runInBackground: true });

      assert.strictEqual(requests[0].params.cwd, OTHER);
      assert.deepStrictEqual(requests[0].params.additionalDirectories, [LIB_A]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([{ capable: true }, { capable: false }])(
    'a NUL-containing path is refused before any session starts (child Agent capable: $capable)',
    ({ capable }) =>
      Effect.gen(function* () {
        const requests: SessionRequest[] = [];
        const h = yield* setup({ additionalDirectories: capable, requests });

        const result = yield* h.spawn({ additionalDirectories: [abs('a\0b')], runInBackground: true });

        assert.isTrue(result.isError);
        assert.strictEqual(requests.length, 0);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { args: { cwd: 'relative/dir' } },
    { args: { cwd: '' } },
    { args: { additionalDirectories: [LIB_A, 'rel'] } },
    { args: { cwd: abs('bad\0dir') } },
    { args: { additionalDirectories: [LIB_A, abs('bad\0dir')] } },
  ])('a relative, empty or NUL-containing path is refused before any session starts ($args)', ({ args }) =>
    Effect.gen(function* () {
      const requests: SessionRequest[] = [];
      const h = yield* setup({ additionalDirectories: true, requests });

      const result = yield* h.spawn({ ...args, runInBackground: true });

      assert.isTrue(result.isError);
      assert.strictEqual(requests.length, 0);
    }).pipe(Effect.scoped),
  );
});
