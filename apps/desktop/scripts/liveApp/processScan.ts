/**
 * Looks for live processes started with a run's `HOA_HOME`, for runs whose app pid was never recorded.
 *
 * The scan reads every process's environment (`ps axeww`), which may hold secrets, so the output stays in this function:
 * it is searched for one exact `HOA_HOME=` value and never logged, stored or returned. Windows has no way to read another
 * process's environment without native code, and a command-line match would be unreliable (the app takes no arguments), so
 * it reports `unscannable` there and the caller keeps the run.
 */
import { spawnSync } from 'node:child_process';

import { psMentionsHoaHome } from './runEnv.ts';
import type { AppProcessScan } from './runEnv.ts';

export const scanForRunProcesses = (hoaHome: string, platform: NodeJS.Platform = process.platform): AppProcessScan => {
  if (platform === 'win32') {
    return 'unscannable';
  }
  const { stdout, status, error } = spawnSync('ps', ['axeww', '-o', 'pid=,command='], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (error !== undefined || status !== 0) {
    return 'unscannable';
  }
  return psMentionsHoaHome(stdout, hoaHome) ? 'found' : 'none';
};
