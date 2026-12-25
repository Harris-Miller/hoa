/// <reference types="vscode-webview" />

import { persistedWindowId } from '@lib/context-services';

import type { IpcPort } from './port.ts';

type VsCodeApiWithTransfer = {
  readonly postMessage: (message: unknown, transfer?: ArrayBuffer[]) => void;
  /** Webview state: kept while the view is hidden and across Reload Window. */
  readonly getState?: () => unknown;
  readonly setState?: (state: unknown) => void;
};

let windowId: string | undefined;

/** This window's ID, once the API was acquired (it can be acquired only once, by {@link acquireVsCodeApiPort}). */
export const vscodeWindowId = (): string | undefined => windowId;

const stateOf = (api: VsCodeApiWithTransfer): Readonly<Record<string, unknown>> => {
  const state = api.getState?.();
  return typeof state === 'object' && state !== null ? (state as Readonly<Record<string, unknown>>) : {};
};

/**
 * Wrap `acquireVsCodeApi().postMessage` / `window` message events as an {@link IpcPort}.
 */
export const acquireVsCodeApiPort = (): IpcPort => {
  const api = acquireVsCodeApi() as VsCodeApiWithTransfer;
  windowId = persistedWindowId({
    load: () => {
      const saved = stateOf(api).windowId;
      return typeof saved === 'string' ? saved : undefined;
    },
    save: id => {
      api.setState?.({ ...stateOf(api), windowId: id });
    },
  });
  return {
    onMessage: handler => {
      const listener = (event: MessageEvent) => {
        handler(event.data);
      };
      window.addEventListener('message', listener);
      return () => {
        window.removeEventListener('message', listener);
      };
    },
    postMessage: (message, transfer) => {
      if (transfer !== undefined && transfer.length > 0) {
        api.postMessage(message, [...transfer]);
        return;
      }
      api.postMessage(message);
    },
  };
};
