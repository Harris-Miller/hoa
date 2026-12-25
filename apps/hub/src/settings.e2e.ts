import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assert, it } from '@effect/vitest';
import { MAX_CLIENT_FRAME_BYTES, SettingsChangedFrame, SettingsChunkFrame } from '@lib/orchestration/protocol';
import { Effect, Schema } from 'effect';
import { TestClock } from 'effect/testing';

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

it.live('restores defaults across windows while preserving Provider enablement, ports and unknown keys', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const file = join(home, 'settings.json');
    writeFileSync(
      file,
      JSON.stringify({
        chatWidth: 'wide',
        providerEnabled: { 'mock-acp': true },
        hubPort: 47821,
        devHubPort: 47822,
        handoffModes: { continue: { seedText: 'override', future: true } },
        future: { enabled: true },
      }),
    );
    const { port } = yield* start(home);
    const first = yield* connect(port, 'first');
    const second = yield* connect(port, 'second');
    yield* changed(first, 0).pipe(Effect.timeout('3 seconds'));
    yield* changed(second, 0).pipe(Effect.timeout('3 seconds'));
    first.send({ type: 'patchSettings', requestId: 'reset', patch: {}, resetPreferences: true });
    const { settings } = yield* changed(second, 1).pipe(Effect.timeout('3 seconds'));
    assert.isUndefined(settings.chatWidth);
    assert.deepStrictEqual(settings.providerEnabled, { 'mock-acp': true });
    assert.deepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), {
      providerEnabled: { 'mock-acp': true },
      hubPort: 47821,
      devHubPort: 47822,
      handoffModes: { continue: { future: true } },
      future: { enabled: true },
    });
  }).pipe(Effect.scoped),
);

it.effect('serializes independent settings edits and preserves hand edits for the next startup', () =>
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
          '\uFEFF{"chatWidth":"full","hiddenCommands":["one","two"],"handoffModes":{"continue":{"seedText":"superseded"},"continue":{"seedText":"disk","future":[9007199254740993,{"value":1e400}]}},"future":{"data":1}}',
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
        const saved = readFileSync(file, 'utf8');
        assert.include(saved, '[9007199254740993,{"value":1e400}]');
        assert.deepStrictEqual(JSON.parse(saved), {
          chatWidth: 'full',
          future: { data: 1 },
          handoffModes: {
            continue: {
              future: [Number('9007199254740993'), { value: Infinity }],
              seedText: 'disk',
              sourceGuidance: 'guidance',
            },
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
  }).pipe(Effect.scoped, TestClock.withLive),
);

const patchSettings = (client: TestClient, requestId: string, patch: object) => {
  client.send({ patch, requestId, type: 'patchSettings' });
  return Effect.promise(() =>
    client.waitFor(frame => frame.type === 'patchSettingsResult' && frame.requestId === requestId),
  );
};

it.effect('only opted-in current sockets can patch settings, and reconnect sees the last committed revision', () =>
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
        commandOverrides: { 'codex-acp': { first: 'hide', second: 'show' }, 'claude-agent-acp': { third: 'hide' } },
        modelOrder: { claude: ['c'], codex: ['a', 'b'] },
      })).status,
      'ok',
    );
    assert.strictEqual(
      (yield* patchSettings(editor, 'unset', {
        chatWidth: null,
        commandOverrides: { 'codex-acp': { first: null } },
        modelOrder: { codex: null },
      })).status,
      'ok',
    );
    assert.deepStrictEqual((yield* changed(editor, 2)).settings, {
      commandOverrides: { 'codex-acp': { second: 'show' }, 'claude-agent-acp': { third: 'hide' } },
      modelOrder: { claude: ['c'] },
    });
    assert.deepStrictEqual(
      editor.received.filter(frame => frame.type === 'settingsChanged').map(frame => frame.revision),
      [0, 1, 2],
    );
    assert.strictEqual(
      (yield* patchSettings(editor, 'reset-provider', { commandOverrides: { 'codex-acp': null } })).status,
      'ok',
    );
    assert.deepStrictEqual((yield* changed(editor, 3)).settings.commandOverrides, {
      'claude-agent-acp': { third: 'hide' },
    });
    const reopened = yield* connect(port, 'editor');
    assert.deepStrictEqual(yield* changed(reopened, 3), yield* changed(editor, 3));
    assert.isFalse(old.received.some(frame => frame.type === 'settingsChanged' && frame.revision !== 0));
    assert.isFalse(legacy.received.some(frame => frame.type === 'settingsChanged'));
  }).pipe(Effect.scoped, TestClock.withLive),
);

