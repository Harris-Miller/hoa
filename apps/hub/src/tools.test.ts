import { assert, it } from '@effect/vitest';
import { HUB_TOOL_NAMES } from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';

import { declaredNames, HubToolkit, issuePaths } from './tools.ts';

it('declares exactly the tools the protocol names', () => {
  assert.deepStrictEqual(Object.keys(HubToolkit.tools).toSorted(), [...HUB_TOOL_NAMES].toSorted());
});

it.effect('logs declared schema paths but redacts dynamic record keys', () =>
  Effect.gen(function* () {
    const bad = { config: { 'PRIVATE-KEY': 1 }, nope: 1 };
    const Schema_ = Schema.Struct({ config: Schema.Record(Schema.String, Schema.String) });
    const error = yield* Schema.decodeUnknownEffect(Schema_)(bad).pipe(Effect.flip);
    const paths = issuePaths(error.issue, declaredNames(Schema_)).join(',');
    assert.include(paths, '/config/*');
    assert.notInclude(paths, 'PRIVATE-KEY');
  }),
);
