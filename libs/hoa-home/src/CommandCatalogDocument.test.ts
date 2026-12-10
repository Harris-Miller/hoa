import { assert, describe, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';

import { catalogCommandKey, CommandCatalogDocumentJsonString, mergeCommandCatalog } from './CommandCatalogDocument.ts';

describe('CommandCatalogDocument', () => {
  it.effect('round-trips through JSON', () =>
    Effect.gen(function* () {
      const doc = {
        commands: [
          { description: 'Terse', isSkill: true, name: '$caveman' },
          { isSkill: false, name: 'compact' },
        ],
      };
      const json = yield* Schema.encodeEffect(CommandCatalogDocumentJsonString)(doc);
      assert.deepStrictEqual(yield* Schema.decodeUnknownEffect(CommandCatalogDocumentJsonString)(json), doc);
    }),
  );

  it('keys by bare name', () => {
    assert.strictEqual(catalogCommandKey('$caveman'), 'caveman');
    assert.strictEqual(catalogCommandKey('caveman'), 'caveman');
  });

  it('returns the same reference when nothing changed', () => {
    const known = { commands: [{ description: 'a', isSkill: false, name: 'x' }] };
    assert.strictEqual(mergeCommandCatalog(known, [{ description: 'a', isSkill: false, name: 'x' }]), known);
    assert.strictEqual(mergeCommandCatalog(known, []), known);
  });

  it('keeps a command and a skill of the same bare name as separate entries', () => {
    const known = { commands: [{ isSkill: false, name: 'review' }] };
    const next = mergeCommandCatalog(known, [{ isSkill: true, name: '$review' }]);
    assert.deepStrictEqual(next.commands, [
      { isSkill: false, name: 'review' },
      { isSkill: true, name: '$review' },
    ]);
    assert.strictEqual(
      mergeCommandCatalog(next, [
        { isSkill: false, name: 'review' },
        { isSkill: true, name: '$review' },
      ]),
      next,
    );
  });

  it('unions, never expires, and newer entries win', () => {
    const known = {
      commands: [
        { description: 'old', isSkill: false, name: 'x' },
        { isSkill: true, name: '$gone' },
      ],
    };
    const next = mergeCommandCatalog(known, [
      { description: 'new', isSkill: true, name: 'x' },
      { isSkill: false, name: 'fresh' },
    ]);
    assert.deepStrictEqual(next.commands, [
      { description: 'new', isSkill: true, name: 'x' },
      { isSkill: true, name: '$gone' },
      { isSkill: false, name: 'fresh' },
    ]);
  });
});
