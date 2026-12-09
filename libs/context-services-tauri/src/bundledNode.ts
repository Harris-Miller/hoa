/**
 * Maps the logical `node` / `npm` commands onto the Bundled Node sidecar (ADR 0028). Pure: `ChildProcessSpawnerLive`
 * supplies `bundled_node_paths` and acts on the result.
 */
export interface BundledNodePaths {
  readonly node: string;
  readonly npmCli: string;
}

export type BundledNodeSpawn =
  | { readonly _tag: 'passthrough' }
  | { readonly _tag: 'sidecar'; readonly args: readonly string[] };

/** `node` runs on the sidecar; `npm` as `node <npm-cli> …`. The caller has already vetted `npm` args against the allowlist. */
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
      return { _tag: 'sidecar', args: [paths.npmCli, ...args] };
    default:
      return { _tag: 'passthrough' };
  }
};
