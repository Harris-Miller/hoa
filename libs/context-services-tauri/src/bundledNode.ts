/**
 * Whether the logical `node` / `npm` commands run on the Bundled Node (ADR 0028). Pure: `ChildProcessSpawnerLive`
 * supplies `bundled_node_paths` and acts on the result. The spawn itself is the constrained Rust `spawn_bundled_node`,
 * which re-vets the arguments and resolves every path.
 */
export interface BundledNodePaths {
  readonly node: string;
  readonly npmCli: string;
}

export type BundledNodeSpawn = 'bundled' | 'passthrough';

/** Only these commands need the Bundled Node lookup; any other spawn must not depend on it. */
export const isBundledNodeCommand = (command: string): command is 'node' | 'npm' =>
  command === 'node' || command === 'npm';

/** `node` / `npm` run on the Bundled Node in a packaged build (`paths` present); everything else, and dev, uses PATH. */
export const bundledNodeSpawnFor = (paths: BundledNodePaths | undefined, command: string): BundledNodeSpawn =>
  paths !== undefined && isBundledNodeCommand(command) ? 'bundled' : 'passthrough';
