import { assert, describe, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';

import { databaseIdentity, MAX_HANDOFF_DOCUMENT_CHARS, SubmitHandoffArgs } from './protocol.ts';

const valid = { currentState: 'half done', goal: 'ship it', nextSteps: 'finish' };
const decode = (input: unknown) => Effect.flip(Schema.decodeUnknownEffect(SubmitHandoffArgs)(input));

describe('submit_handoff arguments', () => {
  it.effect('accepts the required fields alone and with every optional field', () =>
    Effect.gen(function* () {
      yield* Schema.decodeUnknownEffect(SubmitHandoffArgs)(valid);
      yield* Schema.decodeUnknownEffect(SubmitHandoffArgs)({
        ...valid,
        artifacts: 'docs/a.md',
        decisions: 'd',
        notes: 'n',
        openQuestions: 'q',
      });
    }),
  );

  it.effect.each(['goal', 'currentState', 'nextSteps'])('rejects a missing %s', field =>
    Effect.gen(function* () {
      const rest = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));
      assert.include((yield* decode(rest)).message, field);
    }),
  );

  it.effect.each(['goal', 'currentState', 'nextSteps'])('rejects a blank %s, naming it', field =>
    Effect.gen(function* () {
      assert.include((yield* decode({ ...valid, [field]: ' \n ' })).message, `\`${field}\` is required`);
    }),
  );

  it.effect('limits all fields together, saying the limit', () =>
    Effect.gen(function* () {
      const half = 'x'.repeat(MAX_HANDOFF_DOCUMENT_CHARS / 2);
      yield* Schema.decodeUnknownEffect(SubmitHandoffArgs)({ ...valid, goal: half, notes: half.slice(0, -20) });
      const error = yield* decode({ ...valid, goal: half, notes: half });
      assert.include(error.message, `limit is ${MAX_HANDOFF_DOCUMENT_CHARS}`);
    }),
  );
});

describe('databaseIdentity', () => {
  it('is stable, 16 hex digits, and tells database file names apart without containing them', () => {
    const production = databaseIdentity('hoa.sqlite');
    assert.match(production, /^[0-9a-f]{16}$/);
    assert.strictEqual(databaseIdentity('hoa.sqlite'), production);
    const branch = databaseIdentity('hoa-feature-login-1a2b3c4d.sqlite');
    assert.notStrictEqual(branch, production);
    assert.notInclude(branch, 'feature');
  });
});
