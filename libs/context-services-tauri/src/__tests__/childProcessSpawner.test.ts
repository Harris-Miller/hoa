import { join, resolve } from 'node:path';

import { assert, describe, it, layer } from '@effect/vitest';
import { OS } from '@lib/context-services';
import { invoke } from '@tauri-apps/api/core';
import { Effect, Exit, Layer, Option, Redacted, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { beforeEach, vi } from 'vitest';

import { ChildProcessSpawnerLive } from '../ChildProcessSpawnerLive.ts';

const writes: number[][] = [];
const kills: number[] = [];
const commands: { args: string[]; env: Record<string, string> | undefined }[] = [];

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: ((message: unknown) => void) | undefined;
  },
  invoke: vi.fn(() => Promise.resolve()),
}));

const mockedInvoke = vi.mocked(invoke);

beforeEach(() => {
  writes.length = 0;
  kills.length = 0;
  commands.length = 0;
  mockedInvoke.mockClear();
  mockedInvoke.mockResolvedValue(undefined);
});

vi.mock('@tauri-apps/plugin-shell', () => {
  type Listener = (arg: unknown) => void;

  class MockEmitter {
    readonly listeners = new Map<string, Listener[]>();

    emit(event: string, arg: unknown): void {
      for (const listener of this.listeners.get(event) ?? []) {
        listener(arg);
      }
    }

    on(event: string, listener: Listener): this {
      const list = this.listeners.get(event) ?? [];
      list.push(listener);
      this.listeners.set(event, list);
      return this;
    }
  }

  class MockChild {
    readonly pid: number;

    constructor(pid: number) {
      this.pid = pid;
    }

    async kill(): Promise<void> {
      kills.push(this.pid);
      await Promise.resolve();
    }

    async write(data: number[]): Promise<void> {
      writes.push(data);
      await Promise.resolve();
    }
  }

  class MockCommand extends MockEmitter {
    readonly stderr = new MockEmitter();
    readonly stdout = new MockEmitter();

    static create(_program: string, args: string[] = [], options?: { env?: Record<string, string> }): MockCommand {
      commands.push({ args, env: options?.env });
      return new MockCommand();
    }

    async spawn(): Promise<MockChild> {
      setTimeout(() => {
        // Match Tauri IPC: raw encoding delivers number[], not Uint8Array.
        this.stdout.emit('data', Array.from(new TextEncoder().encode('hello\n')));
        this.emit('close', { code: 0, signal: null });
      }, 10);
      return await Promise.resolve(new MockChild(99));
    }
  }

  return { Command: MockCommand };
});

