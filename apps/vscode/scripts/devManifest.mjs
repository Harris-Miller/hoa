/**
 * The manifest of the development extension (`harris-miller.hoa-vscode-dev`): the production one with its own name,
 * view, command and version, so VS Code runs both side by side.
 */
export const devManifest = (manifest, version) => {
  const { 'vscode:prepublish': _prepublish, ...scripts } = manifest.scripts ?? {};
  return {
    ...manifest,
    contributes: {
      ...manifest.contributes,
      commands: [{ command: 'hoa-dev.focus', title: 'Focus Sidebar', category: 'HOA Dev' }],
      views: { 'hoa-dev': [{ type: 'webview', id: 'hoa-dev.sidebar', name: 'HOA Dev' }] },
      viewsContainers: { secondarySidebar: [{ id: 'hoa-dev', title: 'HOA Dev', icon: 'resources/icon.svg' }] },
    },
    displayName: 'Harness Orchestrating Agents (Dev)',
    name: 'hoa-vscode-dev',
    scripts,
    version,
  };
};
