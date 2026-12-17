import { RegistryContext, RegistryProvider } from '@effect/atom-react';
import { onWorkspaceFoldersChanged, requestWorkspaceFolders } from '@lib/context-services-vscode-webview';
import {
  AppThemeProvider,
  bootWorkspaceFolders,
  handleWorkspaceFoldersChanged,
  HarnessMounts,
  HarnessPrerequisites,
  hostRunFork,
  hostThemeAtom,
  readVscodeTheme,
  reportClientError,
} from '@lib/ui';
import { Spinner } from '@lib/ui/ui/spinner';
import CssBaseline from '@mui/material/CssBaseline';
import { RouterProvider } from '@tanstack/react-router';
import { Effect } from 'effect';
import { useContext, useEffect, useState } from 'react';
import type { FC } from 'react';

import { hostIpcClient } from './bindHostRuntime.ts';
import { OnClientErrorContext } from './onClientError.tsx';
import { router } from './router.tsx';
import { VscodeThemeSync } from './VscodeThemeSync.tsx';

const WorkspaceFoldersGate: FC = () => {
  const registry = useContext(RegistryContext);
  const [foldersReady, setFoldersReady] = useState(false);
  const onClientError = reportClientError;

  useEffect(() => {
    let cancelled = false;
    let disposeChanged: (() => void) | undefined;

    hostRunFork(
      Effect.gen(function* () {
        const folders = yield* requestWorkspaceFolders(hostIpcClient);
        yield* bootWorkspaceFolders(registry, folders);
      }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (cancelled) {
              return;
            }
            setFoldersReady(true);
            disposeChanged = onWorkspaceFoldersChanged(hostIpcClient, nextFolders => {
              hostRunFork(
                handleWorkspaceFoldersChanged(registry, nextFolders).pipe(
                  Effect.catchCause(cause => Effect.logWarning('workspace folders churn failed', cause)),
                ),
              );
            });
          }),
        ),
        Effect.catchCause(cause => Effect.logError('workspace folders boot failed', cause)),
      ),
    );

    return () => {
      cancelled = true;
      disposeChanged?.();
    };
  }, [registry]);

  if (!foldersReady) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm">
        <Spinner />
        Loading workspace…
      </div>
    );
  }

  return (
    <OnClientErrorContext.Provider value={onClientError}>
      <HarnessMounts />
      <div className="min-h-0 flex-1 overflow-hidden p-2">
        <div className="h-full min-h-0 overflow-hidden">
          <RouterProvider router={router} />
        </div>
      </div>
    </OnClientErrorContext.Provider>
  );
};

/** VS Code writes its `--vscode-*` variables before the bundle runs, so the first paint already has the theme. */
const initialHostTheme = readVscodeTheme(document);

export const App: FC = () => (
  <RegistryProvider initialValues={[[hostThemeAtom, initialHostTheme]]}>
    <VscodeThemeSync />
    <AppThemeProvider>
      <CssBaseline />
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <HarnessPrerequisites
          host="vscode"
          onExit={() => {
            Effect.runPromise(hostIpcClient.request({ _tag: 'AppExit' })).catch(() => undefined);
          }}
        >
          <WorkspaceFoldersGate />
        </HarnessPrerequisites>
      </div>
    </AppThemeProvider>
  </RegistryProvider>
);
