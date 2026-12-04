// `vscode:prepublish` (run by `vsce package`): a production build, or a development-mode build for a local dev package
// (`HOA_LOCAL_VERSION` set by the root `pnpm run tauri:build:dev`).
import { spawnSync } from 'node:child_process';

const { status } = spawnSync('pnpm', ['run', process.env.HOA_LOCAL_VERSION ? 'build:dev' : 'build'], {
  shell: process.platform === 'win32',
  stdio: 'inherit',
});
process.exit(status ?? 1);
