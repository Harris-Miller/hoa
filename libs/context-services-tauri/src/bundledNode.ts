/**
 * Maps the logical `node` / `npm` commands onto the Bundled Node sidecar (ADR 0028). Pure: `ChildProcessSpawnerLive`
 * supplies `bundled_node_paths` and acts on the result.
 */
import { npmScopeNameFor } from './mapNpmScope.ts';

export interface BundledNodePaths {
  readonly node: string;
  readonly npmCli: string;
}

export type BundledNodeSpawn =
  | { readonly _tag: 'passthrough' }
  | { readonly _tag: 'refused' }
  | { readonly _tag: 'sidecar'; readonly args: readonly string[] };

/** `npm` only runs as one of the three provider operations (same gate as the dev scopes), as `node <npm-cli> …`. */
export const bundledNodeSpawnFor = (
  paths: BundledNodePaths | undefined,
  command: string,
  args: readonly string[],
): BundledNodeSpawn => {
  if (paths === undefined) {
    return { _tag: 'passthrough' };
  }
  switch (command) {
    case 'node':
      return { _tag: 'sidecar', args };
    case 'npm':
      return npmScopeNameFor(args) === undefined
        ? { _tag: 'refused' }
        : { _tag: 'sidecar', args: [paths.npmCli, ...args] };
    default:
      return { _tag: 'passthrough' };
  }
};
