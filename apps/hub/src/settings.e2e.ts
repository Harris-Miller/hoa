import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, it } from '@effect/vitest';
import { SettingsChangedFrame } from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';

import { connectTestClient, startHub, testClientQuery, testHubDatabase } from './testing.ts';
import type { TestClient } from './testing.ts';

const start = (home: string) =>
  startHub({
    ...testHubDatabase(home),
    harness: { keepAwake: false },
    home,
    idleGrace: '30 seconds',
    port: 0,
    secret: 'test-secret',
  }).pipe(Effect.tap(hub => hub.awaitStartup));

const connect = (port: number, windowId: string) =>
  connectTestClient(port, `${testClientQuery()}&windowId=${windowId}&settings=1`);

const changed = (client: TestClient, revision: number) =>
  Effect.promise(() => client.waitFor(frame => frame.type === 'settingsChanged' && frame.revision === revision)).pipe(
    Effect.map(Schema.decodeUnknownSync(SettingsChangedFrame)),
  );

const testHome = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), 'hoa-settings-'))),
  path =>
    Effect.sync(() => {
      rmSync(path, { force: true, recursive: true });
    }),
);

it.live('serializes independent settings edits and preserves hand edits for the next startup', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const file = join(home, 'settings.json');
    writeFileSync(
      file,
      '{"chatWidth":"wide","hiddenCommands":["one","two"],"handoffModes":{"continue":{"seedText":"boot"}}}',
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { port } = yield* start(home);
        const first = yield* connect(port, 'first');
        const second = yield* connect(port, 'second');
        assert.deepStrictEqual((yield* changed(first, 0)).settings, {
          chatWidth: 'wide',
          handoffModes: { continue: { seedText: 'boot' } },
          hiddenCommands: ['one', 'two'],
        });
        writeFileSync(
          file,
          '{"chatWidth":"full","hiddenCommands":["one","two"],"handoffModes":{"continue":{"seedText":"disk","future":42}},"future":{"data":1}}',
        );
        first.send({
          type: 'patchSettings',
          requestId: 'first',
          patch: { hiddenCommands: ['three'], handoffModes: { continue: { sourceGuidance: 'guidance' } } },
        });
        second.send({
          type: 'patchSettings',
          requestId: 'second',
          patch: { modelOrder: { codex: ['a'] }, handoffModes: { fresh_start: { seedText: 'fresh' } } },
        });
        const live = yield* changed(first, 2);
        assert.deepStrictEqual(live, yield* changed(second, 2));
        assert.deepStrictEqual(live.settings, {
          chatWidth: 'wide',
          handoffModes: {
            continue: { seedText: 'boot', sourceGuidance: 'guidance' },
            fresh_start: { seedText: 'fresh' },
          },
          hiddenCommands: ['three'],
          modelOrder: { codex: ['a'] },
        });
        assert.deepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), {
          chatWidth: 'full',
          future: { data: 1 },
          handoffModes: {
            continue: { future: 42, seedText: 'disk', sourceGuidance: 'guidance' },
            fresh_start: { seedText: 'fresh' },
          },
          hiddenCommands: ['three'],
          modelOrder: { codex: ['a'] },
        });
      }),
    );
    const { port } = yield* start(home);
    const reconnected = yield* connect(port, 'first');
    assert.strictEqual((yield* changed(reconnected, 0)).settings.chatWidth, 'full');
  }).pipe(Effect.scoped),
);

const patchSettings = (client: TestClient, requestId: string, patch: object) => {
  client.send({ patch, requestId, type: 'patchSettings' });
  return Effect.promise(() =>
    client.waitFor(frame => frame.type === 'patchSettingsResult' && frame.requestId === requestId),
  );
};

