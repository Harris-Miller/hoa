/** Blocking bootstrap gate: require `fd` or `fdfind` on PATH before app UI. */
import { OS } from '@lib/context-services';
import { Effect, Option } from 'effect';
import { useCallback, useEffect, useState } from 'react';
import type { FC, ReactNode } from 'react';

import { fdInstallCommandsForPlatform, linuxFdInstallHintLines } from '../host/fdInstallCommands.ts';
import type { FdInstallCommand } from '../host/fdInstallCommands.ts';
import { resolveFdBinary } from '../host/resolveFdBinary.ts';
import { runFdInstallCommand } from '../host/runFdInstallCommand.ts';
import { hostRuntime } from '../hostRuntime.ts';
import { FdRequiredDialogView } from './gateDialogViews.tsx';
import { GateProgress } from './startupGateParts.tsx';

type GatePhase =
  | { readonly _tag: 'checking' }
  | { readonly _tag: 'error'; readonly message: string; readonly platform: string }
  | { readonly _tag: 'installing'; readonly label: string; readonly platform: string }
  | { readonly _tag: 'missing'; readonly platform: string }
  | { readonly _tag: 'restart'; readonly platform: string }
  | { readonly _tag: 'ready' };

export type FdPrerequisiteGateProps = {
  readonly children: ReactNode;
  /** Host-owned exit (desktop: close window; VS Code: dismiss / reload). */
  readonly onExit: () => void;
  readonly host: 'desktop' | 'vscode';
};

export const FdPrerequisiteGate: FC<FdPrerequisiteGateProps> = ({ children, host, onExit }) => {
  const [phase, setPhase] = useState<GatePhase>({ _tag: 'checking' });

  const probe = useCallback(async () => {
    setPhase({ _tag: 'checking' });
    const exit = await hostRuntime.runPromiseExit(
      Effect.gen(function* () {
        const os = yield* OS;
        const found = yield* resolveFdBinary();
        return { found, platform: os.platform() } as const;
      }),
    );
    if (exit._tag === 'Failure') {
      setPhase({
        _tag: 'error',
        message: 'Could not check for fd. Close the application and try again.',
        platform: 'unknown',
      });
      return;
    }
    if (Option.isSome(exit.value.found)) {
      setPhase({ _tag: 'ready' });
      return;
    }
    setPhase({ _tag: 'missing', platform: exit.value.platform });
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) {
        return;
      }
      probe().catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [probe]);

  const runInstall = useCallback(async (install: FdInstallCommand, platform: string) => {
    setPhase({ _tag: 'installing', label: install.label, platform });
    const exit = await hostRuntime.runPromiseExit(runFdInstallCommand(install));
    if (exit._tag === 'Failure') {
      setPhase({
        _tag: 'error',
        message: 'Could not install. Close the application and install manually, then try again.',
        platform,
      });
      return;
    }
    const found = await hostRuntime.runPromise(resolveFdBinary());
    if (Option.isNone(found)) {
      setPhase({ _tag: 'restart', platform });
      return;
    }
    setPhase({ _tag: 'ready' });
  }, []);

  if (phase._tag === 'ready') {
    return children;
  }

  if (phase._tag === 'checking') {
    return <GateProgress label="Checking for fd…" />;
  }

  const { platform } = phase;
  const installCommands = fdInstallCommandsForPlatform(platform);
  const isLinux = platform === 'linux';
  const restart = phase._tag === 'restart';
  const errorMessage = phase._tag === 'error' ? phase.message : undefined;

  return (
    <FdRequiredDialogView
      busyLabel={phase._tag === 'installing' ? phase.label : undefined}
      errorMessage={errorMessage}
      host={host}
      installCommands={installCommands}
      isLinux={isLinux}
      linuxHintLines={linuxFdInstallHintLines()}
      onExit={onExit}
      onInstall={label => {
        const install = installCommands.find(command => command.label === label);
        if (install !== undefined) runInstall(install, platform).catch(() => undefined);
      }}
      onRecheck={() => {
        probe().catch(() => undefined);
      }}
      platform={platform}
      restart={restart}
    />
  );
};
