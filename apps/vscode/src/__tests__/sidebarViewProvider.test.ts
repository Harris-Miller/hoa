import { assert, describe, it } from '@effect/vitest';
import { vi } from 'vitest';

import { isRemoteWindow, LOCAL_ONLY_HINT, LOCAL_ONLY_TITLE } from '../remoteWindow.ts';

const serveHostIpc = vi.hoisted(() => vi.fn(() => () => {}));
const makeHostIpcFulfillment = vi.hoisted(() => vi.fn());
const onDidChangeWorkspaceFolders = vi.hoisted(() => vi.fn(() => ({ dispose: () => {} })));

vi.mock('@lib/context-services-vscode-webview/protocol', () => ({ serveHostIpc }));
vi.mock('../host/hostFulfillment.ts', () => ({ makeHostIpcFulfillment, postWorkspaceFoldersChanged: vi.fn() }));
vi.mock('../host/webviewIpcPort.ts', () => ({ webviewIpcPort: vi.fn(() => ({})) }));
vi.mock('vscode', () => ({
  Uri: { joinPath: (...parts: unknown[]) => parts.join('/') },
  workspace: { onDidChangeWorkspaceFolders },
  ExtensionMode: { Development: 2 },
}));

const { SidebarViewProvider } = await import('../sidebarViewProvider.ts');

const resolve = (remoteName: string | undefined) => {
  const webview = { options: {}, html: '', asWebviewUri: (u: unknown) => u, cspSource: '' };
  const view = { webview, onDidDispose: vi.fn() };
  const context = { extensionUri: 'ext', extensionMode: 1, asAbsolutePath: (p: string) => p };
  const provider = new SidebarViewProvider(context as never, {} as never, remoteName);
  provider.resolveWebviewView(view as never);
  return { view, webview };
};

describe('isRemoteWindow', () => {
  it('treats undefined and empty as local, anything else as remote', () => {
    assert.strictEqual(isRemoteWindow(undefined), false);
    assert.strictEqual(isRemoteWindow(''), false);
    assert.strictEqual(isRemoteWindow('ssh-remote'), true);
    assert.strictEqual(isRemoteWindow('wsl'), true);
  });
});

describe('SidebarViewProvider', () => {
  it('remote window shows local-only message with no side effects', () => {
    serveHostIpc.mockClear();
    makeHostIpcFulfillment.mockClear();
    onDidChangeWorkspaceFolders.mockClear();
    const { view, webview } = resolve('ssh-remote');
    assert.include(webview.html, LOCAL_ONLY_TITLE);
    assert.include(webview.html, LOCAL_ONLY_HINT);
    assert.notInclude(webview.html, '<script');
    assert.strictEqual(serveHostIpc.mock.calls.length, 0);
    assert.strictEqual(makeHostIpcFulfillment.mock.calls.length, 0);
    assert.strictEqual(onDidChangeWorkspaceFolders.mock.calls.length, 0);
    assert.strictEqual(view.onDidDispose.mock.calls.length, 0);
  });

  it('local window serves Host IPC as before', () => {
    serveHostIpc.mockClear();
    const { webview } = resolve(undefined);
    assert.strictEqual(serveHostIpc.mock.calls.length, 1);
    assert.notInclude(webview.html, LOCAL_ONLY_TITLE);
    assert.include(webview.html, 'font-src  data:');
  });
});
