import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

import { assert, describe, it } from '@effect/vitest';

import { scanForRunProcesses } from './processScan.ts';

const posix = process.platform === 'win32' ? it.skip : it;

describe('scanForRunProcesses', () => {
  it('fails closed on Windows, where another process environment cannot be read', () => {
    assert.strictEqual(scanForRunProcesses(resolve('/x/.hoa'), 'win32'), 'unscannable');
  });

  // Real `ps` against a real child process: macOS and Linux format `ps axeww` differently, so mock nothing.
  posix('finds a live process carrying the home, and not once it is gone or for another home', async () => {
    const home = join(resolve('/tmp'), `hoa-scan-${process.pid}-${Date.now()}`, '.hoa');
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      env: { ...process.env, HOA_HOME: home, HOA_SCAN_TEST_SECRET: 'do-not-leak' },
      stdio: 'ignore',
    });
    try {
      await new Promise<void>((done, fail) => {
        child.once('spawn', () => {
          done();
        });
        child.once('error', fail);
      });
      assert.strictEqual(scanForRunProcesses(home), 'found');
      assert.strictEqual(scanForRunProcesses(`${home}-other`), 'none');
      assert.strictEqual(scanForRunProcesses(join(resolve('/tmp'), 'hoa-scan-absent', '.hoa')), 'none');
    } finally {
      const exited = new Promise<void>(done => {
        child.once('exit', () => {
          done();
        });
      });
      child.kill('SIGKILL');
      await exited;
    }
    assert.strictEqual(scanForRunProcesses(home), 'none');
  });
});
