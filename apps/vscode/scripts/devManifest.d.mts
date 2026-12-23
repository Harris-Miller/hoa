export function devManifest<Manifest extends object>(
  manifest: Manifest,
  version: string,
): Manifest & {
  readonly contributes: {
    readonly commands: readonly { readonly command: string }[];
    readonly views: Readonly<Record<string, readonly { readonly id: string }[]>>;
  };
  readonly name: string;
  readonly scripts: object;
  readonly version: string;
};
