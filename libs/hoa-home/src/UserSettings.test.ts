import { assert, describe, it } from '@effect/vitest';
import { Effect, Schema } from 'effect';

import { UserSettingsJsonString } from './UserSettings.ts';

describe('UserSettings provider fields', () => {
  it.effect('round-trips providerEnabled and showProvidersOnStartup, preserving unrelated keys', () =>
    Effect.gen(function* () {
      const input = JSON.stringify({
        providerEnabled: { 'claude-agent-acp': true, 'codex-acp': false },
        showProvidersOnStartup: false,
        extra: 1,
      });
      const decoded = yield* Schema.decodeEffect(UserSettingsJsonString)(input);
      assert.strictEqual(decoded.providerEnabled?.['claude-agent-acp'], true);
      assert.strictEqual(decoded.showProvidersOnStartup, false);
      const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(decoded);
      assert.deepStrictEqual(JSON.parse(encoded), JSON.parse(input));
    }),
  );

  it.effect('round-trips chatMarkdownRenderer and rejects unknown renderers', () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(UserSettingsJsonString)(
        JSON.stringify({ chatMarkdownRenderer: 'tanstack' }),
      );
      assert.strictEqual(decoded.chatMarkdownRenderer, 'tanstack');
      const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(decoded);
      assert.deepStrictEqual(JSON.parse(encoded), { chatMarkdownRenderer: 'tanstack' });
      const unset = yield* Schema.decodeEffect(UserSettingsJsonString)('{}');
      assert.isUndefined(unset.chatMarkdownRenderer);
      const bad = yield* Effect.exit(Schema.decodeEffect(UserSettingsJsonString)('{"chatMarkdownRenderer":"nope"}'));
      assert.isTrue(bad._tag === 'Failure');
    }),
  );

  it.effect('round-trips workstreamsEnabled', () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(UserSettingsJsonString)(JSON.stringify({ workstreamsEnabled: true }));
      assert.strictEqual(decoded.workstreamsEnabled, true);
      const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(decoded);
      assert.deepStrictEqual(JSON.parse(encoded), { workstreamsEnabled: true });
    }),
  );

  it.effect('round-trips hiddenCommands and commandOverrides', () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeUnknownEffect(UserSettingsJsonString)(
        JSON.stringify({ commandOverrides: { 'codex-acp': { caveman: 'show' } }, hiddenCommands: ['caveman'] }),
      );
      assert.deepStrictEqual(decoded.hiddenCommands, ['caveman']);
      assert.deepStrictEqual(decoded.commandOverrides, { 'codex-acp': { caveman: 'show' } });
    }),
  );

  it.effect('round-trips hiddenModels and modelOrder per launch target', () =>
    Effect.gen(function* () {
      const input = JSON.stringify({
        hiddenModels: { 'codex-acp': ['gpt-5-mini'] },
        modelOrder: { 'codex-acp': ['gpt-5', 'gpt-5-mini'] },
      });
      const decoded = yield* Schema.decodeEffect(UserSettingsJsonString)(input);
      assert.deepStrictEqual(decoded.hiddenModels?.['codex-acp'], ['gpt-5-mini']);
      const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(decoded);
      assert.deepStrictEqual(JSON.parse(encoded), JSON.parse(input));
    }),
  );
});

describe('UserSettings handoffModes', () => {
  it.effect('round-trips per-mode source guidance and seed text overrides', () =>
    Effect.gen(function* () {
      const input = JSON.stringify({
        handoffModes: {
          continue: { seedText: 'Go on.' },
          implement_plan: { seedText: 'Be careful.' },
          second_opinion: { seedText: 'Be harsh.', sourceGuidance: 'Cover the risks.' },
        },
        extra: 1,
      });
      const decoded = yield* Schema.decodeEffect(UserSettingsJsonString)(input);
      assert.strictEqual(decoded.handoffModes?.second_opinion?.sourceGuidance, 'Cover the risks.');
      const encoded = yield* Schema.encodeEffect(UserSettingsJsonString)(decoded);
      assert.deepStrictEqual(JSON.parse(encoded), JSON.parse(input));
    }),
  );
});
