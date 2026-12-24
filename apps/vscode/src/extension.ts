import { join } from 'node:path';

import { config as loadDotenv } from 'dotenv';
import * as vscode from 'vscode';

import { resolveExtensionManifest } from './extensionManifest';
import { captureStartupOtelEnv } from './host/hostFulfillment';
import { ProcessTracker } from './host/processTracker';
import { isRemoteWindow } from './remoteWindow';
import { SidebarViewProvider } from './sidebarViewProvider';

const processTracker = new ProcessTracker();

export const activate = function (context: vscode.ExtensionContext): void {
  if (context.extensionMode === vscode.ExtensionMode.Development) {
    // Missing file is fine; dotenv does not override existing process.env keys.
    loadDotenv({
      path: join(context.extensionPath, '.env.development'),
      quiet: true,
    });
  }

  const remote = isRemoteWindow(vscode.env.remoteName);
  if (!remote) {
    captureStartupOtelEnv();
  }

  const { focusCommand, isDevProfile, viewId } = resolveExtensionManifest(
    context.extension.packageJSON as Parameters<typeof resolveExtensionManifest>[0],
  );
  const provider = new SidebarViewProvider(context, processTracker, vscode.env.remoteName, isDevProfile);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(viewId, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand(focusCommand, () => vscode.commands.executeCommand(`${viewId}.focus`)),
  );
};

export const deactivate = function (): void {
  processTracker.killAll();
};