it.live('only opted-in current sockets can patch settings, and reconnect sees the last committed revision', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const { port } = yield* start(home);
    const old = yield* connect(port, 'editor');
    yield* changed(old, 0);
    const legacy = yield* connectTestClient(port, `${testClientQuery()}&windowId=legacy`);
    assert.strictEqual((yield* patchSettings(legacy, 'legacy', { chatWidth: 'full' })).status, 'unavailable');
    const editor = yield* connect(port, 'editor');
    yield* changed(editor, 0);
    assert.strictEqual((yield* patchSettings(old, 'old', { chatWidth: 'full' })).status, 'stale-socket');
    assert.strictEqual((yield* patchSettings(editor, 'invalid', { chatWidth: 'unknown' })).status, 'invalid');
    assert.strictEqual((yield* patchSettings(editor, 'unknown', { unknown: true })).status, 'invalid');
    assert.strictEqual(
      (yield* patchSettings(editor, 'set', {
        chatWidth: 'full',
        commandOverrides: { codex: { first: 'hide', second: 'show' } },
        modelOrder: { claude: ['c'], codex: ['a', 'b'] },
      })).status,
      'ok',
    );
    assert.strictEqual(
      (yield* patchSettings(editor, 'unset', {
        chatWidth: null,
        commandOverrides: { codex: { first: null } },
        modelOrder: { codex: null },
      })).status,
      'ok',
    );
    assert.deepStrictEqual((yield* changed(editor, 2)).settings, {
      commandOverrides: { codex: { second: 'show' } },
      modelOrder: { claude: ['c'] },
    });
    assert.deepStrictEqual(
      editor.received.filter(frame => frame.type === 'settingsChanged').map(frame => frame.revision),
      [0, 1, 2],
    );
    const reopened = yield* connect(port, 'editor');
    assert.deepStrictEqual(yield* changed(reopened, 2), yield* changed(editor, 2));
    assert.isFalse(old.received.some(frame => frame.type === 'settingsChanged' && frame.revision !== 0));
    assert.isFalse(legacy.received.some(frame => frame.type === 'settingsChanged'));
  }).pipe(Effect.scoped),
);

it.live('rejects malformed disk settings and leaves the current snapshot intact', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const file = join(home, 'settings.json');
    writeFileSync(file, '{"chatWidth":"wide"}');
    const { port } = yield* start(home);
    const editor = yield* connect(port, 'editor');
    yield* changed(editor, 0);
    for (const malformed of ['{invalid json', '{"chatWidth":false}', '[]']) {
      writeFileSync(file, malformed);
      assert.strictEqual((yield* patchSettings(editor, malformed, { chatWidth: 'full' })).status, 'save-failed');
      assert.strictEqual(readFileSync(file, 'utf8'), malformed);
    }
    const reopened = yield* connect(port, 'editor');
    assert.deepStrictEqual((yield* changed(reopened, 0)).settings, { chatWidth: 'wide' });
  }).pipe(Effect.scoped),
);

it.live('keeps enabled Provider intent after a real launch failure and across Hub restart', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const launchTarget = 'mock-acp';
    const file = join(home, 'settings.json');
    writeFileSync(file, JSON.stringify({ providerEnabled: { [launchTarget]: false } }));
    const previous = process.env.HOA_MOCK_ACP_ENTRY;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.HOA_MOCK_ACP_ENTRY;
        else process.env.HOA_MOCK_ACP_ENTRY = previous;
      }),
    );
    process.env.HOA_MOCK_ACP_ENTRY = join(home, 'missing-agent.ts');
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { port } = yield* start(home);
        const editor = yield* connect(port, 'editor');
        assert.deepStrictEqual((yield* changed(editor, 0)).settings.providerEnabled, { [launchTarget]: false });
        editor.send({ commandId: 'enable', input: { launchTarget }, op: 'enableProvider', type: 'command' });
        assert.deepStrictEqual((yield* changed(editor, 1)).settings.providerEnabled, { [launchTarget]: true });
        const result = yield* Effect.promise(() => editor.waitFor(frame => frame.commandId === 'enable'));
        assert.strictEqual(result.status, 'failed');
        assert.deepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), { providerEnabled: { [launchTarget]: true } });
      }),
    );
    const { port } = yield* start(home);
    const editor = yield* connect(port, 'editor');
    assert.deepStrictEqual((yield* changed(editor, 0)).settings.providerEnabled, { [launchTarget]: true });
  }).pipe(Effect.scoped),
);

it.live.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'keeps the file and live snapshot when atomic replacement cannot write to the Hub home',
  () =>
    Effect.gen(function* () {
      const home = yield* testHome;
      const file = join(home, 'settings.json');
      const original = '{"chatWidth":"wide"}';
      writeFileSync(file, original);
      const { port } = yield* start(home);
      const editor = yield* connect(port, 'editor');
      yield* changed(editor, 0);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              chmodSync(home, 0o500);
            }),
            () =>
              Effect.sync(() => {
                chmodSync(home, 0o700);
              }),
          );
          assert.strictEqual((yield* patchSettings(editor, 'read-only', { chatWidth: 'full' })).status, 'save-failed');
          assert.strictEqual(readFileSync(file, 'utf8'), original);
          const reopened = yield* connect(port, 'editor');
          assert.deepStrictEqual((yield* changed(reopened, 0)).settings, { chatWidth: 'wide' });
        }),
      );
    }).pipe(Effect.scoped),
);
