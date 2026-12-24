/** What the running extension contributes, read from its own manifest so the dev extension registers its own ids. */
type Manifest = {
  readonly contributes?: {
    readonly commands?: readonly { readonly command: string }[];
    readonly views?: Readonly<Record<string, readonly { readonly id: string }[]>>;
  };
  readonly name?: string;
};

export const resolveExtensionManifest = (manifest: Manifest) => ({
  focusCommand: manifest.contributes?.commands?.[0]?.command ?? 'hoa.focus',
  /** The dev extension, whose webview uses `~/.hoa-dev`. */
  isDevProfile: manifest.name === 'hoa-vscode-dev',
  viewId: Object.values(manifest.contributes?.views ?? {})[0]?.[0]?.id ?? 'hoa.sidebar',
});