describe('ChildProcessSpawnerLive', () => {
  const OsTest = Layer.succeed(OS, {
    arch: () => 'arm64',
    cwd: () => '/tmp',
    env: () => ({ CURSOR_API_KEY: 'test-key', PATH: '/usr/bin' }),
    homedir: () => '/home/operator',
    platform: () => 'linux',
  });
  const SpawnerTestLive = ChildProcessSpawnerLive.pipe(Layer.provide(OsTest));

  layer(SpawnerTestLive)(t => {
    t.effect('spawns, reads one stdout chunk, and observes exit code', () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const handle = yield* spawner.spawn(
          ChildProcess.make('agent', [Redacted.make('acp')], { cwd: '/tmp', env: { TOKEN: Redacted.make('secret') } }),
        );
        assert.deepStrictEqual(commands[0], { args: ['acp'], env: { TOKEN: 'secret' } });
        assert.strictEqual(handle.pid, 99);
        const first = yield* Stream.runHead(handle.stdout);
        assert.isTrue(Option.isSome(first));
        assert.strictEqual(new TextDecoder().decode(Option.getOrThrow(first)), 'hello\n');
        assert.strictEqual(yield* handle.exitCode, 0);
      }),
    );

    t.effect('string completes when the process closes (stdout queue ends)', () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const stdout = yield* spawner.string(ChildProcess.make('agent', ['acp'], { cwd: '/tmp' }));
        assert.strictEqual(stdout, 'hello\n');
      }),
    );

    t.effect('lines splits stdout after process close', () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const lines = yield* spawner.lines(ChildProcess.make('agent', ['acp'], { cwd: '/tmp' }));
        assert.deepStrictEqual([...lines], ['hello']);
      }),
    );

    t.effect('stdin writes bytes to the Tauri child', () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const handle = yield* spawner.spawn(ChildProcess.make('git', ['status']));
        yield* Stream.run(Stream.make(new TextEncoder().encode('ping')), handle.stdin);
        assert.deepStrictEqual(writes[0], Array.from(new TextEncoder().encode('ping')));
        yield* handle.kill();
        assert.deepStrictEqual(kills, [99]);
      }),
    );

    t.effect('tracks spawned pid with the host so reload can reap orphans', () =>
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const handle = yield* spawner.spawn(ChildProcess.make('agent', ['acp'], { cwd: '/tmp' }));
        assert.strictEqual(handle.pid, 99);
        assert.isTrue(
          mockedInvoke.mock.calls.some(
            ([command, args]) => command === 'track_child_process' && (args as { pid: number }).pid === 99,
          ),
        );

        yield* handle.kill();
        assert.isTrue(
          mockedInvoke.mock.calls.some(
            ([command, args]) => command === 'untrack_child_process' && (args as { pid: number }).pid === 99,
          ),
        );
      }),
    );
  });

  const NODE_PATHS = { node: join(resolve('app'), 'node'), npmCli: join(resolve('app'), 'npm', 'npm-cli.js') };
  type RustCall = { command: string; payload: Record<string, unknown> };
  /** Mocks the host: `bundled_node_paths` answers `lookup`; `spawn_bundled_node` records its payload and exits 0. */
  const mockHost = (lookup: () => Promise<unknown>) => {
    const rustCalls: RustCall[] = [];
    mockedInvoke.mockImplementation((command, payload) => {
      if (command === 'bundled_node_paths') {
        return lookup();
      }
      if (command === 'spawn_bundled_node') {
        const record = payload as Record<string, unknown> & { onEvent: { onmessage: (m: unknown) => void } };
        rustCalls.push({ command, payload: record });
        setTimeout(() => {
          record.onEvent.onmessage({ data: Array.from(new TextEncoder().encode('ok\n')), event: 'stdout' });
          record.onEvent.onmessage({ data: { code: 0 }, event: 'exit' });
        }, 5);
        return Promise.resolve(42);
      }
      return Promise.resolve(undefined);
    });
    return rustCalls;
  };
  const bundledLookups = () => mockedInvoke.mock.calls.filter(([command]) => command === 'bundled_node_paths').length;

  // The Bundled Node lookup is remembered per Layer build, so each test below provides its own fresh spawner.
  it.effect('runs node through the constrained spawn_bundled_node command when the host reports a Bundled Node', () =>
    Effect.gen(function* () {
      const rustCalls = mockHost(() => Promise.resolve(NODE_PATHS));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const output = yield* spawner.string(ChildProcess.make('node', ['hub.mjs'], { cwd: '/tmp' }));
      assert.strictEqual(output, 'ok\n');
      assert.strictEqual(commands.length, 0);
      assert.deepStrictEqual(
        { ...rustCalls[0]?.payload, onEvent: undefined },
        { args: ['hub.mjs'], command: 'node', cwd: '/tmp', env: {}, onEvent: undefined },
      );
    }).pipe(Effect.provide(SpawnerTestLive)),
  );

  it.effect('refuses npm arguments outside the provider operations before reaching the host', () =>
    Effect.gen(function* () {
      const rustCalls = mockHost(() => Promise.resolve(NODE_PATHS));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const exit = yield* Effect.exit(spawner.string(ChildProcess.make('npm', ['install', 'left-pad'])));
      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(rustCalls.length, 0);
    }).pipe(Effect.provide(SpawnerTestLive)),
  );

  it.effect('fails the spawn, without a PATH fallback, when the Bundled Node lookup fails', () =>
    Effect.gen(function* () {
      const rustCalls = mockHost(() => Promise.reject(new Error('missing')));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const exit = yield* Effect.exit(spawner.string(ChildProcess.make('node', ['--version'], { cwd: '/tmp' })));
      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(commands.length, 0);
      assert.strictEqual(rustCalls.length, 0);
    }).pipe(Effect.provide(SpawnerTestLive)),
  );

  it.effect('does not look up the Bundled Node for other commands such as fd', () =>
    Effect.gen(function* () {
      mockHost(() => Promise.reject(new Error('missing')));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      yield* spawner.string(ChildProcess.make('fd', ['x'], { cwd: '/tmp' }));
      assert.strictEqual(commands.length, 1);
      assert.strictEqual(bundledLookups(), 0);
    }).pipe(Effect.provide(SpawnerTestLive)),
  );

  it.effect('retries the Bundled Node lookup after a failure', () =>
    Effect.gen(function* () {
      let attempts = 0;
      const rustCalls = mockHost(() => {
        attempts += 1;
        return attempts === 1 ? Promise.reject(new Error('missing')) : Promise.resolve(NODE_PATHS);
      });
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const first = yield* Effect.exit(spawner.string(ChildProcess.make('node', ['--version'], { cwd: '/tmp' })));
      assert.isTrue(Exit.isFailure(first));
      yield* spawner.string(ChildProcess.make('node', ['--version'], { cwd: '/tmp' }));
      assert.strictEqual(rustCalls.length, 1);
    }).pipe(Effect.provide(SpawnerTestLive)),
  );

  it.effect('passes through to PATH when the host reports no Bundled Node (dev)', () =>
    Effect.gen(function* () {
      const rustCalls = mockHost(() => Promise.resolve(null));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      yield* spawner.string(ChildProcess.make('node', ['hub.mjs'], { cwd: '/tmp' }));
      assert.strictEqual(commands.length, 1);
      assert.strictEqual(rustCalls.length, 0);
    }).pipe(Effect.provide(SpawnerTestLive)),
  );
});