const largeSnapshot = Effect.fnUntraced(function* (client: TestClient, revision: number) {
  yield* Effect.promise(() =>
    client.waitFor(
      frame => frame.type === 'settingsChunk' && frame.revision === revision && frame.index === Number(frame.count) - 1,
    ),
  );
  const frames = client.received.filter(frame => frame.type === 'settingsChunk' && frame.revision === revision);
  const decodeChunk = Schema.decodeUnknownSync(SettingsChunkFrame);
  const parts = frames.map(frame => decodeChunk(frame));
  for (const [index, frame] of parts.entries()) {
    assert.strictEqual(frame.count, parts.length);
    assert.strictEqual(frame.index, index);
    assert.isAtMost(Buffer.byteLength(JSON.stringify(frame)), MAX_CLIENT_FRAME_BYTES);
  }
  const json = parts.map(part => part.data).join('');
  assert.isAbove(Buffer.byteLength(json), MAX_CLIENT_FRAME_BYTES);
  return Schema.decodeUnknownSync(Schema.fromJsonString(SettingsChangedFrame))(json);
});

it.effect('delivers settings above the frame limit after accumulated patches, reconnect and Hub restart', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const hiddenCommands = ['a'.repeat(9 * 1024 * 1024)];
    const alwaysHiddenGlobs = ['😀'.repeat(9 * 256 * 1024)];
    const expected = { alwaysHiddenGlobs, hiddenCommands };
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { port } = yield* start(home);
        const editor = yield* connect(port, 'large-settings');
        assert.strictEqual((yield* patchSettings(editor, 'first-large', { hiddenCommands })).status, 'ok');
        assert.strictEqual((yield* patchSettings(editor, 'second-large', { alwaysHiddenGlobs })).status, 'ok');
        const live = yield* largeSnapshot(editor, 2);
        assert.isTrue(live.settings.hiddenCommands?.[0] === hiddenCommands[0]);
        assert.isTrue(live.settings.alwaysHiddenGlobs?.[0] === alwaysHiddenGlobs[0]);
        const result = editor.received.findIndex(frame => frame.requestId === 'second-large');
        const lastChunk = editor.received.findLastIndex(frame => frame.type === 'settingsChunk');
        assert.isAbove(result, lastChunk);
        const reconnected = yield* connect(port, 'large-settings');
        const snapshot = yield* largeSnapshot(reconnected, 2);
        assert.isTrue(snapshot.settings.hiddenCommands?.[0] === hiddenCommands[0]);
        assert.isTrue(snapshot.settings.alwaysHiddenGlobs?.[0] === alwaysHiddenGlobs[0]);
      }),
    );
    const { port } = yield* start(home);
    const editor = yield* connect(port, 'large-settings');
    const snapshot = yield* largeSnapshot(editor, 0);
    assert.isTrue(snapshot.settings.hiddenCommands?.[0] === expected.hiddenCommands[0]);
    assert.isTrue(snapshot.settings.alwaysHiddenGlobs?.[0] === expected.alwaysHiddenGlobs[0]);
  }).pipe(Effect.scoped, TestClock.withLive),
);

it.effect('rejects malformed disk settings and leaves the current snapshot intact', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const file = join(home, 'settings.json');
    writeFileSync(file, '{"chatWidth":"wide"}');
    const { port } = yield* start(home);
    const editor = yield* connect(port, 'editor');
    yield* changed(editor, 0);
    const bytesWithInvalidUtf8 = Buffer.concat([Buffer.from('{"future":"'), Buffer.from([0xff]), Buffer.from('"}')]);
    for (const [index, malformed] of [
      Buffer.from('{invalid json'),
      Buffer.from('{"chatWidth":false}'),
      Buffer.from('[]'),
      bytesWithInvalidUtf8,
    ].entries()) {
      writeFileSync(file, malformed);
      assert.strictEqual(
        (yield* patchSettings(editor, `malformed-${index}`, { chatWidth: 'full' })).status,
        'save-failed',
      );
      assert.deepStrictEqual(readFileSync(file), malformed);
    }
    const reopened = yield* connect(port, 'editor');
    assert.deepStrictEqual((yield* changed(reopened, 0)).settings, { chatWidth: 'wide' });
  }).pipe(Effect.scoped, TestClock.withLive),
);

it.effect('keeps enabled Provider intent after a real launch failure and across Hub restart', () =>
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
  }).pipe(Effect.scoped, TestClock.withLive),
);

it.effect.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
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
    }).pipe(Effect.scoped, TestClock.withLive),
);

it.effect('bounds settings request IDs before decoding or echoing a request', () =>
  Effect.gen(function* () {
    const home = yield* testHome;
    const { port } = yield* start(home);
    const editor = yield* connect(port, 'editor');
    const long = 'x'.repeat(129);
    editor.send({ patch: { chatWidth: 'full' }, requestId: long, type: 'patchSettings' });
    editor.send({ patch: { unknown: true }, requestId: long, type: 'patchSettings' });
    editor.send({ patch: { chatWidth: 'full' }, requestId: '', type: 'patchSettings' });
    const max = 'x'.repeat(128);
    assert.strictEqual((yield* patchSettings(editor, max, { chatWidth: 'wide' })).status, 'ok');
    assert.deepStrictEqual((yield* changed(editor, 1)).settings, { chatWidth: 'wide' });
    assert.deepStrictEqual(
      editor.received.filter(frame => frame.type === 'patchSettingsResult').map(frame => frame.requestId),
      [max],
    );
  }).pipe(Effect.scoped, TestClock.withLive),
);
