/** HOA runs only in local VS Code windows; any remote (SSH, WSL, container, tunnel) is unsupported. See ADR 0005. */
export const isRemoteWindow = (remoteName: string | undefined): boolean =>
  remoteName !== undefined && remoteName !== '';

export const LOCAL_ONLY_TITLE = 'HOA runs only in local VS Code windows';
export const LOCAL_ONLY_HINT = 'Remote windows are not supported yet. Open this folder in a local window to use HOA.';

export const localOnlyHtml = (): string => `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Harness Orchestrating Agents</title>
    <style>
      body { color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); padding: 12px; }
      p { margin: 0 0 8px; }
    </style>
  </head>
  <body>
    <p><strong>${LOCAL_ONLY_TITLE}</strong></p>
    <p>${LOCAL_ONLY_HINT}</p>
  </body>
</html>`;
